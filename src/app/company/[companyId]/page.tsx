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

function change(value: number | null) {
  if (value === null) return { label: "未披露", positive: false, negative: false };
  return {
    label: `${value > 0 ? "+" : ""}${value.toFixed(1)}%`,
    positive: value > 0,
    negative: value < 0,
  };
}

const marketSessionLabels = {
  "pre-market": "盘前发布",
  intraday: "盘中发布",
  "post-market": "盘后发布",
  "date-only": "仅确认日期",
};

function signed(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function compactNumber(value: number) {
  return new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(value);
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
        <div className="detail-reaction">
          <span>行情状态{company.marketReaction?.eventSession ? ` · ${marketSessionLabels[company.marketReaction.eventSession]}` : ""}</span>
          <strong>{company.marketReaction?.status === "unavailable" ? "未接入" : company.marketReaction?.closeChangePct !== undefined ? signed(company.marketReaction.closeChangePct) : company.shareReaction}</strong>
          <small>{company.marketReaction?.methodology ?? "财报后首个交易窗口"}</small>
          {company.marketReaction?.excessReturnPct !== undefined || company.marketReaction?.volumeChangePct !== undefined ? <div className="detail-reaction-grid">
            {company.marketReaction.excessReturnPct !== undefined ? <div><span>相对 {company.marketReaction.benchmarkLabel ?? "基准"}</span><b>{signed(company.marketReaction.excessReturnPct)}</b></div> : null}
            {company.marketReaction.volumeChangePct !== undefined ? <div><span>成交量变化</span><b>{signed(company.marketReaction.volumeChangePct)}</b></div> : null}
            {company.marketReaction.turnoverRate !== undefined ? <div><span>换手率</span><b>{company.marketReaction.turnoverRate.toFixed(2)}%</b></div> : null}
            {company.marketReaction.reactionVolume !== undefined ? <div><span>反应日成交量</span><b>{compactNumber(company.marketReaction.reactionVolume)}</b></div> : null}
          </div> : null}
        </div>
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
        <div className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Latest metrics</p><h2>核心指标</h2></div></div><div className="detail-metric-list">{company.metrics.map((metric) => { const yoy = change(metric.yoy); const qoq = change(metric.qoq); return <div className="detail-metric" key={metric.label}><span>{metric.label}</span><strong>{metric.displayValue}</strong><small className={yoy.positive ? "positive-text" : yoy.negative ? "negative-text" : undefined}>{yoy.positive ? <ArrowUpRight size={13} /> : yoy.negative ? <ArrowDownRight size={13} /> : null} YoY {yoy.label} · QoQ {qoq.label}</small></div>; })}</div></div>
        <div className="detail-section"><div className="detail-section-title"><div><p className="eyebrow">Data quality</p><h2>开放缺口</h2></div></div>{(company.dataGaps ?? []).length ? <div className="gap-list">{company.dataGaps?.map((gap) => <div className="gap-item" key={gap.field}><strong>{gap.label}</strong><span>{dataGapReasonLabels[gap.reason]}</span><small>{gap.details}</small></div>)}</div> : <div className="detail-empty">当前季度没有开放缺口。</div>}</div>
      </section>
      {company.sourceUrl ? <p className="detail-source">官方源文件：<a href={company.sourceUrl} target="_blank" rel="noreferrer">{company.sourceLabel ?? company.sourceUrl} <ExternalLink size={13} /></a></p> : null}
    </main>
  );
}
