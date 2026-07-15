import type { CompanySourceConfig, DiscoveredEarningsSource } from "./types";
import { windowlessSetTimeout } from "./runtime";

type CninfoStockList = {
  stockList?: Array<{ code: string; orgId: string }>;
};

type CninfoAnnouncement = {
  adjunctUrl?: string;
  announcementTime?: number;
  announcementTitle?: string;
};

type CninfoAnnouncementResponse = {
  announcements?: CninfoAnnouncement[] | null;
};

const CNINFO_HEADERS = {
  Accept: "application/json,text/plain,*/*",
  Origin: "https://www.cninfo.com.cn",
  Referer: "https://www.cninfo.com.cn/",
  "User-Agent": process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com",
  "X-Requested-With": "XMLHttpRequest",
};

async function cninfoFetch(url: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timeout = windowlessSetTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { ...CNINFO_HEADERS, ...init.headers },
    });
    if (!response.ok) throw new Error(`CNINFO discovery failed ${response.status}: ${url}`);
    return response;
  } finally {
    clearTimeout(timeout);
  }
}

function shanghaiDateTime(value: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:00+08:00`;
}

function reportPeriodKey(title: string) {
  const year = Number.parseInt(title.match(/(20\d{2})年/)?.[1] ?? "0", 10);
  const quarter = title.includes("一季度") ? 1 : title.includes("半年度") ? 2 : title.includes("三季度") ? 3 : 4;
  return year * 10 + quarter;
}

function isFinancialReport(title: string) {
  return /(一季度报告|半年度报告|三季度报告|年度报告)/.test(title) && !/(摘要|英文|更正|取消)/.test(title);
}

async function resolveCninfoOrgId(code: string) {
  const response = await cninfoFetch("https://www.cninfo.com.cn/new/data/szse_stock.json");
  const payload = (await response.json()) as CninfoStockList;
  return payload.stockList?.find((stock) => stock.code === code)?.orgId ?? null;
}

function defaultFromDate() {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  return date.toISOString().slice(0, 10);
}

export async function discoverLatestCninfoEarningsAnnouncement(
  config: CompanySourceConfig,
  options: { afterReleaseDate?: string } = {},
): Promise<DiscoveredEarningsSource | null> {
  const code = config.ticker.replace(/\D/g, "").slice(0, 6);
  if (!code) return null;
  const orgId = config.cninfoOrgId ?? (await resolveCninfoOrgId(code));
  if (!orgId) throw new Error(`CNINFO orgId lookup failed for ${code}`);

  const body = new URLSearchParams({
    pageNum: "1",
    pageSize: "30",
    column: "szse",
    tabName: "fulltext",
    plate: "sz",
    stock: `${code},${orgId}`,
    searchkey: "",
    secid: "",
    category:
      "category_ndbg_szsh;category_bndbg_szsh;category_yjdbg_szsh;category_sjdbg_szsh",
    trade: "",
    seDate: `${options.afterReleaseDate?.slice(0, 10) ?? defaultFromDate()}~${new Date().toISOString().slice(0, 10)}`,
    sortName: "",
    sortType: "",
    isHLtitle: "true",
  });
  const response = await cninfoFetch("https://www.cninfo.com.cn/new/hisAnnouncement/query", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
  });
  const payload = (await response.json()) as CninfoAnnouncementResponse;
  const result = (payload.announcements ?? [])
    .filter((item) => item.adjunctUrl && item.announcementTime && isFinancialReport(item.announcementTitle ?? ""))
    .sort((first, second) => {
      const periodDifference = reportPeriodKey(second.announcementTitle ?? "") - reportPeriodKey(first.announcementTitle ?? "");
      return periodDifference || (second.announcementTime ?? 0) - (first.announcementTime ?? 0);
    })[0];

  if (!result?.adjunctUrl || !result.announcementTime) return null;
  return {
    releaseDate: shanghaiDateTime(result.announcementTime),
    title: `${config.name} ${result.announcementTitle ?? "财务报告"}`,
    documentUrl: `https://static.cninfo.com.cn/${result.adjunctUrl.replace(/^\//, "")}`,
  };
}
