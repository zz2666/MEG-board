import { isIP } from "node:net";
import { spawn } from "node:child_process";
import { PDFParse } from "pdf-parse";
import type { CompanySourceConfig } from "@/lib/sources/types";
import { asrConfigured } from "./asr";
import { discoverOfficialEarningsCall, readableHtmlText } from "./official-discovery";
import {
  alphaVantageSymbol,
  normalizeAlphaVantageTranscript,
  normalizeEarningsCallApiTranscript,
  parsePeriodLabel,
  standardizeTranscriptTurns,
  transcriptToRawText,
} from "./normalize";
import type { EarningsCallProviderResult } from "./types";

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const USER_AGENT =
  process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com";
const OFFICIAL_SOURCE_TIMEOUT_MS = Number(process.env.OFFICIAL_IR_FETCH_TIMEOUT_MS ?? 30_000);

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function assertPublicHttpsUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("Only HTTPS transcript URLs are allowed");
  const hostname = url.hostname.toLowerCase();
  const blockedNames = new Set(["localhost", "localhost.localdomain"]);
  if (blockedNames.has(hostname) || hostname.endsWith(".local")) throw new Error("Private URLs are not allowed");
  if (isIP(hostname)) {
    if (
      /^10\.|^127\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^::1$|^fc|^fd/i.test(
        hostname,
      )
    ) {
      throw new Error("Private IP addresses are not allowed");
    }
  }
  return url;
}

async function pdfText(bytes: Buffer) {
  const parser = new PDFParse({ data: bytes });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
}

