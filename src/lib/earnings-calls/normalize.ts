import { createHash } from "node:crypto";
import type { TranscriptRole, TranscriptSection, TranscriptTurn } from "./types";

type AlphaVantageTurn = {
  speaker?: string;
  title?: string;
  content?: string;
};

function cleanText(value: string) {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim();
}

export function roleFromTitle(speaker: string, title = ""): TranscriptRole {
  const value = `${speaker} ${title}`.toLowerCase();
  if (value.includes("operator")) return "operator";
  if (/analyst|research|securities|capital markets|investment bank/.test(value)) return "analyst";
  if (/chief|ceo|cfo|president|officer|director|investor relations|vice president|vp\b/.test(value)) {
    return "management";
  }
  return "unknown";
}

type EarningsCallApiSpeaker = {
  speaker?: string;
  text?: string;
};

type EarningsCallApiSpeakerInfo = {
  name?: string;
  title?: string;
};

export function normalizeEarningsCallApiTranscript(
  speakers: EarningsCallApiSpeaker[],
  speakerMap: Record<string, EarningsCallApiSpeakerInfo> = {},
): TranscriptTurn[] {
  let section: TranscriptSection = "prepared-remarks";
  return speakers
    .map((item, index): TranscriptTurn | null => {
      const content = cleanText(item.text ?? "");
      if (!content) return null;
      const speakerId = item.speaker ?? `speaker-${index + 1}`;
      const info = speakerMap[speakerId];
      const speaker = cleanText(info?.name ?? speakerId);
      const title = cleanText(info?.title ?? "");
      const role = roleFromTitle(speaker, title);
      if (role === "analyst" || /question-and-answer|questions and answers|q\s*&\s*a/i.test(content)) {
        section = "qa";
      }
      return {
        id: `turn-${index + 1}`,
        speaker,
        title: title || undefined,
        role,
        section,
        content,
      };
    })
    .filter((turn): turn is TranscriptTurn => Boolean(turn));
}

function withIds(turns: Omit<TranscriptTurn, "id">[]): TranscriptTurn[] {
  return turns.map((turn, index) => ({ ...turn, id: `turn-${index + 1}` }));
}

