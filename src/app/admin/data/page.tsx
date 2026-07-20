"use client";

import { AlertTriangle, Check, ChevronLeft, Clock3, Database, RefreshCw, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type Issue = {
  id: string;
  field: string;
  label: string;
  reason: string;
  reasonLabel?: string;
  details?: string | null;
  readOnly?: boolean;
  company: { id: string; name: string; ticker: string };
  report: { id: string | null; periodLabel: string; status: string; sourceUrl?: string | null; isHumanReviewed: boolean } | null;
};

type Job = {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  error?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  nextRetryAt?: string | null;
  company?: { name: string; ticker: string } | null;
  canRetry?: boolean;
};

type ReportDetail = {
  id: string;
  periodLabel: string;
  metrics: Array<{ id: string; normalized: string; name: string; value: string | number; unit: string; yoy: string | number | null; qoq: string | number | null }>;
  segments: Array<{ id: string; name: string; revenue: string | number | null; share: string | number | null; yoy: string | number | null; qoq: string | number | null; grossMargin: string | number | null; driver: string | null }>;
};

function jobLabel(type: string) {
  return ({ REFRESH_EARNINGS: "刷新财报", PARSE_FINANCIALS: "解析财务", HUMAN_REVIEW: "人工校验" } as Record<string, string>)[type] ?? type;
}

export default function DataAdminPage() {
  const [tab, setTab] = useState<"reviews" | "jobs">("reviews");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [mode, setMode] = useState<"sql" | "snapshot">("snapshot");
  const [selected, setSelected] = useState<Issue | null>(null);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  const [reviewer, setReviewer] = useState("analyst");
  const [note, setNote] = useState("");
  const [acceptMissing, setAcceptMissing] = useState(false);
  const [metricValues, setMetricValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [reviewResponse, jobResponse] = await Promise.all([
        fetch("/api/admin/reviews", { cache: "no-store" }),
        fetch("/api/admin/jobs", { cache: "no-store" }),
      ]);
      const reviewPayload = await reviewResponse.json();
      const jobPayload = await jobResponse.json();
      setMode(reviewPayload.mode === "sql" ? "sql" : "snapshot");
      setIssues(reviewPayload.issues ?? []);
      setJobs(jobPayload.jobs ?? []);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "后台数据读取失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(handle);
  }, []);

  async function openIssue(issue: Issue) {
    setSelected(issue);
    setDetail(null);
    setActionMessage(null);
    if (!issue.report?.id || issue.readOnly) return;
    const response = await fetch(`/api/admin/reports/${issue.report.id}/review`, { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) {
      setActionMessage(payload.error ?? "财报详情读取失败");
      return;
    }
    const nextDetail = payload.report as ReportDetail;
    setDetail(nextDetail);
    setMetricValues(Object.fromEntries(nextDetail.metrics.map((metric) => [metric.id, String(metric.value)])));
  }

  async function submitReview(decision: "APPROVED" | "CORRECTED" | "REJECTED") {
    if (!selected?.report?.id || selected.readOnly) return;
    const metrics = detail?.metrics
      .map((metric) => ({ id: metric.id, value: Number(metricValues[metric.id]) }))
      .filter((metric) => Number.isFinite(metric.value));
    const response = await fetch(`/api/admin/reports/${selected.report.id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issueId: selected.id, reviewer, decision, note, acceptMissing, metrics }),
    });
    const payload = await response.json();
    if (!response.ok) {
      setActionMessage(payload.error ?? "审核提交失败");
      return;
    }
    setActionMessage(decision === "REJECTED" ? "已退回，问题保持开放。" : "已记录人工校验并更新财报状态。");
    setSelected(null);
    setDetail(null);
    await load();
  }

  async function retry(job: Job) {
    setActionMessage(null);
    const response = await fetch(`/api/admin/jobs/${job.id}/retry`, { method: "POST" });
    const payload = await response.json();
    if (!response.ok) {
      setActionMessage(payload.error ?? "任务重跑失败");
      return;
    }
    setActionMessage("任务已重跑，后台状态已更新。");
    await load();
  }

  const openIssues = useMemo(() => issues.filter((issue) => issue.report?.status !== "PUBLISHED" || issue.reason), [issues]);

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <Link className="admin-back" href="/">
            <ChevronLeft size={16} /> 返回看板
          </Link>
          <p className="eyebrow">Operations / Data quality</p>
          <h1>数据校验后台</h1>
          <p className="admin-subtitle">按字段处理缺口、审核解析结果，并追踪失败任务的重跑状态。</p>
        </div>
        <div className="admin-header-actions">
          <span className={`admin-mode ${mode}`}>
            <Database size={15} /> {mode === "sql" ? "PostgreSQL" : "Snapshot 只读"}
          </span>
          <button className="icon-button" onClick={load} disabled={loading} title="刷新后台数据" aria-label="刷新后台数据">
            <RefreshCw size={17} />
          </button>
        </div>
      </header>

      {mode !== "sql" ? <div className="admin-notice"><AlertTriangle size={17} /> 当前使用 snapshot；审核提交和失败重跑需要配置 PostgreSQL。</div> : null}
      {actionMessage ? <div className="admin-action-message">{actionMessage}</div> : null}

      <nav className="admin-tabs" aria-label="后台模块">
        <button className={tab === "reviews" ? "active" : ""} onClick={() => setTab("reviews")}>
          人工校验 <span>{openIssues.length}</span>
        </button>
        <button className={tab === "jobs" ? "active" : ""} onClick={() => setTab("jobs")}>
          任务监控 <span>{jobs.length}</span>
        </button>
      </nav>

      {tab === "reviews" ? (
        <section className="admin-content-grid">
          <div className="admin-list">
            <div className="admin-list-header"><div><p className="eyebrow">Review queue</p><h2>字段级缺口</h2></div><span>{openIssues.length} 项开放问题</span></div>
            {loading ? <div className="admin-empty">加载中…</div> : null}
            {!loading && !openIssues.length ? <div className="admin-empty"><Check size={22} /> 当前没有开放缺口。</div> : null}
            {openIssues.map((issue) => (
              <button key={issue.id} className={`admin-issue ${selected?.id === issue.id ? "active" : ""}`} onClick={() => openIssue(issue)}>
                <span className="admin-issue-icon"><AlertTriangle size={16} /></span>
                <span className="admin-issue-copy"><strong>{issue.company.name} · {issue.report?.periodLabel ?? "待定期次"}</strong><span>{issue.label} · {issue.reasonLabel ?? issue.reason}</span><small>{issue.details}</small></span>
                <span className="admin-issue-status">{issue.readOnly ? "只读" : "待处理"}</span>
              </button>
            ))}
          </div>

          <aside className="admin-review-panel">
            {!selected ? <div className="admin-empty"><Clock3 size={22} /><strong>选择一项缺口</strong><span>查看财报字段并提交审核决定。</span></div> : selected.readOnly ? <div className="admin-empty"><AlertTriangle size={22} /><strong>{selected.label}</strong><span>{selected.details}</span><small>snapshot 没有可写的财报 ID。</small></div> : (
              <>
                <div className="admin-list-header"><div><p className="eyebrow">Manual review</p><h2>{selected.company.name}</h2><span>{selected.report?.periodLabel} · {selected.label}</span></div><button className="icon-button" onClick={() => setSelected(null)} title="关闭" aria-label="关闭"><X size={16} /></button></div>
                <label className="admin-field"><span>审核人</span><input value={reviewer} onChange={(event) => setReviewer(event.target.value)} /></label>
                {detail?.metrics.length ? <div className="admin-correction-section"><p className="eyebrow">指标修正</p>{detail.metrics.map((metric) => <label className="admin-correction-row" key={metric.id}><span>{metric.name} <small>{metric.unit}</small></span><input inputMode="decimal" value={metricValues[metric.id] ?? ""} onChange={(event) => setMetricValues((current) => ({ ...current, [metric.id]: event.target.value }))} /></label>)}</div> : null}
                <label className="admin-field"><span>审核备注</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="记录来源锚点、修正原因或接受缺失的依据" /></label>
                <label className="admin-checkbox"><input type="checkbox" checked={acceptMissing} onChange={(event) => setAcceptMissing(event.target.checked)} /> 接受该字段确实未披露</label>
                <div className="admin-review-actions"><button className="admin-button approve" onClick={() => submitReview("APPROVED")}><Check size={15} />确认</button><button className="admin-button correct" onClick={() => submitReview("CORRECTED")}><Check size={15} />确认并保存修正</button><button className="admin-button reject" onClick={() => submitReview("REJECTED")}><X size={15} />退回</button></div>
              </>
            )}
          </aside>
        </section>
      ) : (
        <section className="admin-list admin-jobs-list">
          <div className="admin-list-header"><div><p className="eyebrow">Processing jobs</p><h2>刷新与解析任务</h2></div><span>{jobs.length} 条最近任务</span></div>
          {!jobs.length ? <div className="admin-empty"><Clock3 size={22} /> 暂无 SQL 任务记录。</div> : null}
          {jobs.map((job) => <article className="admin-job" key={job.id}><div className={`job-status ${job.status.toLowerCase()}`}><span>{job.status}</span><small>{job.attempts}/{job.maxAttempts}</small></div><div className="admin-job-copy"><strong>{job.company?.name ?? "未关联公司"} · {jobLabel(job.type)}</strong><span>{job.company?.ticker ?? ""} · {job.id}</span>{job.error ? <small>{job.error}</small> : null}</div><div className="admin-job-meta"><span>{job.finishedAt ? new Date(job.finishedAt).toLocaleString() : job.startedAt ? "运行中" : "排队中"}</span>{job.canRetry ? <button className="icon-button" onClick={() => retry(job)} title="失败重跑" aria-label="失败重跑"><RotateCcw size={16} /></button> : null}</div></article>)}
        </section>
      )}
    </main>
  );
}
