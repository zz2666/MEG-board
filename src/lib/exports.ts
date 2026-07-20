import type { Company } from "@/lib/mock-data";
import { dataGapReasonLabels } from "@/lib/data-availability";

function csvCell(value: unknown) {
  const valueText = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(valueText) ? '"' + valueText.replaceAll('"', '""') + '"' : valueText;
}

export function buildCompanyMarkdown(company: Company) {
  const metricLines = company.metrics.map(
    (metric) => "| " + metric.label + " | " + metric.displayValue + " | " + metric.yoy + "% | " + metric.qoq + "% | " + metric.source + " |",
  );
  const segmentLines = company.segments.map(
    (segment) => "| " + segment.name + " | " + segment.displayRevenue + " | " + segment.share + "% | " + segment.yoy + "% | " + segment.qoq + "% | " + segment.driver + " |",
  );
  const gapLines = (company.dataGaps ?? []).map(
    (gap) => "- " + gap.label + "：" + dataGapReasonLabels[gap.reason] + (gap.details ? "（" + gap.details + "）" : ""),
  );
  return [
    "# " + company.name + " " + company.fiscalPeriod + " 财报",
    "",
    "- Ticker：" + company.ticker,
    "- 市场：" + company.market,
    "- 公告日：" + (company.reportDate || "未披露"),
    "- 数据质量：" + company.dataQuality,
    "- 来源：" + (company.sourceUrl ?? "未接入"),
    "",
    "## 核心结论",
    "",
    company.quickNote,
    "",
    "## 核心指标",
    "",
    "| 指标 | 数值 | YoY | QoQ | 来源锚点 |",
    "| --- | ---: | ---: | ---: | --- |",
    ...metricLines,
    "",
    "## 业务分部",
    "",
    ...(segmentLines.length
      ? ["| 分部 | 收入 | 占比 | YoY | QoQ | 驱动 |", "| --- | ---: | ---: | ---: | ---: | --- |", ...segmentLines]
      : ["该季度没有已结构化的分部数据。"]),
    "",
    "## 行情反应",
    "",
    company.shareReaction,
    "",
    "## 数据缺口",
    "",
    ...(gapLines.length ? gapLines : ["- 无开放缺口。"]),
    "",
  ].join("\n");
}

export function buildCompanyCsv(company: Company) {
  const header = ["company", "ticker", "period", "record_type", "name", "value", "unit", "yoy", "qoq", "source_or_detail"];
  const rows: unknown[][] = [header];
  for (const metric of company.metrics) {
    rows.push([company.name, company.ticker, company.fiscalPeriod, "metric", metric.label, metric.value, metric.unit, metric.yoy, metric.qoq, metric.source]);
  }
  for (const segment of company.segments) {
    rows.push([company.name, company.ticker, company.fiscalPeriod, "segment", segment.name, segment.revenue, "dashboard currency", segment.yoy, segment.qoq, segment.driver]);
  }
  for (const gap of company.dataGaps ?? []) {
    rows.push([company.name, company.ticker, company.fiscalPeriod, "data_gap", gap.label, "", "", "", "", dataGapReasonLabels[gap.reason] + ": " + (gap.details ?? "")]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

export function exportFilename(company: Company, extension: "md" | "csv") {
  return company.id + "-" + company.fiscalPeriod.replaceAll(" ", "-").toLowerCase() + "." + extension;
}
