import { ArrowLeft, Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { dataGapReasonLabels } from "@/lib/data-availability";
import { companyForPeriod, periodMatches } from "@/lib/historical-company";

function change(value: number | null, suffix = "%") {
  if (value === null) return "未披露";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}${suffix}`;
}

export default async function EarningsDetailPage({ params }: PageProps<"/company/[companyId]/earnings/[period]">) {
  const { companyId, period } = await params;
  const dashboard = await getDashboardCompanies();
  const baseCompany = dashboard.companies.find((item) => item.id === companyId);
  if (!baseCompany) notFound();
  const company = companyForPeriod(baseCompany, period);
  if (!company) notFound();
  const isLatest = periodMatches(baseCompany.fiscalPeriod, period);

  return (
    <main className="detail-shell">
      <header className="detail-header">
        <div>
          <Link className="admin-back" href={`/company/${baseCompany.id}`}><ArrowLeft size={16} /> 返回公司详情</Link>
          <p className="eyebrow">Earnings / {company.fiscalPeriod}</p>
          <h1>{company.name} {company.fiscalPeriod}</h1>
          <p>{isLatest ? "当前最新季度，包含完整解析字段。" : "历史季度，按该期已保存数据和来源展示。"}</p>
        </div>
        <div className="detail-actions">
          <a className="detail-button" href={`/api/companies/${company.id}/exports/markdown?period=${encodeURIComponent(company.fiscalPeriod)}`}><Download size={15} /> Markdown</a>
          <a className="detail-button" href={`/api/companies/${company.id}/exports/csv?period=${encodeURIComponent(company.fiscalPeriod)}`}><Download size={15} /> CSV</a>
        </div>
      </header>

      <section className="detail-section">
        <div className="detail-section-title">
          <div><p className="eyebrow">Quarter snapshot</p><h2>{company.quickNote}</h2></div>
          <span className="detail-period-badge">{company.fiscalPeriod}</span>
        </div>
        <div className="detail-metric-list quarter-metrics">
          {company.metrics.map((metric) => (
            <div className="detail-metric" key={metric.label}>
              <span>{metric.label}</span>
              <strong>{metric.displayValue}</strong>
              <small>YoY {change(metric.yoy, metric.unit === "%" ? "pct" : "%")} · QoQ {change(metric.qoq, metric.unit === "%" ? "pct" : "%")}</small>
              <small>{metric.source}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="detail-section">
        <div className="detail-section-title"><div><p className="eyebrow">Business segments</p><h2>分部收入</h2></div></div>
        {company.segments.length ? (
          <div className="detail-table">
            <div className="detail-table-head"><span>分部</span><span>收入</span><span>占比</span><span>YoY</span><span>QoQ</span></div>
            {company.segments.map((segment) => (
              <div className="detail-table-row" key={segment.name}>
                <strong>{segment.name}</strong><span>{segment.displayRevenue}</span><span>{segment.share}%</span><span>{change(segment.yoy)}</span><span>{change(segment.qoq)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="detail-empty">暂无该期可追溯分部；原因：{(company.dataGaps ?? []).find((gap) => gap.field === "segments")?.details ?? dataGapReasonLabels.NOT_DISCLOSED}</div>
        )}
      </section>

      <section className="detail-section detail-note">
        <p className="eyebrow">Source & quality</p>
        <p>{company.reportDate ? `公告/报告日期：${company.reportDate}` : "该期未保存可靠公告日期。"}</p>
        <p>{company.shareReaction}</p>
        {company.sourceUrl ? <a href={company.sourceUrl} target="_blank" rel="noreferrer">{company.sourceLabel ?? "查看该期来源"} <ExternalLink size={13} /></a> : null}
      </section>
    </main>
  );
}
