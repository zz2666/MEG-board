import type { Company, FinancialMetric, MetricKey, QuarterPoint, Segment } from "@/lib/mock-data";
import { formatDashboardMoneyValue, type DisplayCurrency } from "@/lib/financial-format";
import { parseFiscalPeriod, previousFiscalQuarter } from "@/lib/period";

function canonicalPeriod(value: string) {
  const compact = value.replace(/[\s_-]+/g, "").toUpperCase();
  return /^\d{2}(?:Q[1-4]|FY)$/.test(compact) ? `20${compact}` : compact;
}

export function periodMatches(first: string, second: string) {
  return canonicalPeriod(first) === canonicalPeriod(second);
}

function currencyFor(company: Company): DisplayCurrency {
  const unit = company.metrics.find((metric) => metric.unit !== "%")?.unit;
  return unit === "USD" || unit === "HKD" ? unit : "RMB";
}

function periodForYearOffset(value: string, offset: number) {
  const period = parseFiscalPeriod(canonicalPeriod(value));
  return `${period.fiscalYear + offset}${period.fiscalQuarter}`;
}

function rate(current: number, base: number | null | undefined) {
  if (base === null || base === undefined || !Number.isFinite(base) || base === 0) return null;
  return Number((((current - base) / Math.abs(base)) * 100).toFixed(1));
}

function delta(current: number, base: number | null | undefined) {
  if (base === null || base === undefined || !Number.isFinite(base)) return null;
  return Number((current - base).toFixed(1));
}

function comparisonValue(
  quarters: QuarterPoint[],
  quarter: QuarterPoint,
  key: MetricKey,
  comparison: "yoy" | "qoq",
) {
  const target = comparison === "yoy"
    ? periodForYearOffset(quarter.period, -1)
    : previousFiscalQuarter(canonicalPeriod(quarter.period)).periodKey;
  return quarters.find((item) => canonicalPeriod(item.period) === target)?.[key] ?? null;
}

function metricChanges(quarters: QuarterPoint[], quarter: QuarterPoint, key: MetricKey) {
  const current = quarter[key];
  if (current === null) return { yoy: null, qoq: null };
  const yoyBase = comparisonValue(quarters, quarter, key, "yoy");
  const qoqBase = comparisonValue(quarters, quarter, key, "qoq");
  const margin = key === "grossMargin" || key === "operatingMargin" || key === "expenseRatio";
  return {
    yoy: margin ? delta(current, yoyBase) : rate(current, yoyBase),
    qoq: margin ? delta(current, qoqBase) : rate(current, qoqBase),
  };
}

function metric(params: {
  company: Company;
  quarter: QuarterPoint;
  key: MetricKey;
  label: string;
  shortLabel: string;
  value: number;
  unit: string;
}): FinancialMetric {
  const changes = metricChanges(params.company.quarters, params.quarter, params.key);
  const currency = currencyFor(params.company);
  const isRatio = params.unit === "%";
  return {
    label: params.label,
    shortLabel: params.shortLabel,
    value: params.value,
    displayValue: isRatio ? `${params.value.toFixed(1)}%` : formatDashboardMoneyValue(params.value, currency),
    unit: params.unit,
    yoy: changes.yoy,
    qoq: changes.qoq,
    source: params.quarter.sourceLabel ?? "历史结构化数据点",
    sourceUrl: params.quarter.sourceUrl,
    rank: params.quarter.sourceUrl ? "可追溯历史数据" : "历史趋势",
  };
}

function segmentChange(segment: Segment, period: string, comparison: "yoy" | "qoq") {
  const periods = segment.trendPeriods ?? [];
  const currentIndex = periods.findIndex((item) => periodMatches(item, period));
  if (currentIndex < 0) return null;
  const target = comparison === "yoy"
    ? periodForYearOffset(period, -1)
    : previousFiscalQuarter(canonicalPeriod(period)).periodKey;
  const baseIndex = periods.findIndex((item) => canonicalPeriod(item) === target);
  return baseIndex < 0 ? null : rate(segment.trend[currentIndex], segment.trend[baseIndex]);
}