export async function extractTranscriptBytes(bytes: Buffer, fileName: string, contentType = "") {
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new Error("Transcript file exceeds 10 MB");
  const lowerName = fileName.toLowerCase();
  const text =
    contentType.includes("pdf") || lowerName.endsWith(".pdf")
      ? await pdfText(bytes)
      : contentType.includes("html") || lowerName.endsWith(".html") || lowerName.endsWith(".htm")
        ? readableHtmlText(bytes.toString("utf8"))
        : bytes.toString("utf8");
  return text.replace(/\r/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function fetchTranscriptWithCurl(url: URL) {
  return new Promise<string>((resolve, reject) => {
    const timeoutSeconds = String(Math.ceil(OFFICIAL_SOURCE_TIMEOUT_MS / 1000));
    const child = spawn(
      "curl",
      [
        "-L",
        "--fail",
        "--silent",
        "--show-error",
        "--http1.1",
        "--retry",
        "2",
        "--retry-all-errors",
        "--connect-timeout",
        "12",
        "--max-time",
        timeoutSeconds,
        "-A",
        USER_AGENT,
        url.toString(),
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let byteLength = 0;
    let oversized = false;
    child.stdout.on("data", (chunk: Buffer) => {
      byteLength += chunk.byteLength;
      if (byteLength > MAX_SOURCE_BYTES) {
        oversized = true;
        child.kill("SIGKILL");
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", async (code) => {
      if (oversized) {
        reject(new Error("Transcript source exceeds 10 MB"));
        return;
      }
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `curl exited with ${code}`));
        return;
      }
      try {
        const bytes = Buffer.concat(stdout);
        const contentType = bytes.subarray(0, 4).toString("utf8") === "%PDF" ? "application/pdf" : "text/html";
        resolve(await extractTranscriptBytes(bytes, url.pathname, contentType));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function fetchTranscriptUrl(sourceUrl: string) {
  const url = assertPublicHttpsUrl(sourceUrl);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), OFFICIAL_SOURCE_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/pdf,text/plain" },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Transcript source returned HTTP ${response.status}`);
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (declaredLength > MAX_SOURCE_BYTES) throw new Error("Transcript source exceeds 10 MB");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength > MAX_SOURCE_BYTES) throw new Error("Transcript source exceeds 10 MB");
      const contentType = response.headers.get("content-type") ?? "";
      return extractTranscriptBytes(bytes, url.pathname, contentType);
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    } finally {
      clearTimeout(timeout);
    }
  }
  try {
    return await fetchTranscriptWithCurl(url);
  } catch (curlError) {
    const fetchReason = lastError instanceof Error ? lastError.message : "Transcript source fetch failed";
    const curlReason = curlError instanceof Error ? curlError.message : "curl fallback failed";
    throw new Error(`${fetchReason}; curl fallback failed: ${curlReason}`);
  }
}

async function fetchKnownOfficialCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const { periodLabel: normalizedPeriod } = parsePeriodLabel(periodLabel);
  const known = Object.values(config.knownEarningsCalls ?? {}).find(
    (item) => parsePeriodLabel(item.periodLabel).periodLabel === normalizedPeriod,
  );
  if (!known) return null;
  // Audio URLs must go through official discovery so their bytes are sent to ASR, not decoded as UTF-8.
  if (known.materialType === "audio-asr") return null;
  return {
    companyId: config.id,
    periodLabel: normalizedPeriod,
    title: known.title,
    heldAt: known.heldAt,
    sourceUrl: known.sourceUrl,
    rawText: await fetchTranscriptUrl(known.sourceUrl),
    source: {
      provider: "official-ir",
      label: "Official investor relations transcript",
      url: known.sourceUrl,
      quality: "official",
      usageRights: "full-text",
      materialType: known.materialType ?? "transcript",
      verbatim: known.materialType !== "prepared-remarks",
      verification:
        known.materialType === "prepared-remarks"
          ? "official-non-verbatim"
          : "official-verbatim",
    },
  };
}

type AlphaVantagePayload = {
  symbol?: string;
  quarter?: string;
  transcript?: Array<{ speaker?: string; title?: string; content?: string }>;
  Information?: string;
  Note?: string;
};

type EarningsCallApiPayload = {
  event?: {
    year?: number;
    quarter?: number;
    conference_date?: string;
  };
  speakers?: Array<{ speaker?: string; text?: string }>;
  speaker_name_map_v2?: Record<string, { name?: string; title?: string }>;
};

function exchangeCandidates(symbol: string) {
  const nyse = new Set(["BABA", "AERO"]);
  return nyse.has(symbol) ? ["NYSE", "NASDAQ"] : ["NASDAQ", "NYSE"];
}

export async function fetchEarningsCallApi(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const period = parsePeriodLabel(periodLabel);
  if (!/^Q[1-4]$/.test(period.fiscalQuarter)) return null;
  const symbol = alphaVantageSymbol(config.ticker, config.displayTicker);
  if (!symbol) return null;
  const apiKey = process.env.EARNINGSCALL_API_KEY?.trim() || "demo";
  if (apiKey === "demo" && !["AAPL", "MSFT"].includes(symbol)) return null;

  for (const exchange of exchangeCandidates(symbol)) {
    const params = new URLSearchParams({
      exchange,
      symbol,
      year: String(period.fiscalYear),
      quarter: period.fiscalQuarter.slice(1),
      level: "2",
      apikey: apiKey,
    });
    const response = await fetchWithTimeout(`https://v2.api.earningscall.biz/transcript?${params}`, {
      headers: {
        "User-Agent": USER_AGENT,
        "X-EarningsCall-Version": "earnings-dashboard/0.1",
      },
      cache: "no-store",
    });
    if (response.status === 403) return null;
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`EarningsCall API returned HTTP ${response.status}`);
    const payload = (await response.json()) as EarningsCallApiPayload;
    const transcript = standardizeTranscriptTurns(
      normalizeEarningsCallApiTranscript(payload.speakers ?? [], payload.speaker_name_map_v2),
    );
    if (!transcript.length) return null;
    return {
      companyId: config.id,
      periodLabel: period.periodLabel,
      title: `${config.name} ${period.periodLabel} Earnings Call`,
      heldAt: payload.event?.conference_date,
      rawText: transcriptToRawText(transcript),
      transcript,
      source: {
        provider: "earningscall-api",
        label: "EarningsCall API transcript",
        url: "https://earningscall.biz/",
        quality: "third-party",
        usageRights: "internal-summary-only",
        materialType: "transcript",
        verbatim: true,
        verification: "third-party",
      },
    };
  }
  return null;
}

type ApiNinjasPayload = {
  transcript?: string | Array<{ speaker?: string; title?: string; content?: string; text?: string }>;
  date?: string;
  year?: number;
  quarter?: number;
};

export async function fetchApiNinjasCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const apiKey = process.env.API_NINJAS_API_KEY?.trim();
  if (!apiKey) return null;
  const period = parsePeriodLabel(periodLabel);
  if (!/^Q[1-4]$/.test(period.fiscalQuarter)) return null;
  const symbol = alphaVantageSymbol(config.ticker, config.displayTicker);
  if (!symbol) return null;
  const params = new URLSearchParams({
    ticker: symbol,
    year: String(period.fiscalYear),
    quarter: period.fiscalQuarter.slice(1),
  });
  const response = await fetchWithTimeout(`https://api.api-ninjas.com/v1/earningstranscript?${params}`, {
    headers: { "X-Api-Key": apiKey, "User-Agent": USER_AGENT },
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`API Ninjas returned HTTP ${response.status}`);
  const payload = (await response.json()) as ApiNinjasPayload;
  const transcript = Array.isArray(payload.transcript)
    ? normalizeAlphaVantageTranscript(
        payload.transcript.map((turn) => ({
          speaker: turn.speaker,
          title: turn.title,
          content: turn.content ?? turn.text,
        })),
      )
    : undefined;
  const rawText = transcript?.length
    ? transcriptToRawText(transcript)
    : typeof payload.transcript === "string"
      ? payload.transcript.trim()
      : "";
  if (!rawText) return null;
  return {
    companyId: config.id,
    periodLabel: period.periodLabel,
    title: `${config.name} ${period.periodLabel} Earnings Call`,
    heldAt: payload.date,
    rawText,
    transcript,
      source: {
        provider: "api-ninjas",
        label: "API Ninjas earnings call transcript",
        url: "https://api-ninjas.com/api/earningstranscript",
        quality: "third-party",
        usageRights: "internal-summary-only",
        materialType: "transcript",
        verbatim: true,
        verification: "third-party",
      },
  };
}

export async function fetchAlphaVantageCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const apiKey = process.env.ALPHA_VANTAGE_API_KEY?.trim();
  if (!apiKey) return null;
  const period = parsePeriodLabel(periodLabel);
  if (!/^Q[1-4]$/.test(period.fiscalQuarter)) return null;
  const symbol = alphaVantageSymbol(config.ticker, config.displayTicker);
  if (!symbol) return null;
  const params = new URLSearchParams({
    function: "EARNINGS_CALL_TRANSCRIPT",
    symbol,
    quarter: `${period.fiscalYear}${period.fiscalQuarter}`,
    apikey: apiKey,
  });
  const response = await fetchWithTimeout(`https://www.alphavantage.co/query?${params}`, {
    headers: { "User-Agent": USER_AGENT },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Alpha Vantage returned HTTP ${response.status}`);
  const payload = (await response.json()) as AlphaVantagePayload;
  if (payload.Information || payload.Note) throw new Error(payload.Information ?? payload.Note);
  if (!payload.transcript?.length) return null;
  const transcript = normalizeAlphaVantageTranscript(payload.transcript);
  const rawText = transcriptToRawText(transcript);
  return {
    companyId: config.id,
    periodLabel: period.periodLabel,
    title: `${config.name} ${period.periodLabel} Earnings Call`,
    rawText,
    transcript,
      source: {
        provider: "alpha-vantage",
        label: "Alpha Vantage earnings call transcript",
        url: "https://www.alphavantage.co/",
        quality: "third-party",
        usageRights: "internal-summary-only",
        materialType: "transcript",
        verbatim: true,
        verification: "third-party",
      },
  };
}

type ReportifyItem = {
  text: string;
  title?: string;
  url?: string;
  heldAt?: string;
};

function reportifyText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function collectReportifyItems(value: unknown, items: ReportifyItem[], depth = 0) {
  if (depth > 6 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectReportifyItems(item, items, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  const text = ["transcript", "content", "text", "body", "markdown", "detail", "recordContent"]
    .map((key) => reportifyText(record[key]))
    .find((candidate) => candidate.length >= 200);
  if (text) {
    const url = ["url", "sourceUrl", "link", "documentUrl", "detailUrl"]
      .map((key) => reportifyText(record[key]))
      .find((candidate) => /^https:\/\//i.test(candidate));
    const heldAt = ["heldAt", "date", "publishTime", "publishedAt", "conferenceDate"]
      .map((key) => reportifyText(record[key]))
      .find(Boolean);
    items.push({ text, title: reportifyText(record.title ?? record.name), url, heldAt });
  }
  for (const child of Object.values(record)) collectReportifyItems(child, items, depth + 1);
}

export async function fetchReportifyCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const token = process.env.REPORTIFY_API_TOKEN?.trim();
  if (!token) return null;
  const endpoint = process.env.REPORTIFY_API_URL?.trim() || "https://api.reportify.cn/v2/search/conference-calls";
  let body: Record<string, unknown> = {
    keyword: `${config.name} ${periodLabel}`,
    page: 1,
    pageSize: 20,
    page_num: 1,
    page_size: 20,
  };
  if (process.env.REPORTIFY_SEARCH_BODY_JSON?.trim()) {
    try {
      body = JSON.parse(process.env.REPORTIFY_SEARCH_BODY_JSON) as Record<string, unknown>;
    } catch {
      throw new Error("REPORTIFY_SEARCH_BODY_JSON must be valid JSON");
    }
  }
  const authScheme = process.env.REPORTIFY_AUTH_SCHEME?.trim() || "Bearer";
  const response = await fetchWithTimeout(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `${authScheme} ${token}`,
      "X-Reportify-Token": token,
      "User-Agent": USER_AGENT,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 403) return null;
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Reportify returned HTTP ${response.status}`);
  const payload = (await response.json()) as unknown;
  const items: ReportifyItem[] = [];
  collectReportifyItems(payload, items);
  const period = parsePeriodLabel(periodLabel);
  const item = items.find((candidate) => candidate.text.includes(String(period.fiscalYear))) ?? items[0];
  if (!item) return null;
  const rawText = item.text.trim();
  const prepared = /(?:prepared\s+remarks?|minutes|会议纪要|投资者关系活动记录|业绩说明会)/i.test(`${item.title ?? ""} ${item.url ?? ""}`);
  return {
    companyId: config.id,
    periodLabel: period.periodLabel,
    title: item.title || `${config.name} ${period.periodLabel} Earnings Call`,
    heldAt: item.heldAt,
    sourceUrl: item.url,
    rawText,
    source: {
      provider: "reportify",
      label: prepared ? "Reportify conference-call material" : "Reportify earnings call transcript",
      url: item.url || endpoint,
      quality: "third-party",
      usageRights: "internal-summary-only",
      materialType: prepared ? "prepared-remarks" : "transcript",
      verbatim: !prepared,
      verification: "third-party",
    },
  };
}

export async function discoverAndFetchEarningsCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult> {
  const errors: string[] = [];
  for (const provider of [
    fetchKnownOfficialCall,
    discoverOfficialEarningsCall,
    fetchEarningsCallApi,
    fetchReportifyCall,
    fetchApiNinjasCall,
    fetchAlphaVantageCall,
  ]) {
    try {
      const result = await provider(config, periodLabel);
      if (result) return result;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const suffix = errors.length ? ` ${errors.join("; ")}` : "";
  const missingProviders = [
    !process.env.EARNINGSCALL_API_KEY?.trim() ? "EARNINGSCALL_API_KEY" : "",
    !process.env.REPORTIFY_API_TOKEN?.trim() ? "REPORTIFY_API_TOKEN" : "",
    !asrConfigured() ? "ASR provider" : "",
  ].filter(Boolean);
  const credentials = missingProviders.length
    ? ` Missing optional fallback credentials: ${missingProviders.join(", ")}.`
    : "";
  throw new Error(`No earnings call material found for ${config.name} ${periodLabel}.${credentials}${suffix}`);
}
