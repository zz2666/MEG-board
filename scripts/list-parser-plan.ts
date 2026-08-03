import "dotenv/config";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readEarningsCallSnapshot } from "@/lib/earnings-calls/snapshot";
import { readEarningsSnapshot } from "@/lib/snapshot";
import { trackedCompanyConfigs } from "@/lib/sources/company-config";
import { hasPdfTextCompanyProfile } from "@/lib/sources/pdf-text-profile";
import { hasSec6kCompanyProfile } from "@/lib/sources/sec-6k-standard-profile";

const registeredProfiles = new Set([
  "netease-q1-2026",
  "baidu-q1-2026",
  "aeromexico-20f-2025",
  "sec-companyfacts-us-tech",
]);

const missingCallNextActions: Record<string, string> = {
  aeromexico: "向 Aeromexico IR 获取当期电话会录音或逐字稿，或接入有授权的第三方来源；也可人工导入材料。",
  chineseall: "继续在巨潮资讯检索业绩说明会/投资者关系活动记录；没有公开材料时需要公司授权来源或人工补录。",
  weibo: "从微博 IR 或其活动 CDN 获取当期材料；无法公开访问时改用授权第三方或人工补录。",
  netease: "从网易 IR 或其活动 CDN 获取当期材料；无法公开访问时改用授权第三方或人工补录。",
  baidu: "从百度 IR 或其活动 CDN 获取当期材料；无法公开访问时改用授权第三方或人工补录。",
};

function hasComputedMarketReaction(value?: string) {
  return Boolean(value && !["待接入", "未配置", "需接入", "实时行情源校验"].some((keyword) => value.includes(keyword)));
}

function parserFamily(profile: string | undefined) {
  if (profile === "sec-companyfacts-us-tech") return "SEC CompanyFacts / 10-Q XBRL";
  if (profile === "sec-6k-standard") return "SEC 6-K Exhibit HTML";
  if (profile === "pdf-text-standard") return "Official PDF text parser";
  if (profile === "aeromexico-20f-2025") return "SEC 20-F / 6-K parser";
  if (profile?.includes("q1-2026")) return "Deterministic company profile";
  return "Source discovery only";
}

function parserRegistered(companyId: string, profile: string | undefined) {
  return (
    registeredProfiles.has(profile ?? "") ||
    (profile === "pdf-text-standard" && hasPdfTextCompanyProfile(companyId)) ||
    (profile === "sec-6k-standard" && hasSec6kCompanyProfile(companyId))
  );
}

async function main() {
  const [earnings, calls] = await Promise.all([readEarningsSnapshot(), readEarningsCallSnapshot()]);
  const rows = trackedCompanyConfigs.map((company) => {
    const financial = earnings?.companies.find((item) => item.id === company.id);
    const call = calls.calls
      .filter((item) => item.companyId === company.id)
      .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))[0];
    const officialPublished =
      financial?.dataQuality === "SEC verified" || financial?.dataQuality === "Official verified";
    const earningsCall = call
      ? call.source.materialType === "prepared-remarks"
        ? "official-non-verbatim"
        : call.source.verification ?? "transcript"
      : company.officialEarningsCallReplayUrls?.length
        ? "official-media-only"
        : "missing";
    const mediaOnly = earningsCall === "official-media-only";
    const officialEntryPoints = [
      ...(company.officialEarningsCallSeeds ?? []),
      ...(company.irUrl ? [company.irUrl] : []),
    ].filter((value, index, values) => values.indexOf(value) === index);
    const segmentHistoryPeriods = Math.max(
      0,
      ...(financial?.segments.map((segment) => segment.trendPeriods?.length ?? segment.trend.length) ?? []),
    );
    return {
      id: company.id,
      name: company.name,
      provider: company.sourceProvider,
      family: parserFamily(company.parserProfile),
      parserStatus: officialPublished
        ? "validated"
        : parserRegistered(company.id, company.parserProfile)
          ? "registered-unverified"
          : "not-configured",
      financialPeriod: financial?.fiscalPeriod ?? "none",
      financialCoverage: officialPublished
        ? "official-published"
        : financial?.dataQuality === "AkShare third-party"
          ? "third-party-fallback"
          : "missing",
      segmentCoverage: financial?.segments.length ? `yes:${financial.segments.length}` : "no",
      segmentHistoryPeriods,
      marketReaction: hasComputedMarketReaction(financial?.shareReaction) ? "available" : "unavailable",
      operatingMarginPoints: financial?.quarters.filter((quarter) => quarter.operatingMargin !== null).length ?? 0,
      expenseRatioPoints: financial?.quarters.filter((quarter) => quarter.expenseRatio !== null).length ?? 0,
      earningsCall,
      earningsCallSourceStatus: call
        ? "material-published"
        : mediaOnly
          ? "official-replay-found"
          : company.earningsCallDisclosure?.status ?? "official-discovery-empty",
      ...(company.earningsCallDisclosure
        ? {
            earningsCallDisclosureHistorySince: company.earningsCallDisclosure.historySince ?? null,
            earningsCallDisclosureEvidenceUrls: company.earningsCallDisclosure.evidenceUrls ?? [],
          }
        : {}),
      earningsCallNextAction: call
        ? "none"
        : mediaOnly
          ? "配置 ASR PCM 接口后重新运行 refresh:calls；若回放页要求登录，还需提供授权媒体直链或 PCM 文件。"
          : company.earningsCallDisclosure?.status === "not-published"
            ? "不把会前通知当作电话会材料；如需入库只能补充公司授权的会后纪要、回放或人工材料。"
            : company.earningsCallDisclosure
              ? "当前已确认公司历史上有电话会/归档回放；需从可用网络出口或授权第三方取得媒体/文字稿后再导入。"
          : missingCallNextActions[company.id] ?? "补充官方来源、授权第三方逐字稿或人工导入材料。",
      officialEarningsCallEntryPoints: officialEntryPoints,
    };
  });

  console.table(rows);
  const summary = {
    total: rows.length,
    officialPublished: rows.filter((item) => item.financialCoverage === "official-published").length,
    thirdPartyFallback: rows.filter((item) => item.financialCoverage === "third-party-fallback").length,
    parserValidated: rows.filter((item) => item.parserStatus === "validated").length,
    parserRegisteredUnverified: rows.filter((item) => item.parserStatus === "registered-unverified").length,
    earningsCallPublished: rows.filter((item) => !["missing", "official-media-only"].includes(item.earningsCall)).length,
    earningsCallMediaOnly: rows.filter((item) => item.earningsCall === "official-media-only").length,
    earningsCallMissing: rows.filter((item) => item.earningsCall === "missing").length,
    segmentPublished: rows.filter((item) => item.segmentCoverage !== "no").length,
    segmentMultiPeriod: rows.filter((item) => item.segmentHistoryPeriods > 1).length,
    marketReactionPublished: rows.filter((item) => item.marketReaction === "available").length,
    operatingMarginHistory: rows.filter((item) => item.operatingMarginPoints > 1).length,
    expenseRatioHistory: rows.filter((item) => item.expenseRatioPoints > 1).length,
  };
  console.log(JSON.stringify({ summary }));

  if (process.argv.includes("--write")) {
    const outputPath = path.join(process.cwd(), "data", "coverage-report.json");
    await fs.writeFile(outputPath, `${JSON.stringify({ generatedAt: new Date().toISOString(), summary, companies: rows }, null, 2)}\n`);
    console.log(`wrote ${outputPath}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
