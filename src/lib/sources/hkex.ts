import type { CompanySourceConfig, DiscoveredEarningsSource } from "./types";
import { windowlessSetTimeout } from "./runtime";

type HkexPrefixResponse = {
  stockInfo?: Array<{ stockId: number; code: string; name: string }>;
};

type HkexSearchRow = {
  DATE_TIME?: string;
  FILE_LINK?: string;
  LONG_TEXT?: string;
  TITLE?: string;
};

type HkexSearchResponse = {
  result?: string | HkexSearchRow[];
};

const OFFICIAL_SOURCE_USER_AGENT =
  process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com";

async function fetchOfficialText(url: string, attempts = 2) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = windowlessSetTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/json,text/javascript,text/plain,*/*",
          Referer: "https://www1.hkexnews.hk/search/titlesearch.xhtml?lang=en",
          "User-Agent": OFFICIAL_SOURCE_USER_AGENT,
        },
      });
      if (!response.ok) throw new Error(`HKEX discovery failed ${response.status}: ${url}`);
      return response.text();
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`HKEX discovery failed: ${url}`);
}

function compactDate(value: string) {
  return value.slice(0, 10).replace(/-/g, "");
}

function hongKongToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function defaultFromDate() {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  return date.toISOString().slice(0, 10);
}

function parseHkexDateTime(value: string) {
  const match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}T${match[4]}:${match[5]}:00+08:00`;
}

function isEarningsAnnouncement(row: HkexSearchRow) {
  const text = `${row.TITLE ?? ""} ${row.LONG_TEXT ?? ""}`.replace(/&#x2f;|&#x2F;/g, "/");
  if (/poll results|results of (?:the )?(?:annual|extraordinary|special) general meeting|board meeting/i.test(text)) {
    return false;
  }
  return /quarterly results|interim results|final results|annual results|results announcement|financial results|unaudited.{0,80}results/i.test(
    text,
  );
}

async function resolveHkexStockId(code: string) {
  const normalizedCode = code.replace(/\D/g, "").padStart(5, "0");
  const params = new URLSearchParams({
    callback: "callback",
    lang: "EN",
    type: "A",
    name: code.replace(/\D/g, ""),
    market: "SEHK",
  });
  const text = await fetchOfficialText(`https://www1.hkexnews.hk/search/prefix.do?${params}`);
  const match = text.match(/^callback\(([\s\S]*)\);?\s*$/);
  if (!match) throw new Error("HKEX stock lookup returned an unexpected response");
  const payload = JSON.parse(match[1]) as HkexPrefixResponse;
  return payload.stockInfo?.find((stock) => stock.code === normalizedCode)?.stockId ?? null;
}

export async function discoverLatestHkexEarningsAnnouncement(
  config: CompanySourceConfig,
  options: { afterReleaseDate?: string } = {},
): Promise<DiscoveredEarningsSource | null> {
  if (!config.hkexCode) return null;
  const stockId = await resolveHkexStockId(config.hkexCode);
  if (!stockId) throw new Error(`HKEX stock lookup failed for ${config.hkexCode}`);

  const params = new URLSearchParams({
    sortDir: "0",
    sortByOptions: "DateTime",
    category: "0",
    market: "SEHK",
    stockId: String(stockId),
    documentType: "-1",
    fromDate: compactDate(options.afterReleaseDate ?? defaultFromDate()),
    toDate: compactDate(hongKongToday()),
    title: "",
    searchType: "1",
    rowRange: "100",
    lang: "E",
  });
  const text = await fetchOfficialText(`https://www1.hkexnews.hk/search/titleSearchServlet.do?${params}`);
  const payload = JSON.parse(text) as HkexSearchResponse;
  const rows = typeof payload.result === "string" ? (JSON.parse(payload.result) as HkexSearchRow[]) : payload.result ?? [];

  const result = rows
    .filter((row) => row.FILE_LINK && row.DATE_TIME && isEarningsAnnouncement(row))
    .map((row) => ({ row, releaseDate: parseHkexDateTime(row.DATE_TIME ?? "") }))
    .filter((item): item is { row: HkexSearchRow; releaseDate: string } => Boolean(item.releaseDate))
    .sort((first, second) => second.releaseDate.localeCompare(first.releaseDate))[0];

  if (!result?.row.FILE_LINK) return null;
  return {
    releaseDate: result.releaseDate,
    title: (result.row.TITLE ?? `${config.name} results announcement`).replace(/\s+/g, " ").trim(),
    documentUrl: `https://www1.hkexnews.hk${result.row.FILE_LINK}`,
  };
}
