import { ArrowLeft, Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { dataGapReasonLabels } from "@/lib/data-availability";
import { formatDashboardMoneyValue } from "@/lib/financial-format";

function periodMatches(periodLabel: string, slug: string) {
  const normalize = (value: string) => {
    const compact = value.replace(/[\s_-]+/g, "").toUpperCase();
    return /^\d{2}(?:Q\d|FY)$/.test(compact) ? `20${compact}` : compact;
  };
  return normalize(periodLabel) === normalize(slug);
}

function currencyForCompany(unit: string | undefined) {
  return unit === "USD" || unit === "HKD" ? unit : "RMB";
}

export default async function EarningsDetailPage({ params }: { params: Promise<{ companyId: string; period: string }> }) {
  const { companyId, period } = await params;
  const dashboard = await getDashboardCompanies();
  const company = dashboard.companies.find((item) => item.id === companyId);
  const quarter = company?.quarters.find((item) => periodMatches(item.period, period));
  if (!company || !quarter) notFound();
  const isLatest = periodMatches(company.fiscalPeriod, period);
  const currency = currencyForCompany(company.metrics.find((metric) => metric.unit !== "%")?.unit);
  const metrics = isLatest ? company.metrics : [
    { label: "总营收", displayValue: formatDashboardMoneyValue(quarter.revenue, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", shortLabel: "Revenue", value: quarter.revenue, rank: "趋势" },
    { label: "毛利润", displayValue: formatDashboardMoneyValue(quarter.grossProfit, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", shortLabel: "Gross Profit", value: quarter.grossProfit, rank: "趋势" },
    { label: "毛利率", displayValue: quarter.grossMargin.toFixed(1) + "%", unit: "%", yoy: 0, qoq: 0, source: "历史趋势结构化点", shortLabel: "Gross Margin", value: quarter.grossMargin, rank: "趋势" },
    { label: "归母净利润", displayValue: formatDashboardMoneyValue(quarter.netProfit, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", shortLabel: "Net Income", value: quarter.netProfit, rank: "趋势" },
  ];
  return (
    <main className="detail-shell">
      <header className="detail-header"><div><Link className="admin-back" href={"/company/" + company.id}><ArrowLeft size={16} /> 返回公司详情</Link><p className="eyebrow">Earnings / {quarter.period}</p><h1>{company.name} {quarter.period}</h1><p>{isLatest ? "当前最新季度，包含完整解析字段。" : "历史趋势季度，页面展示已结构化的趋势数据。"}</p></div><div className="detail-actions"><a className="detail-button" href={"/api/companies/" + company.id + "/exports/markdown?period=" + encodeURIComponent(quarter.period)}><Download size={15} /> Markdown</a><a className="detail-button" href={"/api/companies/" + company.id + "/exports/csv?period=" + encodeURIComponent(quarter.period)}><Download size={15} /> CSV</a></div></header>
      <section className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Quarter snapshot</p><h2>{company.quickNote}</h2></div><span className="detail-period-badge">{quarter.period}</span></div><div className="detail-metric-list quarter-metrics">{metrics.map((metric) => <div className="detail-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.displayValue}</strong><small>{metric.source}</small></div>)}</div></section>
      {isLatest ? <section className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Business segments</p><h2>分部收入</h2></div></div>{company.segments.length ? <div className="detail-table"><div className="detail-table-head"><span>分部</span><span>收入</span><span>占比</span><span>YoY</span><span>QoQ</span></div>{company.segments.map((segment) => <div className="detail-table-row" key={segment.name}><strong>{segment.name}</strong><span>{segment.displayRevenue}</span><span>{segment.share}%</span><span>{segment.yoy}%</span><span>{segment.qoq}%</span></div>)}</div> : <div className="detail-empty">暂无结构化分部；原因：{(company.dataGaps ?? []).find((gap) => gap.field === "segments")?.details ?? dataGapReasonLabels.PARSER_NOT_CONFIGURED}</div>}</section> : null}
      <section className="detail-section detail-note"><p className="eyebrow">Source & quality</p><p>{company.shareReaction}</p>{company.sourceUrl ? <a href={company.sourceUrl} target="_blank" rel="noreferrer">{company.sourceLabel ?? "查看官方源文件"} <ExternalLink size={13} /></a> : null}</section>
    </main>
  );
}
