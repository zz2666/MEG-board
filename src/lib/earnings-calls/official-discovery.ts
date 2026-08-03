import { isIP } from "node:net";
import { PDFParse } from "pdf-parse";
import { discoverCninfoEarningsCallMaterials } from "@/lib/sources/cninfo";
import { htmlToText } from "@/lib/sources/sec";
import type { CompanySourceConfig } from "@/lib/sources/types";
import { asrConfigured, prepareAsrAudio, prepareAsrAudioFromUrl, transcribePcmAudio } from "./asr";
import { resolveMediaServerReplay } from "./media-server";
import { normalizeAsrTranscript, normalizePlainTranscript, parsePeriodLabel } from "./normalize";
import type {
  EarningsCallMaterialType,
  EarningsCallProviderResult,
  EarningsCallSource,
} from "./types";

const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_BYTES = Number(process.env.ASR_MAX_FILE_BYTES ?? 25 * 1024 * 1024);
const MAX_PAGES = Number(process.env.OFFICIAL_IR_MAX_PAGES ?? 8);
const FETCH_TIMEOUT_MS = Number(process.env.OFFICIAL_IR_FETCH_TIMEOUT_MS ?? 12_000);
const TOTAL_TIMEOUT_MS = Number(process.env.OFFICIAL_IR_TOTAL_TIMEOUT_MS ?? 60_000);
const USER_AGENT = process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com";
const BLOCKED_PREPARED_REMARKS =
  /(?:press\s*release|results?\s*announcement|earnings?\s*release|financial\s*results|annual\s*report|interim\s*report|quarterly\s*report|sec\s*filing|hkex\s*filing|业绩公告|季度报告|年度报告|中期报告)/i;

type OfficialLink = { url: string; label: string };
type OfficialCandidate = OfficialLink & {
  kind: EarningsCallMaterialType;
  score: number;
  discoveredFrom: string;
};

type Q4FinancialDocument = {
  DocumentCategory?: string;
  DocumentPath?: string;
  DocumentTitle?: string;
};

type Q4FinancialReport = {
  ReportSubType?: string;
  ReportTitle?: string;
  ReportYear?: number;
  Documents?: Q4FinancialDocument[];
};

type Q4FinancialPayload = {
  GetFinancialReportListResult?: Q4FinancialReport[];
};

type AlibabaQuarterlyResult = {
  eventDateLocal?: string;
  documentTitle?: string;
  urls?: {
    transcriptUrl?: string;
    presentationUrl?: string;
    webcastUrl?: string;
  };
};

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#x2f;|&#47;/gi, "/")
    .replace(/&#x3d;|&#61;/gi, "=");
}

function publicHttpsUrl(value: string, baseUrl?: string) {
  const url = new URL(value, baseUrl);
  if (url.protocol !== "https:") throw new Error("Official source must use HTTPS");
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local")) {
    throw new Error("Private official source host is not allowed");
  }
  if (isIP(hostname) && /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd)/i.test(hostname)) {
    throw new Error("Private official source IP is not allowed");
  }
  return url.toString();
}

