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

export type CninfoEarningsCallMaterial = {
  heldAt: string;
  title: string;
  documentUrl: string;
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

function callPeriodDateRange(periodLabel: string) {
  const match = periodLabel.trim().toUpperCase().match(/^(20\d{2})\s*(Q[1-4]|FY)$/);
  if (!match) throw new Error(`Unsupported earnings period: ${periodLabel}`);
  const year = Number(match[1]);
  const quarter = match[2];
  if (quarter === "Q1") return `${year}-03-01~${year}-07-31`;
  if (quarter === "Q2") return `${year}-06-01~${year}-10-31`;
  if (quarter === "Q3") return `${year}-09-01~${year + 1}-01-31`;
  return `${year}-12-01~${year + 1}-05-31`;
}

function isCninfoCallMaterial(title: string) {
  return /(业绩说明会|业绩发布会|投资者关系活动记录表|投资者关系活动记录|机构调研|电话会议|投资者交流会|网上说明会)/.test(
    title,
  ) && !/(取消|延期|更正公告|提示性公告|邀请函|预告|关于召开|召开.*公告|通知)/.test(title);
}

export async function discoverCninfoEarningsCallMaterials(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<CninfoEarningsCallMaterial[]> {
  const code = config.ticker.replace(/\D/g, "").slice(0, 6);
  if (!code) return [];
  const orgId = config.cninfoOrgId ?? (await resolveCninfoOrgId(code));
  if (!orgId) throw new Error(`CNINFO orgId lookup failed for ${code}`);

  const queries = ["业绩说明会", "投资者关系活动记录", "机构调研"];
  const responses = await Promise.allSettled(
    queries.map(async (searchkey) => {
      const body = new URLSearchParams({
        pageNum: "1",
        pageSize: "30",
        column: "szse",
        tabName: "fulltext",
        plate: "sz",
        stock: `${code},${orgId}`,
        searchkey,
        secid: "",
        category: "",
        trade: "",
        seDate: callPeriodDateRange(periodLabel),
        sortName: "time",
        sortType: "desc",
        isHLtitle: "true",
      });
      const response = await cninfoFetch("https://www.cninfo.com.cn/new/hisAnnouncement/query", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      });
      return ((await response.json()) as CninfoAnnouncementResponse).announcements ?? [];
    }),
  );

  const byUrl = new Map<string, CninfoEarningsCallMaterial>();
  for (const response of responses) {
    if (response.status !== "fulfilled") continue;
    for (const item of response.value) {
      const title = (item.announcementTitle ?? "").replace(/<[^>]+>/g, "").trim();
      if (!item.adjunctUrl || !item.announcementTime || !isCninfoCallMaterial(title)) continue;
      const documentUrl = `https://static.cninfo.com.cn/${item.adjunctUrl.replace(/^\//, "")}`;
      byUrl.set(documentUrl, {
        heldAt: shanghaiDateTime(item.announcementTime),
        title: `${config.name} ${title}`,
        documentUrl,
      });
    }
  }
  return [...byUrl.values()].sort((first, second) => second.heldAt.localeCompare(first.heldAt));
}
