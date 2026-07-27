import type {
  Company,
  FinancialMetric as DashboardMetric,
  QuarterPoint,
  Segment,
} from "@/lib/mock-data";
import {
  currencyFromUnit,
  formatMetricDisplay,
  isMonetaryUnit,
  toDashboardMonetaryValue,
} from "@/lib/financial-format";
import type { CompanySourceConfig } from "@/lib/sources/types";
import type {
  ParsedBusinessSegment,
  ParsedEarningsReport,
  ParsedFinancialMetric,
  ParsedQuickNote,
} from "@/lib/sources/types";
import { parseFiscalPeriod } from "@/lib/period";
import { enrichCompanyDataAvailability } from "@/lib/data-availability";
import { buildSegmentHistory } from "@/lib/segment-history";

type ReportLike = {
  fiscalYear: number;
  fiscalQuarter: string;
  periodLabel: string;
  reportDate?: string;
  releaseDate?: string;
  metrics: ParsedFinancialMetric[];
  sourceUrl?: string;
  sourceLabel?: string;
  quickNote?: string;
};

const metricMeta: Record<
  string,
  {
    label: string;
    shortLabel: string;
    rank: string;
  }
> = {
  revenue: { label: "总营收", shortLabel: "Revenue", rank: "官方披露" },
  gross_profit: { label: "毛利润", shortLabel: "Gross Profit", rank: "官方披露" },
  gross_margin: { label: "毛利率", shortLabel: "Gross Margin", rank: "衍生指标" },
  operating_profit: { label: "营业利润", shortLabel: "Operating Profit", rank: "官方披露" },
  operating_margin: { label: "营业利润率", shortLabel: "Operating Margin", rank: "衍生指标" },
  net_income_attributable: { label: "归母净利润", shortLabel: "Net Income", rank: "官方披露" },
};

const segmentColors = ["#1d4ed8", "#0f766e", "#be123c", "#ca8a04", "#7c3aed", "#0891b2"];

function round(value: number, decimals = 1) {
  return Number(value.toFixed(decimals));
}