/** Extract links without depending on a browser DOM. Exported for adapter tests. */
export function extractOfficialLinks(html: string, baseUrl: string): OfficialLink[] {
  const links: OfficialLink[] = [];
  for (const match of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = htmlToText(decodeHtml(match[2])).slice(0, 500);
    try {
      links.push({ url: publicHttpsUrl(decodeHtml(match[1]), baseUrl), label });
    } catch {
      // Ignore mailto:, javascript:, and private links.
    }
  }
  for (const match of html.matchAll(/<(?:audio|video|source|iframe)\b[^>]*?\b(?:src|data-src)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    try {
      links.push({ url: publicHttpsUrl(decodeHtml(match[1]), baseUrl), label: "webcast audio/video" });
    } catch {
      // Ignore invalid media URLs.
    }
  }
  return [...new Map(links.map((link) => [link.url, link])).values()];
}

function audioSignal(value: string) {
  return /(?:\.mp3(?:$|\?)|\.m4a(?:$|\?)|\.wav(?:$|\?)|\.mp4(?:$|\?)|\.webm(?:$|\?)|media-server\.com\/mmc|choruscall\.com\/mediaframe|\baudio\b|\bwebcast\b|\breplay\b|\blisten\b|\bstream\b|\bvideo\b|回放|音频|视频)/i.test(
    value,
  );
}

/** Classify a discovered artifact into the three collection layers. */
export function classifyOfficialMaterial(value: string, contentType = ""): EarningsCallMaterialType | null {
  const lower = `${value} ${contentType}`.toLowerCase();
  if (/(?:audio|video|mpeg|mp4|webm|ogg|wav|m4a)/i.test(contentType) || audioSignal(lower)) {
    if (!/(?:transcript|verbatim|逐字稿|文字记录)/i.test(lower)) return "audio-asr";
  }
  if (/(?:transcript|verbatim|conference call transcript|call transcript|逐字稿|文字实录)/i.test(lower)) {
    return "transcript";
  }
  if (BLOCKED_PREPARED_REMARKS.test(value)) return null;
  if (
    /(?:prepared\s*remarks?|prepared-remarks|presentation|slides?|minutes|meeting notes|record of investor|投资者关系活动记录|业绩说明会|电话会议纪要|会议纪要|演示材料)/i.test(
      lower,
    )
  ) {
    return "prepared-remarks";
  }
  return audioSignal(lower) ? "audio-asr" : null;
}

function periodSignal(value: string, periodLabel: string) {
  const period = parsePeriodLabel(periodLabel);
  const lower = value.toLowerCase();
  const year = String(period.fiscalYear);
  const shortYear = year.slice(2);
  const quarterTerms: Record<string, RegExp> = {
    Q1: /(?:q1|1q|first\s+quarter|一季度|第一季度|三月)/i,
    Q2: /(?:q2|2q|second\s+quarter|二季度|第二季度|六月)/i,
    Q3: /(?:q3|3q|third\s+quarter|三季度|第三季度|九月)/i,
    Q4: /(?:q4|4q|fourth\s+quarter|四季度|第四季度|十二月)/i,
    FY: /(?:fy|full\s+year|annual|年度|全年)/i,
  };
  const targetQuarter = quarterTerms[period.fiscalQuarter];
  const hasOtherQuarter = Object.entries(quarterTerms)
    .filter(([quarter]) => quarter !== period.fiscalQuarter)
    .some(([, pattern]) => pattern.test(lower));
  if (hasOtherQuarter && !targetQuarter?.test(lower)) return 0;
  if (!lower.includes(year) && !new RegExp(`(?:fy|q)${shortYear}`, "i").test(lower)) return 4;
  if (!lower.includes(year) && new RegExp(`(?:fy|q)${shortYear}`, "i").test(lower)) return 12;
  if (quarterTerms[period.fiscalQuarter]?.test(lower)) return 30;
  return 18;
}

function periodMatches(value: string, periodLabel: string) {
  const period = parsePeriodLabel(periodLabel);
  const lower = value.toLowerCase();
  const year = String(period.fiscalYear);
  const shortYear = year.slice(2);
  const quarterTerms: Record<string, RegExp> = {
    Q1: /(?:q1|1q|first\s+quarter|一季度|第一季度|三月)/i,
    Q2: /(?:q2|2q|second\s+quarter|二季度|第二季度|六月)/i,
    Q3: /(?:q3|3q|third\s+quarter|三季度|第三季度|九月)/i,
    Q4: /(?:q4|4q|fourth\s+quarter|四季度|第四季度|十二月)/i,
    FY: /(?:fy|full\s+year|annual|年度|全年)/i,
  };
  const hasYear = lower.includes(year) || new RegExp(`(?:fy|q)${shortYear}`, "i").test(lower);
  return hasYear && Boolean(quarterTerms[period.fiscalQuarter]?.test(lower));
}

export function readableHtmlText(html: string) {
  return decodeHtml(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function parsePdf(bytes: Buffer) {
  const parser = new PDFParse({ data: bytes });
  try {
    return (await parser.getText()).text.replace(/\r/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  } finally {
    await parser.destroy();
  }
}

async function fetchBytes(url: string, maxBytes: number, timeoutMs = FETCH_TIMEOUT_MS) {
  const safeUrl = publicHttpsUrl(url);
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.max(250, timeoutMs));
    try {
      const response = await fetch(safeUrl, {
        signal: controller.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml,application/pdf,audio/*,video/*" },
        cache: "no-store",
      });
      if (!response.ok) {
        const error = new Error(`Official source returned HTTP ${response.status}`);
        if (response.status < 500) throw error;
        lastError = error;
        continue;
      }
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (declaredLength > maxBytes) throw new Error("Official source exceeds the configured size limit");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > maxBytes) throw new Error("Official source exceeds the configured size limit");
      return { url: safeUrl, contentType: response.headers.get("content-type") ?? "", bytes };
    } catch (error) {
      lastError = error;
      if (/HTTP 4\d\d|size limit/.test(error instanceof Error ? error.message : String(error))) throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Official source fetch failed: ${safeUrl}`);
}

async function textFromDocument(url: string, contentType: string, bytes: Buffer) {
  const lower = `${url} ${contentType}`.toLowerCase();
  if (lower.includes("pdf") || /\.pdf(?:$|\?)/i.test(url)) return parsePdf(bytes);
  if (lower.includes("html") || /\.(?:html?|aspx?)(?:$|\?)/i.test(url)) return readableHtmlText(bytes.toString("utf8"));
  return bytes.toString("utf8").replace(/\r/g, "\n").trim();
}

function hasEnoughMaterial(text: string, kind: EarningsCallMaterialType) {
  if (text.length < (kind === "transcript" ? 350 : 220)) return false;
  if (kind !== "transcript") return true;
  return (
    /(?:question(?:s)?\s+(?:and|&)\s+answer|q\s*&\s*a|operator|analyst)/i.test(text) ||
    (text.match(/(?:--|：|:)\s+[^\n]{20,}/g)?.length ?? 0) >= 3
  );
}

function titleFromHtml(html: string) {
  return html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    ? htmlToText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
    : undefined;
}

function quarterName(periodLabel: string) {
  const quarter = parsePeriodLabel(periodLabel).fiscalQuarter;
  return { Q1: "First", Q2: "Second", Q3: "Third", Q4: "Fourth", FY: "Full" }[quarter] ?? quarter;
}

/** Alibaba embeds its current quarterly file manifest in the server-rendered IR page. */
export function alibabaQuarterlyCandidates(html: string, periodLabel: string, pageUrl: string) {
  const propsMatch = html.match(/window\.__ICE_PAGE_PROPS__=(\{[\s\S]*?\});<\/script>/i);
  if (!propsMatch) return [];
  let payload: { QuarterlyData?: AlibabaQuarterlyResult[] };
  try {
    payload = JSON.parse(propsMatch[1]) as { QuarterlyData?: AlibabaQuarterlyResult[] };
  } catch {
    return [];
  }
  return (payload.QuarterlyData ?? []).flatMap((result): OfficialCandidate[] => {
    const context = `${result.eventDateLocal ?? ""} ${result.documentTitle ?? ""}`;
    const period = parsePeriodLabel(periodLabel);
    const isMarchFiscalYearEnd =
      period.fiscalQuarter === "Q4" &&
      context.includes(String(period.fiscalYear)) &&
      /march\s+quarter/i.test(context) &&
      /(?:full\s+)?fiscal\s+year/i.test(context);
    if (!periodMatches(context, periodLabel) && !isMarchFiscalYearEnd) return [];
    return [
      result.urls?.transcriptUrl
        ? {
            url: publicHttpsUrl(result.urls.transcriptUrl, pageUrl),
            label: `${result.documentTitle ?? periodLabel} Earnings Call Transcript`,
            kind: "transcript" as const,
            score: 220,
            discoveredFrom: pageUrl,
          }
        : null,
      result.urls?.presentationUrl
        ? {
            url: publicHttpsUrl(result.urls.presentationUrl, pageUrl),
            label: `${result.documentTitle ?? periodLabel} Earnings Presentation`,
            kind: "prepared-remarks" as const,
            score: 150,
            discoveredFrom: pageUrl,
          }
        : null,
      result.urls?.webcastUrl
        ? {
            url: publicHttpsUrl(result.urls.webcastUrl, pageUrl),
            label: `${result.documentTitle ?? periodLabel} Earnings Webcast`,
            kind: "audio-asr" as const,
            score: 100,
            discoveredFrom: pageUrl,
          }
        : null,
    ].filter((item): item is OfficialCandidate => Boolean(item));
  });
}

function q4ApiBase(config: CompanySourceConfig) {
  if (config.id === "alphabet") return "https://abc.xyz";
  if (config.id === "meta") return "https://investor.atmeta.com";
  if (config.id === "netease") return "https://ir.netease.com";
  if (config.id === "baidu") return "https://ir.baidu.com";
  return null;
}

async function q4FinancialCandidates(
  config: CompanySourceConfig,
  periodLabel: string,
  deadlineAt: number,
): Promise<OfficialCandidate[]> {
  const baseUrl = q4ApiBase(config);
  if (!baseUrl) return [];
  const period = parsePeriodLabel(periodLabel);
  const reportSubType = period.fiscalQuarter === "FY" ? "Fourth Quarter" : `${quarterName(periodLabel)} Quarter`;
  const params = new URLSearchParams({
    LanguageId: "1",
    pageSize: "-1",
    pageNumber: "0",
    tagList: "",
    includeTags: "true",
    year: String(period.fiscalYear),
    excludeSelection: "1",
    reportTypes: "First Quarter|Second Quarter|Third Quarter|Fourth Quarter|",
  });
  const endpoint = `${baseUrl}/feed/FinancialReport.svc/GetFinancialReportList?${params}`;
  const resource = await fetchBytes(endpoint, MAX_PAGE_BYTES, Math.min(FETCH_TIMEOUT_MS, deadlineAt - Date.now()));
  const payload = JSON.parse(resource.bytes.toString("utf8")) as Q4FinancialPayload;
  const candidates: OfficialCandidate[] = [];
  for (const report of payload.GetFinancialReportListResult ?? []) {
    if (report.ReportYear !== period.fiscalYear || report.ReportSubType !== reportSubType) continue;
    for (const document of report.Documents ?? []) {
      if (!document.DocumentPath) continue;
      const label = `${document.DocumentTitle ?? ""} ${document.DocumentCategory ?? ""}`.trim();
      const kind = classifyOfficialMaterial(`${document.DocumentPath} ${label}`);
      if (!kind) continue;
      candidates.push({
        url: publicHttpsUrl(document.DocumentPath, baseUrl),
        label,
        kind,
        score: (kind === "transcript" ? 150 : kind === "prepared-remarks" ? 110 : 80) + periodSignal(`${label} ${document.DocumentPath}`, periodLabel),
        discoveredFrom: endpoint,
      });
    }
  }
  return candidates;
}

function adapterSeeds(config: CompanySourceConfig, periodLabel: string) {
  const period = parsePeriodLabel(periodLabel);
  const quarter = period.fiscalQuarter;
  const year = period.fiscalYear;
  const q = quarter === "FY" ? "FY" : quarter;
  const first = quarterName(periodLabel);
  const knownUrls = Object.values(config.knownEarningsCalls ?? {})
    .filter((call) => parsePeriodLabel(call.periodLabel).periodLabel === period.periodLabel)
    .map((call) => call.sourceUrl);
  const seeds = [
    ...knownUrls,
    ...(config.officialEarningsCallSeeds ?? []),
    config.irUrl,
  ].filter((value): value is string => Boolean(value));
  switch (config.id) {
    case "microsoft":
      seeds.unshift(`https://www.microsoft.com/en-us/Investor/earnings/FY-${year}-${q}/press-release-webcast`);
      seeds.unshift(`https://www.microsoft.com/en-us/Investor/earnings/FY${String(year).slice(2)}-${q}/press-release-webcast`);
      break;
    case "alphabet":
      seeds.unshift(
        `https://abc.xyz/investor/news/news-details/${year}/Alphabet-Announces-${first}-Quarter-${year}-Results/default.aspx`,
      );
      seeds.unshift(`https://abc.xyz/investor/news/`);
      seeds.unshift(`https://abc.xyz/investor/earnings/`);
      break;
    case "meta":
      seeds.unshift(
        `https://investor.atmeta.com/investor-news/press-release-details/${year}/Meta-Reports-${first}-Quarter-${year}-Results/default.aspx`,
      );
      seeds.unshift(`https://investor.atmeta.com/investor-news/`);
      seeds.unshift(`https://investor.atmeta.com/financials?section=quarterlyearnings`);
      break;
    case "tencent":
      seeds.unshift(`https://www.tencent.com/en-us/investors/financial-news.html`);
      seeds.unshift(`https://www.tencent.com/en-us/investors.html`);
      break;
    case "netease":
      seeds.unshift(`https://ir.netease.com/news-releases/news-release-details/netease-announces-${first.toLowerCase()}-quarter-${year}-unaudited-financial-results`);
      seeds.unshift(`https://ir.netease.com/news-releases`);
      break;
    case "baidu":
      seeds.unshift(`https://ir.baidu.com/news-releases/news-release-details/baidu-announces-${first.toLowerCase()}-quarter-${year}-results`);
      seeds.unshift(`https://ir.baidu.com/news-releases`);
      break;
    default:
      break;
  }
  return [...new Set(seeds)];
}

function shouldCrawl(link: OfficialLink, pageUrl: string, periodLabel: string) {
  const value = `${link.url} ${link.label}`.toLowerCase();
  if (/(?:^|\W)(?:earnings?|quarterly earnings|results & financials|events?)(?:\W|$)/i.test(link.label)) return true;
  if (periodSignal(`${value} ${pageUrl}`, periodLabel) < 12) return false;
  return /(?:earnings?|results?|financial|quarter|annual|investor|event|news|release|conference|webcast|call|说明会|业绩|财报)/i.test(value);
}

function candidateFor(link: OfficialLink, pageUrl: string, _pageContext: string, periodLabel: string): OfficialCandidate | null {
  const value = `${link.url} ${link.label} ${pageUrl}`;
  const kind = classifyOfficialMaterial(`${link.url} ${link.label}`);
  if (!kind) return null;
  if (kind === "prepared-remarks" && BLOCKED_PREPARED_REMARKS.test(`${link.url} ${link.label}`)) return null;
  const baseScore = kind === "transcript" ? 100 : kind === "prepared-remarks" ? 70 : 45;
  const pageBoost = periodMatches(pageUrl, periodLabel) ? 50 : 0;
  return { ...link, kind, score: baseScore + periodSignal(value, periodLabel) + pageBoost, discoveredFrom: pageUrl };
}

async function processAudioCandidate(
  candidate: OfficialCandidate,
  config: CompanySourceConfig,
  periodLabel: string,
  rootUrl: string,
  seen: Set<string>,
  deadlineAt: number,
  depth = 0,
): Promise<EarningsCallProviderResult | null> {
  if (!asrConfigured() || depth > 2 || seen.has(candidate.url) || Date.now() >= deadlineAt) return null;
  seen.add(candidate.url);
  if (/https:\/\/[^/]*media-server\.com\/mmc\/p\//i.test(candidate.url)) {
    let resolved;
    try {
      resolved = await resolveMediaServerReplay(candidate.url, FETCH_TIMEOUT_MS * 2);
    } catch (error) {
      resolved = config.officialEarningsCallReplayMedia?.find((item) => item.replayUrl === candidate.url);
      if (!resolved) throw error;
    }
    const audio = await prepareAsrAudioFromUrl(resolved.mediaUrl);
    const transcript = await transcribePcmAudio(audio);
    if (!transcript || transcript.length < 220) return null;
    return {
      companyId: config.id,
      periodLabel,
      title: resolved.title || `${config.name} ${periodLabel} Earnings Call`,
      heldAt: resolved.heldAt,
      sourceUrl: candidate.url,
      rawText: transcript,
      transcript: normalizeAsrTranscript(transcript),
      source: {
        provider: "official-ir",
        label: "Official webcast audio; ASR generated (pending verification)",
        url: candidate.url,
        quality: "official",
        usageRights: "internal-summary-only",
        materialType: "audio-asr",
        verbatim: false,
        verification: "machine-generated-pending-review",
        discoveredFrom: candidate.discoveredFrom || rootUrl,
        mediaUrl: resolved.mediaUrl,
      },
    };
  }
  if (/\.(?:mp3|m4a|wav|mp4|webm|m3u8)(?:$|[?#])/i.test(candidate.url)) {
    const audio = await prepareAsrAudioFromUrl(candidate.url);
    const transcript = await transcribePcmAudio(audio);
    if (!transcript || transcript.length < 220) return null;
    return {
      companyId: config.id,
      periodLabel,
      title: `${config.name} ${periodLabel} Earnings Call`,
      sourceUrl: candidate.url,
      rawText: transcript,
      transcript: normalizeAsrTranscript(transcript),
      source: {
        provider: "official-ir",
        label: "Official webcast audio; ASR generated (pending verification)",
        url: candidate.url,
        quality: "official",
        usageRights: "internal-summary-only",
        materialType: "audio-asr",
        verbatim: false,
        verification: "machine-generated-pending-review",
        discoveredFrom: candidate.discoveredFrom || rootUrl,
        mediaUrl: candidate.url,
      },
    };
  }
  const resource = await fetchBytes(candidate.url, MAX_AUDIO_BYTES, Math.min(FETCH_TIMEOUT_MS, deadlineAt - Date.now()));
  if (resource.contentType.includes("html") || /\.(?:html?|aspx?)(?:$|\?)/i.test(resource.url)) {
    const html = resource.bytes.toString("utf8");
    const nested = extractOfficialLinks(html, resource.url)
      .map((link) => candidateFor(link, resource.url, html, periodLabel))
      .filter((item): item is OfficialCandidate => Boolean(item && item.kind === "audio-asr"));
    for (const item of nested) {
      const result = await processAudioCandidate(item, config, periodLabel, rootUrl, seen, deadlineAt, depth + 1);
      if (result) return result;
    }
    return null;
  }
  const fileName = resource.url.split("/").pop() || "earnings-call.audio";
  const audio = await prepareAsrAudio(resource.bytes, fileName, resource.contentType);
  const transcript = await transcribePcmAudio(audio);
  if (!transcript || transcript.length < 220) return null;
  return {
    companyId: config.id,
    periodLabel,
    title: `${config.name} ${periodLabel} Earnings Call`,
    sourceUrl: resource.url,
    rawText: transcript,
    transcript: normalizeAsrTranscript(transcript),
    source: {
      provider: "official-ir",
      label: "Official webcast audio; ASR generated (pending verification)",
      url: resource.url,
      quality: "official",
      usageRights: "internal-summary-only",
      materialType: "audio-asr",
      verbatim: false,
      verification: "machine-generated-pending-review",
      discoveredFrom: rootUrl,
      mediaUrl: resource.url,
    },
  };
}

function withMaterialMetadata(kind: EarningsCallMaterialType): Pick<EarningsCallSource, "label" | "usageRights" | "verbatim" | "verification"> {
  if (kind === "transcript") {
    return { label: "Official investor relations transcript", usageRights: "full-text", verbatim: true, verification: "official-verbatim" };
  }
  return { label: "Official prepared remarks / meeting minutes (not verbatim)", usageRights: "full-text", verbatim: false, verification: "official-non-verbatim" };
}

async function discoverCninfo(config: CompanySourceConfig, periodLabel: string): Promise<EarningsCallProviderResult | null> {
  const deadlineAt = Date.now() + TOTAL_TIMEOUT_MS;
  const materials = await discoverCninfoEarningsCallMaterials(config, periodLabel);
  for (const material of materials.slice(0, 4)) {
    if (Date.now() >= deadlineAt) break;
    try {
      const resource = await fetchBytes(material.documentUrl, MAX_DOCUMENT_BYTES, Math.min(FETCH_TIMEOUT_MS, deadlineAt - Date.now()));
      const rawText = await textFromDocument(resource.url, resource.contentType, resource.bytes);
      const period = parsePeriodLabel(periodLabel);
      const compactText = rawText.replace(/\s+/g, "");
      const periodPattern = {
        Q1: new RegExp(`${period.fiscalYear}年(?:第一季度|一季度|一季报)|${period.fiscalYear}Q1`, "i"),
        Q2: new RegExp(`${period.fiscalYear}年(?:半年度|第二季度|二季度|中期)|${period.fiscalYear}Q2`, "i"),
        Q3: new RegExp(`${period.fiscalYear}年(?:第三季度|三季度|三季报)|${period.fiscalYear}Q3`, "i"),
        Q4: new RegExp(`${period.fiscalYear}年(?:第四季度|四季度)|${period.fiscalYear}Q4`, "i"),
        FY: new RegExp(`${period.fiscalYear}年度|${period.fiscalYear}FY`, "i"),
      }[period.fiscalQuarter];
      if (!periodPattern?.test(compactText)) continue;
      if (!hasEnoughMaterial(rawText, "prepared-remarks")) continue;
      return {
        companyId: config.id,
        periodLabel: parsePeriodLabel(periodLabel).periodLabel,
        title: material.title,
        heldAt: material.heldAt,
        sourceUrl: resource.url,
        rawText,
        source: {
          provider: "official-ir",
          url: resource.url,
          quality: "official",
          materialType: "prepared-remarks",
          ...withMaterialMetadata("prepared-remarks"),
          discoveredFrom: config.irUrl,
        },
      };
    } catch {
      // Try the next official CNINFO activity record.
    }
  }
  return null;
}

export async function discoverOfficialEarningsCall(
  config: CompanySourceConfig,
  periodLabel: string,
): Promise<EarningsCallProviderResult | null> {
  const normalizedPeriod = parsePeriodLabel(periodLabel).periodLabel;
  if (config.id === "chineseall" || config.sourceProvider === "cninfo") return discoverCninfo(config, normalizedPeriod);

  const seeds = adapterSeeds(config, normalizedPeriod);
  const queue = seeds.map((url) => ({ url, depth: 0 }));
  const visited = new Set<string>();
  const candidates = new Map<string, OfficialCandidate>();
  const rootUrl = seeds[0] ?? config.irUrl ?? "";
  const deadlineAt = Date.now() + TOTAL_TIMEOUT_MS;
  const configuredReplayUrls = config.officialEarningsCallReplayUrls ?? [];
  const configuredReplayErrors: string[] = [];
  if (configuredReplayUrls.length && !asrConfigured()) {
    throw new Error(
      `Official webcast found for ${config.name} ${normalizedPeriod}, but no ASR provider is configured: ${configuredReplayUrls.join(", ")}`,
    );
  }
  const seenAudio = new Set<string>();
  for (const replayUrl of configuredReplayUrls) {
    try {
      const audio = await processAudioCandidate(
        {
          url: replayUrl,
          label: "Configured official earnings-call replay",
          kind: "audio-asr",
          score: 200,
          discoveredFrom: rootUrl,
        },
        config,
        normalizedPeriod,
        rootUrl,
        seenAudio,
        Date.now() + TOTAL_TIMEOUT_MS,
      );
      if (audio) return audio;
    } catch (error) {
      configuredReplayErrors.push(error instanceof Error ? error.message : String(error));
    }
  }
  try {
    for (const candidate of await q4FinancialCandidates(config, normalizedPeriod, deadlineAt)) {
      candidates.set(candidate.url, candidate);
    }
  } catch {
    // Not every Q4-hosted IR site exposes the public financial-report feed.
  }
  let pages = 0;
  while (queue.length && pages < MAX_PAGES && Date.now() < deadlineAt) {
    const current = queue.shift();
    if (!current || visited.has(current.url)) continue;
    visited.add(current.url);
    let resource: Awaited<ReturnType<typeof fetchBytes>>;
    try {
      resource = await fetchBytes(current.url, MAX_PAGE_BYTES, Math.min(FETCH_TIMEOUT_MS, deadlineAt - Date.now()));
    } catch {
      continue;
    }
    pages += 1;
    const isHtml = resource.contentType.includes("html") || /\.(?:html?|aspx?)(?:$|\?)/i.test(resource.url) || !resource.contentType;
    if (!isHtml) {
      const kind = classifyOfficialMaterial(resource.url, resource.contentType);
      if (kind) candidates.set(resource.url, { url: resource.url, label: resource.url, kind, score: (kind === "transcript" ? 100 : 70) + periodSignal(resource.url, normalizedPeriod), discoveredFrom: rootUrl });
      continue;
    }
    const html = resource.bytes.toString("utf8");
    const pageText = readableHtmlText(html);
    if (config.id === "alibaba") {
      for (const candidate of alibabaQuarterlyCandidates(html, normalizedPeriod, resource.url)) {
        candidates.set(candidate.url, candidate);
      }
    }
    const selfKind = classifyOfficialMaterial(resource.url);
    if (selfKind && /(?:transcript|prepared|remarks|webcast|audio|replay)/i.test(resource.url)) {
      candidates.set(resource.url, { url: resource.url, label: titleFromHtml(html) ?? resource.url, kind: selfKind, score: (selfKind === "transcript" ? 100 : selfKind === "prepared-remarks" ? 70 : 45) + periodSignal(`${resource.url} ${pageText}`, normalizedPeriod), discoveredFrom: rootUrl });
    }
    for (const link of extractOfficialLinks(html, resource.url)) {
      const candidate = candidateFor(link, resource.url, pageText, normalizedPeriod);
      if (candidate && (!candidates.has(candidate.url) || candidates.get(candidate.url)!.score < candidate.score)) candidates.set(candidate.url, candidate);
      if (current.depth < 2 && shouldCrawl(link, resource.url, normalizedPeriod) && !visited.has(link.url)) queue.push({ url: link.url, depth: current.depth + 1 });
    }
  }

  const sorted = [...candidates.values()].sort((first, second) => second.score - first.score);
  const officialAudioUrls = sorted
    .filter(
      (candidate) =>
        candidate.kind === "audio-asr" &&
        (periodMatches(`${candidate.url} ${candidate.label} ${candidate.discoveredFrom}`, normalizedPeriod) ||
          candidate.score >= 120),
    )
    .slice(0, 4)
    .map((candidate) => candidate.url);
  for (const candidate of sorted.slice(0, 16)) {
    if (Date.now() >= deadlineAt) break;
    try {
      if (candidate.kind === "audio-asr") {
        const audio = await processAudioCandidate(candidate, config, normalizedPeriod, rootUrl, seenAudio, deadlineAt);
        if (audio) return audio;
        continue;
      }
      const resource = await fetchBytes(candidate.url, MAX_DOCUMENT_BYTES, Math.min(FETCH_TIMEOUT_MS, deadlineAt - Date.now()));
      const rawText = await textFromDocument(resource.url, resource.contentType, resource.bytes);
      const detectedKind = candidate.kind === "transcript" || /(?:q\s*&\s*a|question(?:s)?\s+and\s+answer|operator|analyst)/i.test(rawText)
        ? "transcript"
        : "prepared-remarks";
      if (!hasEnoughMaterial(rawText, detectedKind)) continue;
      const metadata = withMaterialMetadata(detectedKind);
      return {
        companyId: config.id,
        periodLabel: normalizedPeriod,
        title: `${config.name} ${normalizedPeriod} Earnings Call`,
        sourceUrl: resource.url,
        rawText,
        transcript: normalizePlainTranscript(rawText),
        source: {
          provider: "official-ir",
          url: resource.url,
          quality: "official",
          materialType: detectedKind,
          discoveredFrom: candidate.discoveredFrom,
          ...metadata,
        },
      };
    } catch {
      // Keep looking: a stale IR link should not prevent a newer official artifact.
    }
  }
  const replayUrls = [...new Set([...officialAudioUrls, ...configuredReplayUrls])];
  if (replayUrls.length && !asrConfigured()) {
    throw new Error(
      `Official webcast found for ${config.name} ${normalizedPeriod}, but no ASR provider is configured: ${replayUrls.join(", ")}`,
    );
  }
  if (configuredReplayErrors.length) {
    throw new Error(`Official replay processing failed: ${configuredReplayErrors.join("; ")}`);
  }
  return null;
}
