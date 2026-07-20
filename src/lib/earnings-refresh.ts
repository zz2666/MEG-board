import { spawn } from "node:child_process";
import { PDFParse } from "pdf-parse";
import { parsedReportToDashboardCompany } from "@/lib/parsed-to-dashboard";
import { prisma } from "@/lib/db";
import { readEarningsSnapshot, writeEarningsSnapshot } from "@/lib/snapshot";
import { mergeDashboardCompany } from "@/lib/snapshot-merge";
import { getCompanyConfig } from "@/lib/sources/company-config";
import { discoverLatestCninfoEarningsAnnouncement } from "@/lib/sources/cninfo";
import { discoverLatestHkexEarningsAnnouncement } from "@/lib/sources/hkex";
import { persistDiscoveredSourceOnly, persistParsedEarningsReport } from "@/lib/sources/persist";
import { parseEarningsReport } from "@/lib/sources/parser";
import { hasPdfTextCompanyProfile } from "@/lib/sources/pdf-text-profile";
import { discoverLatestSecEarningsFiling, fetchSecText, htmlToText, sha256 } from "@/lib/sources/sec";
import { hasSec6kCompanyProfile } from "@/lib/sources/sec-6k-standard-profile";
import type { Company } from "@/lib/mock-data";
import type { CompanySourceConfig } from "@/lib/sources/types";
import { beginRefreshJob, finishRefreshJob } from "@/lib/job-monitor";

type RefreshOptions = {
  persist?: boolean;
  snapshot?: boolean;
  checkLatest?: boolean;
  monitorJobId?: string;
};

type RefreshStep =
  | "checking"
  | "source_found"
  | "fallback"
  | "fetching"
  | "parsing"
  | "updated"
  | "needs_parser"
  | "needs_review"
  | "persist"
  | "failed";

type RefreshJobEvent = {
  step: RefreshStep;
  label: string;
  at: string;
};

type ResolvedSource = {
  sourceUrl: string;
  sourceUrls: string[];
  sourceTitle: string;
  releaseDate: string;
  discovered: boolean;
  fallbackUsed?: boolean;
  fallbackReason?: string;
};

function jobEvent(step: RefreshStep, label: string): RefreshJobEvent {
  return {
    step,
    label,
    at: new Date().toISOString(),
  };
}

function shouldUseDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  return Boolean(databaseUrl && !databaseUrl.includes("localhost:5432"));
}

function isImplementedParser(config: CompanySourceConfig) {
  return (
    config.parserProfile === "netease-q1-2026" ||
    config.parserProfile === "baidu-q1-2026" ||
    config.parserProfile === "aeromexico-20f-2025" ||
    config.parserProfile === "sec-companyfacts-us-tech" ||
    (config.parserProfile === "sec-6k-standard" && hasSec6kCompanyProfile(config.id)) ||
    (config.parserProfile === "pdf-text-standard" && hasPdfTextCompanyProfile(config.id))
  );
}

async function mergeSnapshot(company: Company, sourceUrl: string) {
  const existing = await readEarningsSnapshot();
  const current = existing?.companies.find((item) => item.id === company.id);
  const mergedCompany = mergeDashboardCompany(current, company);
  const companies = existing?.companies.filter((item) => item.id !== company.id) ?? [];
  companies.unshift(mergedCompany);

  await writeEarningsSnapshot({
    generatedAt: new Date().toISOString(),
    provenance: {
      mode: "snapshot",
      note: "Snapshot updated by manual earnings refresh.",
      sourceUrls: [...(existing?.provenance.sourceUrls ?? []), sourceUrl],
    },
    companies,
  });
}

function latestKnownSource(config: CompanySourceConfig): ResolvedSource | null {
  const knownReports = Object.values(config.knownReports ?? {});
  const latestKnown = knownReports.sort((first, second) => second.releaseDate.localeCompare(first.releaseDate))[0];
  if (!latestKnown) return null;
  return {
    sourceUrl: latestKnown.sourceUrl,
    sourceUrls: [latestKnown.sourceUrl, ...(latestKnown.alternateSourceUrls ?? [])],
    sourceTitle: latestKnown.title,
    releaseDate: latestKnown.releaseDate,
    discovered: false,
  };
}

