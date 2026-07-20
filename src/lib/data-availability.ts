import type { Company, DataGap, DataGapReason, MarketReaction } from "@/lib/mock-data";

export const dataGapReasonLabels: Record<DataGapReason, string> = {
  SOURCE_NOT_FOUND: "未发现来源",
  SOURCE_FETCH_FAILED: "来源抓取失败",
  PARSER_NOT_CONFIGURED: "parser 未覆盖",
  PARSER_FAILED: "parser 解析失败",
  NOT_DISCLOSED: "原文未披露",
  NOT_APPLICABLE: "不适用",
  LOW_CONFIDENCE: "低置信度",
  AWAITING_REVIEW: "待人工确认",
  MARKET_DATA_UNAVAILABLE: "行情源不可用",
};

function parseNumber(value: string | undefined) {
  if (!value) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseLegacyMarketReaction(summary: string, sourceUrl?: string): MarketReaction {
  const unavailable = ["待接入", "未配置", "需接入", "实时行情源校验"].some((keyword) =>
    summary.includes(keyword),
  );
  if (unavailable) {
    return {
      status: "unavailable",
      provider: "未接入",
      methodology: "等待可靠公告时间和历史日线行情。",
      sourceUrl,
    };
  }

  const closeChangePct = parseNumber(summary.match(/收盘\s*([+-]?\d+(?:\.\d+)?)%/)?.[1]);
  const openChangePct = parseNumber(summary.match(/开盘\s*([+-]?\d+(?:\.\d+)?)%/)?.[1]);
  const reactionDate = summary.match(/（(\d{4}-\d{2}-\d{2})/)?.[1];
  const baselineDate = summary.match(/基准为\s*(\d{4}-\d{2}-\d{2})/)?.[1];

  return {
    baselineDate,
    reactionDate,
    openChangePct,
    closeChangePct,
    provider: summary.includes("AkShare") ? "AkShare/EastMoney" : "历史行情",
    methodology: "公告日基准收盘至财报后首个交易日开盘/收盘。",
    status: "estimated",
    sourceUrl,
  };
}

function gap(field: string, label: string, reason: DataGapReason, details: string): DataGap {
  return { field, label, reason, status: "open", details };
}

export function inferCompanyDataGaps(company: Company): DataGap[] {
  const gaps: DataGap[] = [];
  if (!company.sourceUrl) {
    gaps.push(gap("sourceUrl", "官方来源", "SOURCE_NOT_FOUND", "当前季度没有可追溯的官方来源链接。"));
  }
  if (!company.reportDate) {
    gaps.push(gap("reportDate", "公告时间", "NOT_DISCLOSED", "来源中未取得可靠公告时间。"));
  }
  if (company.coverage?.parser === "not-configured") {
    gaps.push(gap("parser", "财报 parser", "PARSER_NOT_CONFIGURED", "该公司尚未配置确定性 parser。"));
  } else if (company.coverage?.parser === "registered-unverified") {
    gaps.push(gap("parser", "财报 parser", "AWAITING_REVIEW", "parser 已登记但尚未通过官方样本验收。"));
  }
  if (!company.segments.length) {
    gaps.push(
      gap(
        "segments",
        "业务分部",
        "PARSER_NOT_CONFIGURED",
        "公司级指标已发布，但分部表尚未由 filing-table parser 结构化。",
      ),
    );
  }
  if (!company.metrics.some((metric) => metric.label === "营业利润率")) {
    gaps.push(gap("operatingMargin", "营业利润率", "NOT_DISCLOSED", "当前 parser 未取得可验证的营业利润率。"));
  }
  const reaction = company.marketReaction ?? parseLegacyMarketReaction(company.shareReaction, company.sourceUrl);
  if (reaction.status === "unavailable") {
    gaps.push(
      gap(
        "marketReaction",
        "行情反应",
        "MARKET_DATA_UNAVAILABLE",
        "缺少可靠公告时点或财报后首个交易日行情。",
      ),
    );
  }
  if (company.status === "待校验") {
    gaps.push(gap("review", "人工校验", "AWAITING_REVIEW", "解析结果尚未由人工确认。"));
  }
  return gaps;
}

export function enrichCompanyDataAvailability(company: Company): Company {
  const legacyReaction = parseLegacyMarketReaction(company.shareReaction, company.sourceUrl);
  const marketReaction =
    company.marketReaction?.status === "unavailable" && legacyReaction.status !== "unavailable"
      ? legacyReaction
      : company.marketReaction ?? legacyReaction;
  return {
    ...company,
    marketReaction,
    dataGaps: inferCompanyDataGaps({ ...company, marketReaction }),
  };
}