const qaTransition =
  /(?:(?:we (?:will|'ll)|you may) now|now (?:begin|open|move)|as a reminder)[^.]{0,120}(?:question|q\s*&\s*a)|(?:first|next|last) question|to ask a question|open (?:the )?lines? for questions/i;

/**
 * Rebuild section and role metadata from the conversation sequence. Official
 * HTML/PDF transcripts often omit analyst titles even when speaker turns are
 * otherwise clean, so relying on titles alone drops the entire Q&A section.
 */
export function standardizeTranscriptTurns(turns: TranscriptTurn[]): TranscriptTurn[] {
  let section: TranscriptSection = "prepared-remarks";
  let previousRole: TranscriptRole | undefined;

  return turns.map((turn) => {
    const transitionIndex = turn.content.search(qaTransition);
    const startsQa =
      turn.role === "analyst" ||
      (transitionIndex >= 0 &&
        (turn.role === "operator" || transitionIndex < Math.min(500, turn.content.length * 0.35)));
    if (startsQa) section = "qa";

    let role = turn.role;
    if (section === "qa" && role === "unknown") {
      if (/\([^)]{2,80}\)\s*$/.test(turn.speaker) || previousRole === "operator") {
        role = "analyst";
      } else if (previousRole === "analyst") {
        role = "management";
      }
    }

    const standardized = { ...turn, role, section };
    previousRole = role;
    if (transitionIndex >= 0) section = "qa";
    return standardized;
  });
}

export function normalizeAlphaVantageTranscript(items: AlphaVantageTurn[]): TranscriptTurn[] {
  let section: TranscriptSection = "prepared-remarks";
  const turns: Omit<TranscriptTurn, "id">[] = [];

  for (const item of items) {
    const content = cleanText(item.content ?? "");
    if (!content) continue;
    const speaker = cleanText(item.speaker ?? "Unknown speaker") || "Unknown speaker";
    const title = cleanText(item.title ?? "");
    const role = roleFromTitle(speaker, title);
    if (role === "analyst" || /question-and-answer|questions and answers|q\s*&\s*a/i.test(content)) {
      section = "qa";
    }
    turns.push({
      speaker,
      title: title || undefined,
      role,
      section,
      content,
    });
  }

  return standardizeTranscriptTurns(withIds(turns));
}

const speakerLine = /^([^:\n]{2,80})(?:\s+--\s+([^:\n]{2,100}))?:\s*(.*)$/;
const speakerHeading = /^([^\n-]{2,100})\s+-\s+(.{2,180})$/;

function looksLikeSpeakerHeading(line: string) {
  return (
    line === "Operator" ||
    (speakerHeading.test(line) &&
      /(?:company|inc\.?|corp\.?|chief|ceo|cfo|officer|director|analyst|investor relations|\bir\b|president|chairman|executive|vice president|vp\b)/i.test(line))
  );
}

function looksLikeProsePrefix(value: string) {
  return /\b(?:is|are|was|were|has|have|had|will|would|can|could|should|may|might|do|does|did|of|for|to|and|or|but|with|from|that|this|these|those)\b/i.test(
    value,
  );
}

export function normalizePlainTranscript(rawText: string): TranscriptTurn[] {
  const lines = rawText
    .replace(/\r/g, "")
    .split(/\n+/)
    .map(cleanText)
    .filter(Boolean);
  const turns: Omit<TranscriptTurn, "id">[] = [];
  let section: TranscriptSection = "prepared-remarks";
  let current: Omit<TranscriptTurn, "id"> | null = null;

  const flush = () => {
    if (current?.content) turns.push(current);
    current = null;
  };

  for (const line of lines) {
    if (/^(questions? and answers?|question-and-answer session|q&a)$/i.test(line)) {
      flush();
      section = "qa";
      continue;
    }

    const match = line.match(speakerLine);
    if (
      match &&
      match[1].split(/\s+/).length <= 12 &&
      (Boolean(match[2]) || !looksLikeProsePrefix(match[1]))
    ) {
      flush();
      const speaker = cleanText(match[1]);
      const title = cleanText(match[2] ?? "");
      const role = roleFromTitle(speaker, title);
      if (role === "analyst") section = "qa";
      current = {
        speaker,
        title: title || undefined,
        role,
        section,
        content: cleanText(match[3] ?? ""),
      };
      continue;
    }

    if (looksLikeSpeakerHeading(line)) {
      flush();
      const heading = line.match(speakerHeading);
      const speaker = heading ? cleanText(heading[1]) : line;
      const title = heading ? cleanText(heading[2]) : "";
      const role = roleFromTitle(speaker, title);
      if (role === "analyst") section = "qa";
      current = { speaker, title: title || undefined, role, section, content: "" };
      continue;
    }

    if (!current) {
      current = {
        speaker: "Transcript",
        role: "unknown",
        section,
        content: line,
      };
    } else {
      current.content = `${current.content} ${line}`.trim();
    }
  }

  flush();
  return standardizeTranscriptTurns(withIds(turns));
}

export function transcriptToRawText(turns: TranscriptTurn[]) {
  return turns
    .map((turn) => `${turn.speaker}${turn.title ? ` -- ${turn.title}` : ""}: ${turn.content}`)
    .join("\n\n");
}

export function contentHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function parsePeriodLabel(periodLabel: string) {
  const normalized = periodLabel.trim().toUpperCase();
  const match = normalized.match(/^(20\d{2})\s*(Q[1-4]|FY)$/);
  if (!match) throw new Error(`Unsupported earnings period: ${periodLabel}`);
  return {
    fiscalYear: Number(match[1]),
    fiscalQuarter: match[2],
    periodLabel: `${match[1]} ${match[2]}`,
  };
}

export function alphaVantageSymbol(ticker: string, displayTicker: string) {
  const candidates = `${ticker} / ${displayTicker}`
    .split(/[\/\s]+/)
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  return candidates.find((item) => /^[A-Z]{1,6}$/.test(item)) ?? null;
}
