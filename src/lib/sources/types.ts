export type SourceProvider = "sec" | "hkex-ir" | "company-ir" | "cninfo";

export type EarningsCallDisclosureStatus =
  | "official-media-only"
  | "not-published"
  | "official-replay-confirmed-access-denied"
  | "official-replay-confirmed-upstream-timeout"
  | "official-replay-confirmed-network-unreachable";

export type ParserProfile =
  | "netease-q1-2026"
  | "baidu-q1-2026"
  | "aeromexico-20f-2025"
  | "sec-6k-standard"
  | "sec-companyfacts-us-tech"
  | "pdf-text-standard";

export type MonetaryUnit = "RMB bn" | "USD bn" | "HKD bn";
export type MetricUnit = MonetaryUnit | "%";

export type CompanySourceConfig = {
  id: string;
  name: string;
  ticker: string;
  displayTicker: string;
  market: "HK" | "US" | "CN";
  industry: string;
  /** Month in which the company's fiscal year ends (1-12). */
  fiscalYearEndMonth?: number;
  irUrl?: string;
  secCik?: string;
  hkexCode?: string;
  cninfoOrgId?: string;
  logoUrl?: string;
  /** Company-specific IR pages that expose the current earnings materials. */
  officialEarningsCallSeeds?: string[];
  /** Verified official replay URLs for the default earnings-call period. */
  officialEarningsCallReplayUrls?: string[];
  /** Last verified media metadata for replay players that may be intermittently unavailable. */
  officialEarningsCallReplayMedia?: Array<{
    replayUrl: string;
    mediaUrl: string;
    title?: string;
    heldAt?: string;
  }>;
  /** Historical disclosure result when the company publishes a call but no transcript is currently importable. */
  earningsCallDisclosure?: {
    status: EarningsCallDisclosureStatus;
    historySince?: string;
    evidenceUrls?: string[];
    note?: string;
  };
  sourceProvider: SourceProvider;
  parserProfile?: ParserProfile;
  filingForms?: string[];
  filingKeywords?: string[];
  excludeFilingKeywords?: string[];
  knownReports?: Record<
    string,
    {
      fiscalYear: number;
      fiscalQuarter: string;
      periodLabel: string;
      releaseDate: string;
      sourceUrl: string;
      alternateSourceUrls?: string[];
      title: string;
    }
  >;
  knownEarningsCalls?: Record<
    string,
    {
      periodLabel: string;
      heldAt?: string;
      title: string;
      sourceUrl: string;
      materialType?: "transcript" | "prepared-remarks" | "audio-asr";
    }
  >;
  /** Period to use when the earnings-call refresh script is run without arguments. */
  earningsCallPeriod?: string;
};

export type DiscoveredEarningsSource = {
  releaseDate: string;
  title: string;
  documentUrl: string;
};

export type ParsedFinancialMetric = {
  name: string;
  normalized: string;
  value: number;
  unit: MetricUnit;
  yoy?: number | null;
  qoq?: number | null;
  sourceAnchor: string;
  confidence: number;
  isManual?: boolean;
};

export type ParsedBusinessSegment = {
  name: string;
  revenue?: number | null;
  revenueUnit?: MonetaryUnit;
  share?: number | null;
  yoy?: number | null;
  qoq?: number | null;
  grossMargin?: number | null;
  driver?: string | null;
  confidence: number;
  history?: Array<{
    periodLabel: string;
    revenue: number;
  }>;
};

export type ParsedMarketReaction = {
  baselineDate?: string;
  reactionDate?: string;
  baselineClose?: number;
  reactionOpen?: number;
  reactionClose?: number;
  openChangePct?: number;
  closeChangePct?: number;
  currency?: string;
  provider?: string;
  methodology?: string;
  eventSession?: "pre-market" | "intraday" | "post-market" | "date-only";
  baselineVolume?: number;
  reactionVolume?: number;
  volumeChangePct?: number;
  turnoverRate?: number;
  benchmarkLabel?: string;
  benchmarkChangePct?: number;
  excessReturnPct?: number;
  status?: "verified" | "estimated" | "unavailable";
  sourceUrl?: string;
};

export type ParsedQuickNote = {
  headline: string;
  highlights: string[];
  weaknesses: string[];
  segmentComments: Record<string, string>;
  marginComments?: string;
  aiSummary?: string;
  watchItems: string[];
  marketReaction?: string;
  sourceMap?: Record<string, string>;
};

export type ParsedComparativeReport = {
  fiscalYear: number;
  fiscalQuarter: string;
  periodLabel: string;
  reportDate?: string;
  releaseDate?: string;
  metrics: ParsedFinancialMetric[];
};

export type ParsedEarningsReport = {
  companyId: string;
  fiscalYear: number;
  fiscalQuarter: string;
  periodLabel: string;
  reportDate?: string;
  releaseDate?: string;
  sourceTitle: string;
  sourceUrl: string;
  contentHash: string;
  rawText: string;
  metrics: ParsedFinancialMetric[];
  segments: ParsedBusinessSegment[];
  quickNote: ParsedQuickNote;
  marketReaction?: ParsedMarketReaction;
  comparativeReports?: ParsedComparativeReport[];
};

export type SecDiscoveredFiling = {
  accessionNumber: string;
  filingDate: string;
  reportDate?: string;
  form: string;
  primaryDocument: string;
  primaryDocDescription?: string;
  filingUrl: string;
  documentUrl: string;
};
