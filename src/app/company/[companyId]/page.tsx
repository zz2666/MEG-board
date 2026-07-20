import { ArrowDownRight, ArrowUpRight, BarChart3, ChevronLeft, Download, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { dataGapReasonLabels } from "@/lib/data-availability";
import { formatDashboardMoneyValue, type DisplayCurrency } from "@/lib/financial-format";

function displayCurrency(company: { metrics: Array<{ unit: string }> }): DisplayCurrency {
  const unit = company.metrics.find((metric) => metric.unit !== "%")?.unit;
  return unit === "USD" || unit === "HKD" ? unit : "RMB";
}

export default async function CompanyDetailPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const dashboard = await getDashboardCompanies();
  const company = dashboard.companies.find((item) => item.id === companyId);
  if (!company) notFound();
  const currency = displayCurrency(company);

  return (
    <main className="detail-shell">
      <header className="detail-header">
        <div>
          <Link className="admin-back" href="/"><ChevronLeft size={16} /> 返回看板</Link>
          <p className="eyebrow">Company / {company.ticker}</p>
          <h1>{company.name}</h1>
          <p>{company.industry} · 最新 {company.fiscalPeriod} · {company.dataQuality}</p>
        </div>
        <div className="detail-actions">
          <a className="detail-button" href={"/api/companies/" + company.id + "/exports/markdown"}><Download size={15} /> Markdown</a>
          <a className="detail-button" href={"/api/companies/" + company.id + "/exports/csv"}><Download size={15} /> CSV</a>
        </div>
      </header>
      <section className="detail-hero">
        <div><p className="eyebrow">Quick Note</p><h2>{company.quickNote}</h2><p>{company.shareReaction}</p></div>
        <div className="detail-reaction"><span>行情状态</span><strong>{company.marketReaction?.status === "unavailable" ? "未接入" : company.marketReaction?.closeChangePct !== undefined ? (company.marketReaction.closeChangePct > 0 ? "+" : "") + company.marketReaction.closeChangePct.toFixed(1) + "%" : company.shareReaction}</strong><small>{company.marketReaction?.methodology ?? "财报后首个交易窗口"}</small></div>
      </section>
      <section className="detail-section">
        <div className="detail-section-title"><div><p className="eyebrow">Quarter history</p><h2>季度记录</h2></div><BarChart3 size={20} /></div>
        <div className="quarter-grid">
          {company.quarters.map((quarter) => {
            const slug = quarter.period.replace(/^(\d{2})(Q|FY)/, "20$1-$2");
            return <Link className="quarter-card" href={"/company/" + company.id + "/earnings/" + slug} key={quarter.period}><strong>{quarter.period}</strong><span>营收 {formatDashboardMoneyValue(quarter.revenue, currency)}</span><span>毛利率 {quarter.grossMargin.toFixed(1)}%</span><span>净利润 {formatDashboardMoneyValue(quarter.netProfit, currency)}</span><ExternalLink size={14} /></Link>;
          })}
        </div>
      </section>
      <section className="detail-columns">
        <div className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Latest metrics</p><h2>核心指标</h2></div></div><div className="detail-metric-list">{company.metrics.map((metric) => <div className="detail-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.displayValue}</strong><small className={metric.yoy >= 0 ? "positive-text" : "negative-text"}>{metric.yoy >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />} YoY {metric.yoy}% · QoQ {metric.qoq}%</small></div>)}</div></div>
        <div className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Data quality</p><h2>开放缺口</h2></div></div>{(company.dataGaps ?? []).length ? <div className="gap-list">{company.dataGaps?.map((gap) => <div className="gap-item" key={gap.field}><strong>{gap.label}</strong><span>{dataGapReasonLabels[gap.reason]}</span><small>{gap.details}</small></div>)}</div> : <div className="detail-empty">当前季度没有开放缺口。</div>}</div>
      </section>
      {company.sourceUrl ? <p className="detail-source">官方源文件：<a href={company.sourceUrl} target="_blank" rel="noreferrer">{company.sourceLabel ?? company.sourceUrl} <ExternalLink size={13} /></a></p> : null}
    </main>
  );
}