async function resolveSource(config: CompanySourceConfig, options: Pick<RefreshOptions, "checkLatest"> = {}) {
  const knownSource = latestKnownSource(config);
  if (!options.checkLatest) return knownSource;

  let discovered: { documentUrl: string; title: string; releaseDate: string } | null = null;
  try {
    if (config.sourceProvider === "sec") {
      const filing = await discoverLatestSecEarningsFiling(config, {
        afterFilingDate: knownSource?.releaseDate.slice(0, 10),
        maxCandidates: 24,
        fallbackToLatestCandidate: false,
      });
      if (filing) {
        discovered = {
          documentUrl: filing.documentUrl,
          title: filing.primaryDocDescription ?? `${config.name} ${filing.form}`,
          releaseDate: filing.filingDate,
        };
      }
    } else if (config.sourceProvider === "hkex-ir") {
      const announcement = await discoverLatestHkexEarningsAnnouncement(config, {
        afterReleaseDate: knownSource?.releaseDate,
      });
      if (announcement) {
        discovered = {
          documentUrl: announcement.documentUrl,
          title: announcement.title,
          releaseDate: announcement.releaseDate,
        };
      }
    } else if (config.sourceProvider === "cninfo") {
      const announcement = await discoverLatestCninfoEarningsAnnouncement(config, {
        afterReleaseDate: knownSource?.releaseDate,
      });
      if (announcement) {
        discovered = {
          documentUrl: announcement.documentUrl,
          title: announcement.title,
          releaseDate: announcement.releaseDate,
        };
      }
    }
  } catch (error) {
    if (!knownSource) throw error;
    return {
      ...knownSource,
      fallbackUsed: true,
      fallbackReason: `最新公告发现失败：${reasonFromError(error)}`,
    };
  }

  if (discovered && (!knownSource || discovered.releaseDate.slice(0, 10) >= knownSource.releaseDate.slice(0, 10))) {
    return {
      sourceUrl: discovered.documentUrl,
      sourceUrls: [discovered.documentUrl],
      sourceTitle: discovered.title,
      releaseDate: discovered.releaseDate,
      discovered: true,
    };
  }

  return knownSource;
}

async function fetchGenericSourceText(url: string) {
  const response = await fetchGenericSourceResponse(url);

  const contentType = response.headers.get("content-type") ?? "";
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!contentType.includes("pdf") && !url.toLowerCase().endsWith(".pdf")) {
    return htmlToText(bytes.toString("utf8"));
  }

  const parser = new PDFParse({ data: bytes });
  try {
    const text = await parser.getText();
    return text.text
      .replace(/\r/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } finally {
    await parser.destroy();
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchGenericSourceResponse(url: string, attempts = 3) {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Number(process.env.SOURCE_FETCH_TIMEOUT_MS ?? 15_000));
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com",
          Accept: "application/pdf,text/html,application/xhtml+xml",
        },
      });
      if (!response.ok) throw new Error(`source fetch failed ${response.status}: ${url}`);
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(750 * attempt);
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  try {
    return await fetchWithCurl(url);
  } catch (curlError) {
    const fetchReason = reasonFromError(lastError);
    const curlReason = reasonFromError(curlError);
    throw new Error(`${fetchReason}; curl fallback failed: ${curlReason}`);
  }
}

function fetchWithCurl(url: string) {
  const timeoutSeconds = String(Math.ceil(Number(process.env.SOURCE_FETCH_CURL_TIMEOUT_MS ?? 30_000) / 1000));
  const connectTimeoutSeconds = String(
    Math.ceil(Number(process.env.SOURCE_FETCH_CURL_CONNECT_TIMEOUT_MS ?? 12_000) / 1000),
  );
  const userAgent = process.env.SEC_USER_AGENT ?? "earnings-dashboard/0.1 contact: zhouziyi@example.com";
  const args = [
    "-L",
    "--fail",
    "--silent",
    "--show-error",
    "--http1.1",
    "--retry",
    "2",
    "--retry-all-errors",
    "--retry-delay",
    "1",
    "--connect-timeout",
    connectTimeoutSeconds,
    "--max-time",
    timeoutSeconds,
    "-A",
    userAgent,
    url,
  ];

  return new Promise<Response>((resolve, reject) => {
    const child = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `curl exited with ${code}`));
        return;
      }

      const bytes = Buffer.concat(stdout);
      const contentType = bytes.subarray(0, 4).toString("utf8") === "%PDF" ? "application/pdf" : "text/html";
      resolve(new Response(bytes, { status: 200, headers: { "content-type": contentType } }));
    });
  });
}

async function fetchConfiguredSource(config: CompanySourceConfig, source: ResolvedSource) {
  const errors: string[] = [];
  for (const sourceUrl of source.sourceUrls) {
    try {
      const html =
        config.sourceProvider === "sec" ? await fetchSecText(sourceUrl) : await fetchGenericSourceText(sourceUrl);
      return {
        html,
        source: { ...source, sourceUrl, sourceUrls: [sourceUrl] },
      };
    } catch (error) {
      errors.push(`${sourceUrl}: ${reasonFromError(error)}`);
    }
  }
  throw new Error(errors.join("; "));
}

function reasonFromError(error: unknown) {
  return error instanceof Error ? error.message : "Unknown parser error";
}

