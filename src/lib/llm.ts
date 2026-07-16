import type { Company } from "@/lib/mock-data";
import { generateStructuredJson } from "@/lib/openai-responses";

export type GeneratedQuickNote = {
  headline: string;
  summary: string;
  financials: string[];
  segments: string[];
  aiDynamics: string[];
  watchItems: string[];
  copyText: string;
};

function buildModelInput(company: Company) {
  return {
    company: {
      id: company.id,
      name: company.name,
      ticker: company.ticker,
      industry: company.industry,
      fiscalPeriod: company.fiscalPeriod,
      reportDate: company.reportDate,
      sourceUrl: company.sourceUrl,
      sourceLabel: company.sourceLabel,
      dataQuality: company.dataQuality,
    },
    currentSummary: {
      quickNote: company.quickNote,
      highlights: company.highlights,
      risks: company.risks,
      marketReaction: company.shareReaction,
    },
    metrics: company.metrics.map((metric) => ({
      label: metric.label,
      displayValue: metric.displayValue,
      yoy: metric.yoy,
      qoq: metric.qoq,
      source: metric.source,
    })),
    segments: company.segments.map((segment) => ({
      name: segment.name,
      displayRevenue: segment.displayRevenue,
      share: segment.share,
      yoy: segment.yoy,
      qoq: segment.qoq,
      driver: segment.driver,
    })),
    aiDevelopments: company.aiDevelopments.map((item) => ({
      title: item.title,
      category: item.category,
      date: item.date,
      status: item.status,
      summary: item.summary,
      source: item.source,
    })),
  };
}

const quickNoteSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "summary", "financials", "segments", "aiDynamics", "watchItems", "copyText"],
  properties: {
    headline: { type: "string" },
    summary: { type: "string" },
    financials: { type: "array", items: { type: "string" } },
    segments: { type: "array", items: { type: "string" } },
    aiDynamics: { type: "array", items: { type: "string" } },
    watchItems: { type: "array", items: { type: "string" } },
    copyText: { type: "string" },
  },
};

export async function generateQuickNoteWithLlm(company: Company): Promise<GeneratedQuickNote> {
  const note = await generateStructuredJson<GeneratedQuickNote>({
    system:
      "你是严谨的中文买方财报分析助手。你只能基于用户提供的结构化财报数据写作，不得新增、猜测或改写任何财务数字。未披露的信息必须写‘未披露’或‘仍需观察’。输出必须是合法 JSON。",
    user: {
      task:
        "按照 Quick Notes 模板生成中文财报摘要。财务数字必须来自 metrics/segments；突出强项、弱项、业务分部和 AI 动态；不要写投资建议或目标价。",
      data: buildModelInput(company),
      outputSchema: quickNoteSchema,
    },
    schemaName: "earnings_quick_note",
    schema: quickNoteSchema,
  });

  if (!note.copyText || !note.headline) throw new Error("LLM response did not match the Quick Note schema");
  return note;
}