function formatDate(value?: string) {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

function formatPeriod(report: Pick<ReportLike, "fiscalYear" | "fiscalQuarter">) {
  return `${String(report.fiscalYear).slice(2)}${report.fiscalQuarter}`;
}

function metricValue(report: ReportLike, normalized: string) {
  return report.metrics.find((metric) => metric.normalized === normalized)?.value ?? null;
}

function buildDashboardMetric(
  metric: ParsedFinancialMetric,
  sourceUrl: string | undefined,
  dataQuality: Company["dataQuality"],
): DashboardMetric | null {
  const meta = metricMeta[metric.normalized];
  if (!meta) return null;
  const thirdParty = dataQuality === "AkShare third-party";

  return {
    label: meta.label,
    shortLabel: meta.shortLabel,
    value: isMonetaryUnit(metric.unit) ? toDashboardMonetaryValue(metric.value, metric.unit) : metric.value,
    displayValue: formatMetricDisplay(metric.value, metric.unit),
    unit: metric.unit === "%" ? "%" : currencyFromUnit(metric.unit),
    yoy: metric.yoy ?? null,
    qoq: metric.qoq ?? null,
    source: metric.sourceAnchor,
    sourceUrl,
    rank: thirdParty ? (meta.rank === "衍生指标" ? "第三方衍生" : "第三方指标") : meta.rank,
  };
}

function buildQuarterPoint(report: ReportLike, currencyUnit: string): QuarterPoint {
  const revenue = metricValue(report, "revenue") ?? 0;
  const grossProfit = metricValue(report, "gross_profit") ?? 0;
  const netProfit = metricValue(report, "net_income_attributable") ?? 0;
  const grossMargin = metricValue(report, "gross_margin") ?? (revenue ? (grossProfit / revenue) * 100 : 0);
  const operatingMargin = metricValue(report, "operating_margin");
  const explicitExpenseRatio = metricValue(report, "expense_ratio");
  const operatingProfit = metricValue(report, "operating_profit");
  const expenseRatio = explicitExpenseRatio ?? (
    revenue && operatingProfit !== null ? ((grossProfit - operatingProfit) / revenue) * 100 : null
  );

  const monetaryMultiplier = currencyUnit === "RMB bn" ? 10 : 1;

  return {
    period: formatPeriod(report),
    revenue: round(revenue * monetaryMultiplier),
    grossProfit: round(grossProfit * monetaryMultiplier),
    netProfit: round(netProfit * monetaryMultiplier),
    grossMargin: round(grossMargin),
    operatingMargin: operatingMargin === null ? null : round(operatingMargin),
    expenseRatio: expenseRatio === null ? null : round(expenseRatio),
    reportDate: report.reportDate,
    releaseDate: report.releaseDate,
    sourceUrl: report.sourceUrl,
    sourceLabel: report.sourceLabel,
    quickNote: report.quickNote,
  };
}

function buildSegments(segments: ParsedBusinessSegment[], currentPeriod: string): Segment[] {
  return segments.map((segment, index) => {
    const revenue = segment.revenue ?? 0;
    const revenueUnit = segment.revenueUnit ?? "RMB bn";
    const dashboardRevenue = round(toDashboardMonetaryValue(revenue, revenueUnit));
    const history = buildSegmentHistory({
      currentPeriod,
      currentRevenue: dashboardRevenue,
      yoy: segment.yoy,
      qoq: segment.qoq,
      reported: segment.history?.map((point) => ({
        periodLabel: point.periodLabel,
        revenue: toDashboardMonetaryValue(point.revenue, revenueUnit),
      })),
    });
    return {
      name: segment.name,
      revenue: dashboardRevenue,
      displayRevenue: formatMetricDisplay(revenue, revenueUnit),
      share: segment.share ?? 0,
      yoy: segment.yoy ?? null,
      qoq: segment.qoq ?? null,
      margin: segment.grossMargin ?? undefined,
      driver: segment.driver ?? "官方披露暂未抽取驱动描述。",
      color: segmentColors[index % segmentColors.length],
      trend: history.values,
      trendPeriods: history.periods,
      trendBasis: history.basis,
    };
  });
}

function quickNoteArray(value: string[] | undefined, fallback: string[]) {
  return value?.length ? value : fallback;
}

function marketReaction(note: ParsedQuickNote) {
  return note.marketReaction ?? "行情反应待接入实时行情源";
}

function officialDataQuality(config: CompanySourceConfig): Company["dataQuality"] {
  return config.sourceProvider === "sec" ? "SEC verified" : "Official verified";
}

function officialSourceLabel(config: CompanySourceConfig) {
  if (config.sourceProvider === "sec") return "SEC filing snapshot";
  if (config.sourceProvider === "hkex-ir") return "HKEX / company IR official PDF snapshot";
  if (config.sourceProvider === "cninfo") return "CNINFO official PDF snapshot";
  return "Company IR official source snapshot";
}

export function parsedReportToDashboardCompany(
  config: CompanySourceConfig,
  parsed: ParsedEarningsReport,
  options: {
    dataQuality?: Company["dataQuality"];
    sourceLabel?: string;
  } = {},
): Company {
  const dataQuality = options.dataQuality ?? officialDataQuality(config);
  const period = parseFiscalPeriod(parsed.periodLabel);
  const comparativeReports = parsed.comparativeReports ?? [];
  const reports: ReportLike[] = [
    ...comparativeReports.map((report) => ({
      ...report,
      sourceUrl: parsed.sourceUrl,
      sourceLabel: `${options.sourceLabel ?? officialSourceLabel(config)} · comparative`,
    })),
    {
      fiscalYear: parsed.fiscalYear,
      fiscalQuarter: parsed.fiscalQuarter,
      periodLabel: parsed.periodLabel,
      reportDate: parsed.reportDate,
      releaseDate: parsed.releaseDate,
      metrics: parsed.metrics,
      sourceUrl: parsed.sourceUrl,
      sourceLabel: options.sourceLabel ?? officialSourceLabel(config),
      quickNote: parsed.quickNote.headline,
    },
  ].sort((first, second) => `${first.fiscalYear}${first.fiscalQuarter}`.localeCompare(`${second.fiscalYear}${second.fiscalQuarter}`));
  const metrics = parsed.metrics
    .map((metric) => buildDashboardMetric(metric, parsed.sourceUrl, dataQuality))
    .filter((metric): metric is DashboardMetric => Boolean(metric));
  const currencyUnit =
    parsed.metrics.find((metric) => metric.normalized === "revenue" && isMonetaryUnit(metric.unit))?.unit ??
    "RMB bn";

  return enrichCompanyDataAvailability({
    id: config.id,
    name: config.name,
    ticker: config.displayTicker,
    market: config.market,
    industry: config.industry,
    fiscalPeriod: parsed.periodLabel,
    reportDate: formatDate(parsed.releaseDate ?? parsed.reportDate),
    shareReaction: marketReaction(parsed.quickNote),
    marketReaction: parsed.marketReaction
      ? { ...parsed.marketReaction, status: parsed.marketReaction.status ?? "estimated" }
      : undefined,
    status: "已发布",
    aiTag: "早期产品化",
    dataQuality,
    sourceUrl: parsed.sourceUrl,
    sourceLabel: options.sourceLabel ?? officialSourceLabel(config),
    verifiedAt: new Date().toISOString(),
    coverage: {
      periodKey: period.periodKey,
      financials:
        dataQuality === "SEC verified" || dataQuality === "Official verified"
          ? "official-published"
          : dataQuality === "AkShare third-party"
            ? "third-party-fallback"
            : "demo",
      parser:
        dataQuality === "SEC verified" || dataQuality === "Official verified"
          ? "validated"
          : config.parserProfile
            ? "registered-unverified"
            : "not-configured",
      sourceProvider: config.sourceProvider,
      parserProfile: config.parserProfile,
      lastCheckedAt: new Date().toISOString(),
    },
    quickNote: parsed.quickNote.headline,
    highlights: quickNoteArray(parsed.quickNote.highlights, [`${config.name} ${parsed.periodLabel} 财报已由官方来源解析。`]),
    risks: quickNoteArray(parsed.quickNote.weaknesses, ["后续需补充人工 review。"]),
    metrics,
    quarters: reports.map((report) => buildQuarterPoint(report, currencyUnit)),
    segments: buildSegments(parsed.segments, parsed.periodLabel),
    aiDevelopments: [
      {
        title: "财报披露中的 AI 相关信息",
        category: "财报披露",
        date: formatDate(parsed.releaseDate),
        status: parsed.quickNote.aiSummary ? "早期产品化" : "暂无明确披露",
        summary: parsed.quickNote.aiSummary ?? "当前 snapshot 尚未接入独立 AI 新闻抓取。",
        source: parsed.sourceTitle,
        sourceUrl: parsed.sourceUrl,
      },
    ],
  });
}