function sourceOnlyMessage(params: { companyName: string; discovered: boolean; reason: string }) {
  const prefix = params.discovered ? "已发现并抓取最新官方源文件" : "已抓取已配置官方源文件";
  return `${params.companyName}: ${prefix}，但当前 parser 未能发布数据，已标记为待人工校验。原因：${params.reason}`;
}

export async function refreshCompanyEarnings(companyId: string, options: RefreshOptions = {}) {
  const config = getCompanyConfig(companyId);
  if (!config) throw new Error(`Unknown company: ${companyId}`);
  const jobEvents: RefreshJobEvent[] = [jobEvent("checking", "检查官方披露源")];
  const monitorJobId = options.persist
    ? await beginRefreshJob(config, options.monitorJobId).catch((error) => {
        console.warn("Unable to start refresh monitor job", error);
        return null;
      })
    : null;
  async function monitored<T extends { status: string; error?: string; failureStage?: string; jobEvents?: unknown }>(
    result: T,
  ) {
    await finishRefreshJob(monitorJobId, result).catch((error) => {
      console.warn("Unable to finish refresh monitor job", error);
    });
    return result;
  }

  let source: ResolvedSource | null;
  try {
    source = await resolveSource(config, { checkLatest: options.checkLatest ?? false });
  } catch (error) {
    const reason = reasonFromError(error);
    jobEvents.push(jobEvent("failed", "检查官方披露源失败"));
    return monitored({
      status: "failed" as const,
      companyId: config.id,
      failureStage: "discovery" as const,
      error: reason,
      jobEvents,
      message: `${config.name}: 检查官方披露源失败。原因：${reason}`,
    });
  }

  if (!source) {
    jobEvents.push(jobEvent("failed", "未发现可抓取的官方财报源"));
    return monitored({
      status: "skipped" as const,
      companyId: config.id,
      failureStage: "discovery" as const,
      jobEvents,
      message: `${config.name}: 未发现可抓取的官方财报源。`,
    });
  }
  let fallbackUsed = Boolean(source.fallbackUsed);
  if (source.fallbackReason) {
    jobEvents.push(jobEvent("fallback", `回退已知公告：${source.fallbackReason}`));
  }
  jobEvents.push(
    jobEvent(
      "source_found",
      `${source.discovered ? "发现最新官方源文件" : "使用已配置官方源文件"}: ${source.sourceTitle}`,
    ),
  );

  jobEvents.push(jobEvent("fetching", "下载官方原文"));
  let html: string;
  try {
    const loaded = await fetchConfiguredSource(config, source);
    if (loaded.source.sourceUrl !== source.sourceUrl) {
      fallbackUsed = true;
      jobEvents.push(jobEvent("fallback", "主下载地址失败，已使用备用官方 URL"));
    }
    html = loaded.html;
    source = loaded.source;
  } catch (error) {
    const primaryReason = reasonFromError(error);
    const knownSource = latestKnownSource(config);
    if (source.discovered && knownSource && knownSource.sourceUrl !== source.sourceUrl) {
      try {
        jobEvents.push(jobEvent("fallback", "最新公告下载失败，回退已知公告"));
        const loaded = await fetchConfiguredSource(config, knownSource);
        html = loaded.html;
        source = loaded.source;
        fallbackUsed = true;
      } catch (fallbackError) {
        const reason = `${primaryReason}; 已知公告回退也失败：${reasonFromError(fallbackError)}`;
        jobEvents.push(jobEvent("failed", "官方源文件下载失败"));
        return monitored({
          status: "failed" as const,
          companyId: config.id,
          sourceUrl: source.sourceUrl,
          sourceTitle: source.sourceTitle,
          releaseDate: source.releaseDate,
          fallbackUsed,
          failureStage: "download" as const,
          error: reason,
          jobEvents,
          message: `${config.name}: 官方源文件下载失败。原因：${reason}`,
        });
      }
    } else {
      jobEvents.push(jobEvent("failed", "官方源文件下载失败"));
      return monitored({
        status: "failed" as const,
        companyId: config.id,
        sourceUrl: source.sourceUrl,
        sourceTitle: source.sourceTitle,
        releaseDate: source.releaseDate,
        fallbackUsed,
        failureStage: "download" as const,
        error: primaryReason,
        jobEvents,
        message: `${config.name}: 官方源文件下载失败。原因：${primaryReason}`,
      });
    }
  }
  jobEvents.push(jobEvent("parsing", "调用确定性 parser"));

  if (!config.parserProfile || !isImplementedParser(config)) {
    const reason = "Deterministic parser is not implemented for this company/profile.";
    if (options.persist && shouldUseDatabase()) {
      await persistDiscoveredSourceOnly({
        prisma,
        config,
        title: source.sourceTitle,
        url: source.sourceUrl,
        rawText: htmlToText(html),
        contentHash: sha256(html),
        reason,
      });
    }
    jobEvents.push(jobEvent("needs_parser", "源文件已抓取，等待补 parser"));

    return monitored({
      status: "source-only" as const,
      companyId: config.id,
      sourceUrl: source.sourceUrl,
      sourceTitle: source.sourceTitle,
      releaseDate: source.releaseDate,
      fallbackUsed,
      failureStage: "parser" as const,
      jobEvents,
      message: sourceOnlyMessage({
        companyName: config.name,
        discovered: source.discovered,
        reason,
      }),
    });
  }

  let parsed;
  try {
    parsed = await parseEarningsReport({
      config,
      html,
      sourceUrl: source.sourceUrl,
      sourceTitle: source.sourceTitle,
      releaseDate: source.releaseDate,
    });
  } catch (error) {
    const primaryReason = reasonFromError(error);
    const knownSource = latestKnownSource(config);
    if (source.discovered && knownSource && knownSource.sourceUrl !== source.sourceUrl) {
      try {
        jobEvents.push(jobEvent("fallback", "最新公告 parser 失败，回退已知公告"));
        const loaded = await fetchConfiguredSource(config, knownSource);
        const fallbackParsed = await parseEarningsReport({
          config,
          html: loaded.html,
          sourceUrl: loaded.source.sourceUrl,
          sourceTitle: loaded.source.sourceTitle,
          releaseDate: loaded.source.releaseDate,
        });
        parsed = fallbackParsed;
        html = loaded.html;
        source = loaded.source;
        fallbackUsed = true;
      } catch (fallbackError) {
        const reason = `${primaryReason}; 已知公告回退也失败：${reasonFromError(fallbackError)}`;
        if (options.persist && shouldUseDatabase()) {
          await persistDiscoveredSourceOnly({
            prisma,
            config,
            title: source.sourceTitle,
            url: source.sourceUrl,
            rawText: htmlToText(html),
            contentHash: sha256(html),
            reason,
          });
        }
        jobEvents.push(jobEvent("needs_review", "源文件已抓取，parser 失败，等待人工校验"));
        return monitored({
          status: "needs-review" as const,
          companyId: config.id,
          sourceUrl: source.sourceUrl,
          sourceTitle: source.sourceTitle,
          releaseDate: source.releaseDate,
          parserProfile: config.parserProfile,
          fallbackUsed,
          failureStage: "parser" as const,
          error: reason,
          jobEvents,
          message: sourceOnlyMessage({ companyName: config.name, discovered: source.discovered, reason }),
        });
      }
    } else {
      const reason = primaryReason;
      if (options.persist && shouldUseDatabase()) {
        await persistDiscoveredSourceOnly({
          prisma,
          config,
          title: source.sourceTitle,
          url: source.sourceUrl,
          rawText: htmlToText(html),
          contentHash: sha256(html),
          reason,
        });
      }
      jobEvents.push(jobEvent("needs_review", "源文件已抓取，parser 失败，等待人工校验"));
      return monitored({
        status: "needs-review" as const,
        companyId: config.id,
        sourceUrl: source.sourceUrl,
        sourceTitle: source.sourceTitle,
        releaseDate: source.releaseDate,
        parserProfile: config.parserProfile,
        fallbackUsed,
        failureStage: "parser" as const,
        error: reason,
        jobEvents,
        message: sourceOnlyMessage({ companyName: config.name, discovered: source.discovered, reason }),
      });
    }
  }

  if (!parsed) {
    throw new Error(`${config.name}: parser completed without a report`);
  }
  const company = parsedReportToDashboardCompany(config, parsed);

  try {
    if (options.persist && shouldUseDatabase()) {
      await persistParsedEarningsReport(prisma, config, parsed);
    }

    if (options.snapshot ?? !shouldUseDatabase()) {
      await mergeSnapshot(company, parsed.sourceUrl);
    }
  } catch (error) {
    const reason = reasonFromError(error);
    jobEvents.push(jobEvent("failed", "结构化数据写入失败"));
    return monitored({
      status: "failed" as const,
      companyId: config.id,
      sourceUrl: parsed.sourceUrl,
      sourceTitle: parsed.sourceTitle,
      releaseDate: parsed.releaseDate,
      failureStage: "persist" as const,
      error: reason,
      jobEvents,
      message: `${config.name}: 解析成功但写入失败。原因：${reason}`,
    });
  }
  jobEvents.push(jobEvent("updated", "解析成功并更新数据源"));

  return monitored({
    status: "published" as const,
    companyId: config.id,
    sourceUrl: parsed.sourceUrl,
    sourceTitle: parsed.sourceTitle,
    releaseDate: parsed.releaseDate,
    fallbackUsed,
    jobEvents,
    message: fallbackUsed
      ? `${config.name} ${parsed.periodLabel}: 已回退可靠官方公告并更新。`
      : `${config.name} ${parsed.periodLabel}: 已解析并更新。`,
    company,
  });
}