function segmentsForPeriod(company: Company, quarter: QuarterPoint) {
  const currency = currencyFor(company);
  return company.segments.flatMap((segment): Segment[] => {
    const index = segment.trendPeriods?.findIndex((period) => periodMatches(period, quarter.period)) ?? -1;
    if (index < 0 || segment.trend[index] === undefined) return [];
    const revenue = segment.trend[index];
    return [{
      ...segment,
      revenue,
      displayRevenue: formatDashboardMoneyValue(revenue, currency),
      share: quarter.revenue ? Number(((revenue / quarter.revenue) * 100).toFixed(1)) : 0,
      yoy: segmentChange(segment, quarter.period, "yoy"),
      qoq: segmentChange(segment, quarter.period, "qoq"),
    }];
  });
}

function historicalMetrics(company: Company, quarter: QuarterPoint) {
  const currency = currencyFor(company);
  const metrics = [
    metric({ company, quarter, key: "revenue", label: "总营收", shortLabel: "Revenue", value: quarter.revenue, unit: currency }),
    metric({ company, quarter, key: "grossProfit", label: "毛利润", shortLabel: "Gross Profit", value: quarter.grossProfit, unit: currency }),
    metric({ company, quarter, key: "grossMargin", label: "毛利率", shortLabel: "Gross Margin", value: quarter.grossMargin, unit: "%" }),
    metric({ company, quarter, key: "netProfit", label: "归母净利润", shortLabel: "Net Income", value: quarter.netProfit, unit: currency }),
  ];
  if (quarter.operatingMargin !== null) {
    metrics.push(metric({ company, quarter, key: "operatingMargin", label: "营业利润率", shortLabel: "Operating Margin", value: quarter.operatingMargin, unit: "%" }));
  }
  if (quarter.expenseRatio !== null) {
    metrics.push(metric({ company, quarter, key: "expenseRatio", label: "费用率", shortLabel: "Expense Ratio", value: quarter.expenseRatio, unit: "%" }));
  }
  return metrics;
}

function changeText(value: number | null, suffix = "%") {
  if (value === null) return "未披露";
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

export function companyForPeriod(company: Company, period?: string) {
  if (!period || periodMatches(company.fiscalPeriod, period)) return company;
  const quarter = company.quarters.find((item) => periodMatches(item.period, period));
  if (!quarter) return null;
  const metrics = historicalMetrics(company, quarter);
  const revenue = metrics.find((item) => item.label === "总营收")!;
  const grossMargin = metrics.find((item) => item.label === "毛利率")!;
  const quickNote = quarter.quickNote ?? `${company.name} ${quarter.period} 营收 ${revenue.displayValue}，YoY ${changeText(revenue.yoy)}；毛利率 ${grossMargin.displayValue}，同比变化 ${changeText(grossMargin.yoy, "pct")}。`;
  const segments = segmentsForPeriod(company, quarter);
  return {
    ...company,
    fiscalPeriod: quarter.period,
    reportDate: quarter.releaseDate ?? quarter.reportDate ?? "",
    sourceUrl: quarter.sourceUrl,
    sourceLabel: quarter.sourceLabel,
    quickNote,
    highlights: [
      `总营收 ${revenue.displayValue}，YoY ${changeText(revenue.yoy)}，QoQ ${changeText(revenue.qoq)}。`,
      `毛利率 ${grossMargin.displayValue}，同比 ${changeText(grossMargin.yoy, "pct")}。`,
      segments.length ? `已保留 ${segments.length} 个该期可追溯分部数据。` : "该历史期暂无可追溯分部数据。",
    ],
    risks: ["历史页只展示该期已保存的结构化字段，未披露字段不会用 0 补齐。"],
    metrics,
    segments,
    shareReaction: "该历史季度尚未保存结构化行情反应。",
    marketReaction: undefined,
  } satisfies Company;
}
