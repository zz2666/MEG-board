import { generateStructuredJson, hasOpenAiConfig, openAiModel } from "@/lib/openai-responses";
import type {
  CitedInsight,
  CitedQa,
  EarningsCallKpi,
  EarningsCallNoteData,
  EarningsCallTopic,
  TranscriptTurn,
} from "./types";

type PartialNote = Omit<EarningsCallNoteData, "model" | "promptVersion" | "sourceMap">;

const citedInsightSchema = {
  type: "object",
  additionalProperties: false,
  required: ["text", "turnIds"],
  properties: {
    text: { type: "string" },
    turnIds: { type: "array", items: { type: "string" } },
  },
};

const callNoteSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "headline",
    "managementHighlights",
    "financialKpis",
    "strategicTopics",
    "guidance",
    "risks",
    "capitalAllocation",
    "qaHighlights",
    "watchItems",
  ],
  properties: {
    headline: { type: "string" },
    managementHighlights: { type: "array", items: citedInsightSchema },
    financialKpis: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label", "value", "context", "turnIds"],
        properties: {
          label: { type: "string" },
          value: { type: "string" },
          context: { type: "string" },
          turnIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    strategicTopics: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["topic", "takeaway", "sentiment", "turnIds"],
        properties: {
          topic: { type: "string" },
          takeaway: { type: "string" },
          sentiment: { type: "string", enum: ["positive", "neutral", "cautious"] },
          turnIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    guidance: { type: "array", items: citedInsightSchema },
    risks: { type: "array", items: citedInsightSchema },
    capitalAllocation: { type: "array", items: citedInsightSchema },
    qaHighlights: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["analyst", "question", "answer", "turnIds"],
        properties: {
          analyst: { type: "string" },
          question: { type: "string" },
          answer: { type: "string" },
          turnIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    watchItems: { type: "array", items: citedInsightSchema },
  },
};

const headlineSchema = {
  type: "object",
  additionalProperties: false,
  required: ["headline"],
  properties: { headline: { type: "string" } },
};

function cleanHeadline(value: string) {
  return cleanGeneratedText(value);
}

export function cleanGeneratedText(value: string) {
  return value
    .replace(
      /\s*[（(\[]\s*turn-\d+(?:-part-\d+)?(?:\s*[,，、]\s*turn-\d+(?:-part-\d+)?)*\s*[）)\]]/gi,
      "",
    )
    .replace(/\s*\bturn-\d+(?:-part-\d+)?\b/gi, "")
    .replace(/[（(\[]\s*[）)\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function generateEarningsCallHeadline(params: {
  companyName: string;
  periodLabel: string;
  note: EarningsCallNoteData;
}) {
  const result = await generateStructuredJson<{ headline: string }>({
    system:
      "你是严谨的中文买方电话会编辑。仅基于输入的已核验结构化要点，写一句简体中文核心结论；不得补充事实、投资建议或目标价。",
    user: {
      task:
        "用60至140个中文字符概括本期最重要的业绩、指引和战略变化。优先财务与经营结论；重大管理层变动只能作为补充。保留币种、数字、同比/环比和时间范围，不要输出 turn id 或引用标记。",
      company: params.companyName,
      period: params.periodLabel,
      financialKpis: params.note.financialKpis ?? [],
      managementHighlights: params.note.managementHighlights,
      guidance: params.note.guidance,
      strategicTopics: params.note.strategicTopics ?? [],
      risks: params.note.risks ?? [],
    },
    schemaName: "earnings_call_headline",
    schema: headlineSchema,
    timeoutMs: 180_000,
    reasoningEffort: "low",
  });
  const headline = cleanHeadline(result.headline);
  if (!headline) throw new Error("LLM earnings call response did not contain a headline");
  return headline;
}

function excerpt(value: string, max = 260) {
  const text = value.trim();
  return text.length <= max ? text : `${text.slice(0, max).trim()}...`;
}

function createExtractiveDraft(turns: TranscriptTurn[]): EarningsCallNoteData {
  const management = turns
    .filter((turn) => turn.role === "management" && turn.section === "prepared-remarks")
    .slice(0, 3)
    .map((turn) => ({ text: excerpt(turn.content), turnIds: [turn.id] }));
  const guidance = turns
    .filter(
      (turn) =>
        turn.role === "management" &&
        /guidance|outlook|expect|anticipate|forecast|next quarter|full year/i.test(turn.content),
    )
    .slice(0, 3)
    .map((turn) => ({ text: excerpt(turn.content), turnIds: [turn.id] }));
  const qaHighlights: CitedQa[] = [];

  for (let index = 0; index < turns.length && qaHighlights.length < 3; index += 1) {
    const question = turns[index];
    if (question.role !== "analyst" || question.section !== "qa") continue;
    const answers: TranscriptTurn[] = [];
    for (let next = index + 1; next < turns.length; next += 1) {
      if (turns[next].role === "analyst") break;
      if (turns[next].role === "management") answers.push(turns[next]);
    }
    if (!answers.length) continue;
    qaHighlights.push({
      analyst: question.speaker,
      question: excerpt(question.content, 220),
      answer: excerpt(answers.map((item) => item.content).join(" "), 320),
      turnIds: [question.id, ...answers.map((item) => item.id)],
    });
  }

  return {
    headline: "逐字稿已获取，中文电话会摘要等待模型生成",
    managementHighlights: management,
    guidance,
    qaHighlights,
    watchItems: [],
    financialKpis: [],
    strategicTopics: [],
    risks: [],
    capitalAllocation: [],
    sourceMap: Object.fromEntries(
      [...management, ...guidance].map((item, index) => [`extractive-${index + 1}`, item.turnIds]),
    ),
    promptVersion: "earnings-call-v1-extractive",
  };
}

function splitLongTurn(turn: TranscriptTurn, maxCharacters: number): TranscriptTurn[] {
  if (turn.content.length <= maxCharacters) return [turn];
  const parts: TranscriptTurn[] = [];
  let remaining = turn.content;
  let index = 1;
  while (remaining.length) {
    let end = Math.min(maxCharacters, remaining.length);
    if (end < remaining.length) {
      const boundary = Math.max(remaining.lastIndexOf(". ", end), remaining.lastIndexOf("; ", end));
      if (boundary > maxCharacters * 0.55) end = boundary + 1;
    }
    parts.push({ ...turn, id: `${turn.id}-part-${index}`, content: remaining.slice(0, end).trim() });
    remaining = remaining.slice(end).trim();
    index += 1;
  }
  return parts;
}

function chunkTurns(turns: TranscriptTurn[], maxCharacters = 16_000) {
  const chunks: TranscriptTurn[][] = [];
  let current: TranscriptTurn[] = [];
  let size = 0;
  for (const turn of turns.flatMap((item) => splitLongTurn(item, maxCharacters))) {
    if (current.length && size + turn.content.length > maxCharacters) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(turn);
    size += turn.content.length;
  }
  if (current.length) chunks.push(current);
  return chunks.slice(0, 12);
}

function validTurnIds(turnIds: string[], allowed: Set<string>) {
  return [...new Set(turnIds)].filter((id) => allowed.has(id));
}

function citationIds(turnIds: string[]) {
  return [...new Set(turnIds.map((id) => id.replace(/-part-\d+$/, "")))];
}

function validatePartial(note: PartialNote, allowed: Set<string>): PartialNote {
  const insights = (items: CitedInsight[]) =>
    items
      .map((item) => ({
        ...item,
        text: cleanGeneratedText(item.text),
        turnIds: validTurnIds(item.turnIds, allowed),
      }))
      .filter((item) => item.text.trim() && item.turnIds.length);
  return {
    headline: cleanHeadline(note.headline),
    managementHighlights: insights(note.managementHighlights),
    financialKpis: (note.financialKpis ?? [])
      .map((item: EarningsCallKpi) => ({
        ...item,
        label: cleanGeneratedText(item.label),
        value: cleanGeneratedText(item.value),
        context: cleanGeneratedText(item.context),
        turnIds: validTurnIds(item.turnIds, allowed),
      }))
      .filter((item: EarningsCallKpi) => item.label.trim() && item.value.trim() && item.context.trim() && item.turnIds.length),
    strategicTopics: (note.strategicTopics ?? [])
      .map((item: EarningsCallTopic) => ({
        ...item,
        topic: cleanGeneratedText(item.topic),
        takeaway: cleanGeneratedText(item.takeaway),
        turnIds: validTurnIds(item.turnIds, allowed),
      }))
      .filter((item: EarningsCallTopic) => item.topic.trim() && item.takeaway.trim() && item.turnIds.length),
    guidance: insights(note.guidance),
    risks: insights(note.risks ?? []),
    capitalAllocation: insights(note.capitalAllocation ?? []),
    qaHighlights: note.qaHighlights
      .map((item) => ({
        ...item,
        analyst: cleanGeneratedText(item.analyst),
        question: cleanGeneratedText(item.question),
        answer: cleanGeneratedText(item.answer),
        turnIds: validTurnIds(item.turnIds, allowed),
      }))
      .filter((item) => item.question.trim() && item.answer.trim() && item.turnIds.length >= 2),
    watchItems: insights(note.watchItems),
  };
}

function uniqueBy<T>(items: T[], key: (item: T) => string, limit: number) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item).trim().toLowerCase();
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  }).slice(0, limit);
}

export async function summarizeEarningsCall(params: {
  companyName: string;
  periodLabel: string;
  turns: TranscriptTurn[];
  materialType?: "transcript" | "prepared-remarks" | "audio-asr";
}): Promise<{ note: EarningsCallNoteData; usedLlm: boolean }> {
  if (!hasOpenAiConfig()) {
    const note = createExtractiveDraft(params.turns);
    if (params.materialType === "prepared-remarks") {
      note.headline = "官方电话会材料已获取（非逐字稿），中文摘要等待模型生成";
    } else if (params.materialType === "audio-asr") {
      note.headline = "ASR 机器逐字稿已生成，等待人工校验与摘要生成";
    }
    return { note, usedLlm: false };
  }

  const partials: PartialNote[] = [];
  for (const chunk of chunkTurns(params.turns)) {
    const result = await generateStructuredJson<PartialNote>({
      system:
        "你是严谨的中文买方电话会分析助手。只能总结输入逐字稿，不得补充外部事实、投资建议或目标价。采用全球上市公司 earnings call 的标准结构，所有分析字段必须用简体中文；公司名、产品名和通用财务缩写可保留英文。每条结论必须引用输入中真实存在的 turn id。输出中文 JSON。",
      user: {
        task:
          "按固定结构提取：一句话核心结论、管理层核心表态、关键财务/运营 KPI、战略主题及语气、明确业绩指引、风险与逆风、资本配置、最有信息量的分析师问答、后续观察项。保留币种、数值、同比/环比和时间范围原意；没有明确披露的栏目返回空数组，不得把安全港声明当作指引或风险。",
        company: params.companyName,
        period: params.periodLabel,
        transcriptTurns: chunk,
      },
      schemaName: "earnings_call_note_chunk",
      schema: callNoteSchema,
      timeoutMs: 300_000,
      reasoningEffort: "medium",
    });
    partials.push(validatePartial(result, new Set(chunk.map((turn) => turn.id))));
  }

  const partialScore = (item: PartialNote) =>
    item.managementHighlights.length * 2 +
    (item.financialKpis?.length ?? 0) * 3 +
    (item.strategicTopics?.length ?? 0) * 2 +
    item.guidance.length * 2 +
    (item.risks?.length ?? 0) +
    (item.capitalAllocation?.length ?? 0) +
    item.qaHighlights.length * 3 +
    item.watchItems.length;
  const headline = [...partials].sort((first, second) => partialScore(second) - partialScore(first))[0]?.headline;
  if (!headline) throw new Error("LLM earnings call response did not contain a headline");
  const managementHighlights = uniqueBy(
    partials.flatMap((item) => item.managementHighlights),
    (item) => item.text,
    5,
  );
  const financialKpis = uniqueBy(
    partials.flatMap((item) => item.financialKpis ?? []),
    (item) => `${item.label}:${item.value}`,
    8,
  );
  const strategicTopics = uniqueBy(
    partials.flatMap((item) => item.strategicTopics ?? []),
    (item) => item.topic,
    6,
  );
  const guidance = uniqueBy(partials.flatMap((item) => item.guidance), (item) => item.text, 4);
  const risks = uniqueBy(partials.flatMap((item) => item.risks ?? []), (item) => item.text, 5);
  const capitalAllocation = uniqueBy(
    partials.flatMap((item) => item.capitalAllocation ?? []),
    (item) => item.text,
    4,
  );
  const qaHighlights = uniqueBy(
    partials.flatMap((item) => item.qaHighlights),
    (item) => item.question,
    5,
  );
  const watchItems = uniqueBy(partials.flatMap((item) => item.watchItems), (item) => item.text, 4);
  const allCitations = [
    ...managementHighlights,
    ...financialKpis,
    ...strategicTopics,
    ...guidance,
    ...risks,
    ...capitalAllocation,
    ...watchItems,
    ...qaHighlights,
  ];
  const normalizeCitations = <T extends { turnIds: string[] }>(items: T[]) =>
    items.map((item) => ({ ...item, turnIds: citationIds(item.turnIds) }));

  return {
    usedLlm: true,
    note: {
      headline: cleanHeadline(headline),
      managementHighlights: normalizeCitations(managementHighlights),
      financialKpis: normalizeCitations(financialKpis),
      strategicTopics: normalizeCitations(strategicTopics),
      guidance: normalizeCitations(guidance),
      risks: normalizeCitations(risks),
      capitalAllocation: normalizeCitations(capitalAllocation),
      qaHighlights: normalizeCitations(qaHighlights),
      watchItems: normalizeCitations(watchItems),
      sourceMap: Object.fromEntries(
        allCitations.map((item, index) => [`insight-${index + 1}`, citationIds(item.turnIds)]),
      ),
      model: openAiModel(),
      promptVersion: "earnings-call-v2-standard",
    },
  };
}
