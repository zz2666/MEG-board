import type { Company } from "@/lib/mock-data";
import { dataGapReasonLabels } from "@/lib/data-availability";

function csvCell(value: unknown) {
  const valueText = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(valueText) ? '"' + valueText.replaceAll('"', '""') + '"' : valueText;
}

export function buildCompanyMarkdown(company: Company) {
  const change = (value: number | null) => value === null ? "未披露" : value + "%";
  const optionalChange = (value: number | undefined) => value === undefined ? "未披露" : value + "%";
  const metricLines = company.metrics.map(
    (metric) => "| " + metric.label + " | " + metric.displayValue + " | " + change(metric.yoy) + " | " + change(metric.qoq) + " | " + metric.source + " |",
  );
  const segmentLines = company.segments.map(
    (segment) => "| " + segment.name + " | " + segment.displayRevenue + " | " + segment.share + "% | " + change(segment.yoy) + " | " + change(segment.qoq) + " | " + segment.driver + " |",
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
    ...(company.marketReaction
      ? [
          "",
          "- 公告时段：" + (company.marketReaction.eventSession ?? "未披露"),
          "- 行情源：" + (company.marketReaction.provider ?? "未披露"),
          "- 相对基准：" + (company.marketReaction.benchmarkLabel ?? "未披露") + "，超额收益 " + optionalChange(company.marketReaction.excessReturnPct),
          "- 成交量变化：" + optionalChange(company.marketReaction.volumeChangePct) + "，换手率 " + optionalChange(company.marketReaction.turnoverRate),
          "- 计算口径：" + (company.marketReaction.methodology ?? "未披露"),
        ]
      : []),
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
  if (company.marketReaction) {
    const reaction = company.marketReaction;
    rows.push([company.name, company.ticker, company.fiscalPeriod, "market_reaction", "close_change", reaction.closeChangePct, "%", "", "", reaction.methodology]);
    rows.push([company.name, company.ticker, company.fiscalPeriod, "market_reaction", "excess_return", reaction.excessReturnPct, "%", "", "", reaction.benchmarkLabel]);
    rows.push([company.name, company.ticker, company.fiscalPeriod, "market_reaction", "volume_change", reaction.volumeChangePct, "%", "", "", reaction.provider]);
    rows.push([company.name, company.ticker, company.fiscalPeriod, "market_reaction", "turnover_rate", reaction.turnoverRate, "%", "", "", reaction.eventSession]);
  }
  for (const gap of company.dataGaps ?? []) {
    rows.push([company.name, company.ticker, company.fiscalPeriod, "data_gap", gap.label, "", "", "", "", dataGapReasonLabels[gap.reason] + ": " + (gap.details ?? "")]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

export function exportFilename(company: Company, extension: "md" | "csv") {
  return company.id + "-" + company.fiscalPeriod.replaceAll(" ", "-").toLowerCase() + "." + extension;
}
