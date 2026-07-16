export type TranscriptRole = "management" | "analyst" | "operator" | "unknown";

export type TranscriptSection = "prepared-remarks" | "qa";

export type TranscriptTurn = {
  id: string;
  speaker: string;
  title?: string;
  role: TranscriptRole;
  section: TranscriptSection;
  content: string;
};

export type CitedInsight = {
  text: string;
  turnIds: string[];
};

export type CitedQa = {
  analyst: string;
  question: string;
  answer: string;
  turnIds: string[];
};

export type EarningsCallKpi = {
  label: string;
  value: string;
  context: string;
  turnIds: string[];
};

export type EarningsCallTopic = {
  topic: string;
  takeaway: string;
  sentiment: "positive" | "neutral" | "cautious";
  turnIds: string[];
};

export type EarningsCallNoteData = {
  headline: string;
  managementHighlights: CitedInsight[];
  guidance: CitedInsight[];
  qaHighlights: CitedQa[];
  watchItems: CitedInsight[];
  financialKpis?: EarningsCallKpi[];
  strategicTopics?: EarningsCallTopic[];
  risks?: CitedInsight[];
  capitalAllocation?: CitedInsight[];
  sourceMap?: Record<string, string[]>;
  model?: string;
  promptVersion?: string;
};

export type EarningsCallMaterialType = "transcript" | "prepared-remarks" | "audio-asr";

export type EarningsCallVerification =
  | "official-verbatim"
  | "official-non-verbatim"
  | "machine-generated-pending-review"
  | "third-party"
  | "user-provided";

export type EarningsCallSource = {
  provider:
    | "official-ir"
    | "earningscall-api"
    | "api-ninjas"
    | "alpha-vantage"
    | "reportify"
    | "manual";
  label: string;
  url?: string;
  quality: "official" | "third-party" | "manual";
  usageRights: "full-text" | "internal-summary-only" | "user-provided";
  /** Which of the three official collection layers produced this material. */
  materialType?: EarningsCallMaterialType;
  /** True only when the source itself publishes a verbatim transcript. */
  verbatim?: boolean;
  verification?: EarningsCallVerification;
  /** IR page from which the artifact was discovered, when different from url. */
  discoveredFrom?: string;
  /** Original webcast/audio URL for ASR-derived material. */
  mediaUrl?: string;
};

export type EarningsCallRecord = {
  id: string;
  companyId: string;
  fiscalYear: number;
  fiscalQuarter: string;
  periodLabel: string;
  title: string;
  heldAt?: string;
  language: string;
  status: "needs-review" | "published" | "failed";
  source: EarningsCallSource;
  contentHash: string;
  rawText: string;
  transcript: TranscriptTurn[];
  note: EarningsCallNoteData;
  createdAt: string;
  updatedAt: string;
};

export type EarningsCallView = Omit<EarningsCallRecord, "rawText" | "transcript" | "contentHash"> & {
  transcriptTurnCount: number;
};

export type EarningsCallSnapshot = {
  generatedAt: string;
  calls: EarningsCallRecord[];
};

export type ImportedCallMaterial = {
  companyId: string;
  periodLabel: string;
  title?: string;
  heldAt?: string;
  sourceUrl?: string;
  rawText: string;
  transcript?: TranscriptTurn[];
  source: EarningsCallSource;
};

export type EarningsCallProviderResult = ImportedCallMaterial;
