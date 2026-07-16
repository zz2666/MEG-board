"use client";

import {
  ChevronRight,
  ExternalLink,
  FileText,
  LoaderCircle,
  MessageSquareText,
  PhoneCall,
  Quote,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingUp,
  Upload,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import type { EarningsCallView, TranscriptTurn } from "@/lib/earnings-calls/types";

type Props = {
  companyId: string;
  companyName: string;
  periodLabel: string;
};

type CallState = {
  key: string;
  loading: boolean;
  call: EarningsCallView | null;
  error?: string;
  message?: string;
};

type TranscriptState = {
  callId: string;
  loading: boolean;
  turns: TranscriptTurn[];
  limited?: boolean;
  error?: string;
};

function formatDate(value?: string) {
  if (!value) return "日期未披露";
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" }).format(
    new Date(value),
  );
}

function sourceQualityLabel(call: EarningsCallView) {
  if (call.source.materialType === "audio-asr") return "ASR 生成 · 待校验";
  if (call.source.materialType === "prepared-remarks") {
    if (call.source.quality === "official") return "官方材料 · 非逐字稿";
    if (call.source.quality === "third-party") return "第三方材料 · 非逐字稿";
    return "人工材料 · 非逐字稿";
  }
  if (call.source.quality === "official") return "官方来源";
  if (call.source.quality === "third-party") return "第三方 API";
  return "人工补录";
}

function materialLabel(call: EarningsCallView) {
  if (call.source.materialType === "audio-asr") return "ASR 生成稿";
  if (call.source.materialType === "prepared-remarks") return "Prepared remarks / 会议纪要";
  return "逐字稿";
}

function analysisLabel(call: EarningsCallView) {
  return call.note.model ? "AI 标准化解析" : "规则抽取 · 待 AI 解析";
}

export function EarningsCallBrief({ companyId, companyName, periodLabel }: Props) {
  const requestKey = `${companyId}:${periodLabel}`;
  const [state, setState] = useState<CallState>({ key: requestKey, loading: true, call: null });
  const [refreshing, setRefreshing] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [highlightedTurns, setHighlightedTurns] = useState<string[]>([]);
  const [transcript, setTranscript] = useState<TranscriptState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setState({ key: requestKey, loading: true, call: null });
    async function load() {
      try {
        const params = new URLSearchParams({ periodLabel });
        const response = await fetch(
          `/api/companies/${companyId}/earnings-calls/latest?${params.toString()}`,
          { cache: "no-store" },
        );
        const payload = (await response.json()) as { call?: EarningsCallView | null; error?: string };
        if (!response.ok) throw new Error(payload.error ?? `Earnings call API ${response.status}`);
        if (!cancelled) setState({ key: requestKey, loading: false, call: payload.call ?? null });
      } catch (error) {
        if (!cancelled) {
          setState({
            key: requestKey,
            loading: false,
            call: null,
            error: error instanceof Error ? error.message : "电话会加载失败",
          });
        }
      }
    }
    load();
    setTranscriptOpen(false);
    setTranscript(null);
    setImportOpen(false);
    return () => {
      cancelled = true;
    };
  }, [companyId, periodLabel, requestKey]);

  const activeState = state.key === requestKey ? state : { key: requestKey, loading: true, call: null };
  const call = activeState.call;

  async function refresh() {
    setRefreshing(true);
    setState((current) => ({ ...current, error: undefined, message: undefined }));
    try {
      const response = await fetch(`/api/companies/${companyId}/refresh-earnings-call`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ periodLabel }),
      });
      const payload = (await response.json()) as {
        call?: EarningsCallView;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.call) throw new Error(payload.error ?? `Refresh API ${response.status}`);
      setState({ key: requestKey, loading: false, call: payload.call, message: payload.message });
    } catch (error) {
      setState((current) => ({
        ...current,
        error: error instanceof Error ? error.message : "电话会来源检查失败",
      }));
    } finally {
      setRefreshing(false);
    }
  }

  async function submitImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setImporting(true);
    setState((current) => ({ ...current, error: undefined, message: undefined }));
    try {
      const form = new FormData(event.currentTarget);
      form.set("periodLabel", periodLabel);
      const response = await fetch(`/api/companies/${companyId}/earnings-calls/import`, {
        method: "POST",
        body: form,
      });
      const payload = (await response.json()) as {
        call?: EarningsCallView;
        message?: string;
        error?: string;
      };
      if (!response.ok || !payload.call) throw new Error(payload.error ?? `Import API ${response.status}`);
      setState({ key: requestKey, loading: false, call: payload.call, message: payload.message });
      setImportOpen(false);
    } catch (error) {
      setState((current) => ({
        ...current,
        error: error instanceof Error ? error.message : "电话会导入失败",
      }));
    } finally {
      setImporting(false);
    }
  }

  async function openTranscript(turnIds: string[] = []) {
    if (!call) return;
    setHighlightedTurns(turnIds);
    setTranscriptOpen(true);
    if (transcript?.callId === call.id && transcript.turns.length) return;
    setTranscript({ callId: call.id, loading: true, turns: [] });
    try {
      const response = await fetch(`/api/earnings-calls/${call.id}/transcript`, { cache: "no-store" });
      const payload = (await response.json()) as {
        turns?: TranscriptTurn[];
        limited?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error ?? `Transcript API ${response.status}`);
      setTranscript({
        callId: call.id,
        loading: false,
        turns: payload.turns ?? [],
        limited: payload.limited,
      });
    } catch (error) {
      setTranscript({
        callId: call.id,
        loading: false,
        turns: [],
        error: error instanceof Error ? error.message : "逐字稿加载失败",
      });
    }
  }

  return (
    <>
      <section className="call-brief" aria-labelledby="earnings-call-title">
        <div className="call-brief-header">
          <div className="call-title-group">
            <span className="call-icon"><PhoneCall size={19} /></span>
            <div>
              <p className="eyebrow">Earnings Call Brief</p>
              <h3 id="earnings-call-title">{companyName} 电话会</h3>
            </div>
          </div>
          <div className="call-actions">
            <button
              className="call-icon-button"
              onClick={refresh}
              disabled={refreshing}
              aria-label="检查电话会来源"
              title="检查电话会来源"
            >
              <RefreshCw size={17} className={refreshing ? "spin" : ""} />
            </button>
            <button className="call-command" onClick={() => setImportOpen(true)}>
              <Upload size={16} />
              补录
            </button>
          </div>
        </div>

        {activeState.loading ? (
          <div className="call-empty"><LoaderCircle className="spin" size={22} /><span>正在读取 {periodLabel} 电话会</span></div>
        ) : call ? (
          <div className="call-content">
            <div className="call-meta">
              <span>{call.periodLabel}</span>
              <span>{formatDate(call.heldAt)}</span>
              <span className={`call-quality ${call.source.quality}`}>{sourceQualityLabel(call)}</span>
              <span>{materialLabel(call)}</span>
              <span className={`call-analysis-status ${call.note.model ? "ai" : "pending"}`}>
                {analysisLabel(call)}
              </span>
              <span>{call.transcriptTurnCount} 段发言</span>
              {call.source.url ? (
                <a href={call.source.url} target="_blank" rel="noreferrer">
                  {call.source.label}<ExternalLink size={12} />
                </a>
              ) : null}
            </div>
            <div className="call-headline">
              <Quote size={20} />
              <strong>{call.note.headline}</strong>
            </div>
            {call.note.financialKpis?.length ? (
              <section className="call-standard-section">
                <div className="call-section-title"><TrendingUp size={15} /><h4>关键 KPI</h4></div>
                <div className="call-kpi-grid">
                  {call.note.financialKpis.slice(0, 6).map((item) => (
                    <button key={`${item.label}-${item.value}`} onClick={() => openTranscript(item.turnIds)}>
                      <span>{item.label}</span><strong>{item.value}</strong><small>{item.context}</small>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            <div className="call-insights">
              <section>
                <div className="call-section-title"><FileText size={15} /><h4>管理层表态</h4></div>
                {call.note.managementHighlights.length ? (
                  <ul>
                    {call.note.managementHighlights.slice(0, 4).map((item) => (
                      <li key={`${item.text}-${item.turnIds.join("-")}`}>
                        <span>{item.text}</span>
                        <button onClick={() => openTranscript(item.turnIds)}>原文 <ChevronRight size={12} /></button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="call-muted">暂无已校验表态</p>}
              </section>
              <section>
                <div className="call-section-title"><RefreshCw size={15} /><h4>指引与观察</h4></div>
                {[...call.note.guidance, ...call.note.watchItems].length ? (
                  <ul>
                    {[...call.note.guidance, ...call.note.watchItems].slice(0, 4).map((item) => (
                      <li key={`${item.text}-${item.turnIds.join("-")}`}>
                        <span>{item.text}</span>
                        <button onClick={() => openTranscript(item.turnIds)}>原文 <ChevronRight size={12} /></button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="call-muted">本次未提取到明确指引</p>}
              </section>
            </div>
            {call.note.strategicTopics?.length || call.note.risks?.length || call.note.capitalAllocation?.length ? (
            <div className="call-standard-grid">
                {call.note.strategicTopics?.length ? <section>
                  <div className="call-section-title"><Target size={15} /><h4>战略主题</h4></div>
                  {call.note.strategicTopics?.length ? (
                    <ul>{call.note.strategicTopics.slice(0, 4).map((item) => (
                      <li key={item.topic}>
                        <button onClick={() => openTranscript(item.turnIds)}>
                          <span className={`call-sentiment ${item.sentiment}`}>{item.sentiment === "positive" ? "积极" : item.sentiment === "cautious" ? "审慎" : "中性"}</span>
                          <strong>{item.topic}</strong><small>{item.takeaway}</small>
                        </button>
                      </li>
                    ))}</ul>
                  ) : null}
                </section> : null}
                {[...(call.note.risks ?? []), ...(call.note.capitalAllocation ?? [])].length ? <section>
                  <div className="call-section-title"><ShieldAlert size={15} /><h4>风险与资本配置</h4></div>
                  {[...(call.note.risks ?? []), ...(call.note.capitalAllocation ?? [])].length ? (
                    <ul>{[...(call.note.risks ?? []), ...(call.note.capitalAllocation ?? [])].slice(0, 4).map((item) => (
                      <li key={`${item.text}-${item.turnIds.join("-")}`}>
                        <span>{item.text}</span><button onClick={() => openTranscript(item.turnIds)}>原文 <ChevronRight size={12} /></button>
                      </li>
                    ))}</ul>
                  ) : null}
                </section> : null}
              </div>
            ) : null}
            <div className="call-qa">
              <div className="call-section-title"><MessageSquareText size={15} /><h4>重点 Q&amp;A</h4></div>
              {call.note.qaHighlights.length ? (
                <div className="call-qa-list">
                  {call.note.qaHighlights.slice(0, 3).map((item) => (
                    <button key={`${item.analyst}-${item.question}`} onClick={() => openTranscript(item.turnIds)}>
                      <span>{item.analyst}</span>
                      <strong>{item.question}</strong>
                      <small>{item.answer}</small>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </div>
              ) : <p className="call-muted">暂无可引用的分析师问答</p>}
            </div>
            <button className="transcript-command" onClick={() => openTranscript()}>
              <FileText size={16} />查看{materialLabel(call)}
            </button>
          </div>
        ) : (
          <div className="call-empty">
            <PhoneCall size={22} />
            <strong>尚未取得 {periodLabel} 电话会材料</strong>
            <span>来源状态：官方 IR 未配置，免费 API 未返回记录</span>
            <div>
              <button className="call-command" onClick={refresh} disabled={refreshing}>
                <RefreshCw size={16} className={refreshing ? "spin" : ""} />检查来源
              </button>
              <button className="call-command secondary" onClick={() => setImportOpen(true)}>
                <Upload size={16} />补录逐字稿
              </button>
            </div>
          </div>
        )}

        {activeState.message ? <div className="call-feedback success">{activeState.message}</div> : null}
        {activeState.error ? <div className="call-feedback error">{activeState.error}</div> : null}
      </section>

      {importOpen ? (
        <div className="call-modal-backdrop" role="presentation" onMouseDown={() => setImportOpen(false)}>
          <form
            className="call-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="call-import-title"
            onSubmit={submitImport}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="call-modal-header">
              <div><p className="eyebrow">Manual Import</p><h3 id="call-import-title">补录 {periodLabel} 逐字稿</h3></div>
              <button type="button" className="call-icon-button" onClick={() => setImportOpen(false)} aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <label>标题<input name="title" defaultValue={`${companyName} ${periodLabel} Earnings Call`} /></label>
            <label>材料类型<select name="materialType" defaultValue="transcript"><option value="transcript">官方/人工逐字稿</option><option value="prepared-remarks">Prepared remarks / 会议纪要（非逐字稿）</option></select></label>
            <label>原文链接<input name="sourceUrl" type="url" placeholder="https://" /></label>
            <label>会议日期<input name="heldAt" type="date" /></label>
            <label>上传文件<input name="file" type="file" accept=".txt,.md,.html,.htm,.pdf,text/plain,text/markdown,text/html,application/pdf" /></label>
            <label>或粘贴逐字稿<textarea name="transcript" rows={10} placeholder="Speaker -- Title: transcript text" /></label>
            <button className="call-submit" type="submit" disabled={importing}>
              {importing ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />}
              {importing ? "处理中" : "导入并生成摘要"}
            </button>
          </form>
        </div>
      ) : null}

      {transcriptOpen && call ? (
        <div className="transcript-backdrop" role="presentation" onMouseDown={() => setTranscriptOpen(false)}>
          <aside className="transcript-drawer" aria-label="电话会逐字稿" onMouseDown={(event) => event.stopPropagation()}>
            <div className="transcript-header">
              <div><p className="eyebrow">Transcript</p><h3>{call.title}</h3></div>
              <button className="call-icon-button" onClick={() => setTranscriptOpen(false)} aria-label="关闭逐字稿">
                <X size={17} />
              </button>
            </div>
            {call.source.materialType === "prepared-remarks" ? <div className="transcript-notice">这是官方 prepared remarks / 会议纪要，不是电话会逐字稿。</div> : null}
            {call.source.materialType === "audio-asr" ? <div className="transcript-notice">这是官方回放经语音识别生成的机器逐字稿，待人工校验。</div> : null}
            {transcript?.limited ? <div className="transcript-notice">当前来源仅展示摘要所引用的原文片段。</div> : null}
            <div className="transcript-body">
              {transcript?.loading ? <div className="call-empty"><LoaderCircle className="spin" size={22} /><span>正在加载逐字稿</span></div> : null}
              {transcript?.error ? <div className="call-feedback error">{transcript.error}</div> : null}
              {transcript?.turns.map((turn) => (
                <article
                  key={turn.id}
                  className={highlightedTurns.includes(turn.id) ? "highlighted" : ""}
                  id={`transcript-${turn.id}`}
                >
                  <header><strong>{turn.speaker}</strong><span>{turn.title ?? turn.role}</span></header>
                  <p>{turn.content}</p>
                  <small>{turn.section === "qa" ? "Q&A" : call.source.materialType === "prepared-remarks" ? "Prepared remarks" : "Transcript"} · {turn.id}</small>
                </article>
              ))}
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
