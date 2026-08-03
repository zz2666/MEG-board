import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getCompanyConfig } from "@/lib/sources/company-config";
import { readEarningsCallSnapshot, shouldReplaceEarningsCall, upsertEarningsCallSnapshot } from "./snapshot";
import type {
  EarningsCallNoteData,
  EarningsCallRecord,
  EarningsCallSource,
  EarningsCallView,
  TranscriptTurn,
} from "./types";

function shouldUseDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  return Boolean(databaseUrl && !databaseUrl.includes("localhost:5432"));
}

export function recordToView(record: EarningsCallRecord): EarningsCallView {
  return {
    id: record.id,
    companyId: record.companyId,
    fiscalYear: record.fiscalYear,
    fiscalQuarter: record.fiscalQuarter,
    periodLabel: record.periodLabel,
    title: record.title,
    heldAt: record.heldAt,
    language: record.language,
    status: record.status,
    source: record.source,
    note: record.note,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    transcriptTurnCount: record.transcript.length,
  };
}

function callStatus(value: string): EarningsCallRecord["status"] {
  if (value === "PUBLISHED") return "published";
  if (value === "FAILED") return "failed";
  return "needs-review";
}

type SourceMetadata = {
  quality?: EarningsCallSource["quality"];
  materialType?: EarningsCallSource["materialType"];
  verbatim?: boolean;
  verification?: EarningsCallSource["verification"];
  discoveredFrom?: string;
  mediaUrl?: string;
};

function sourceMetadata(source: EarningsCallSource): Prisma.InputJsonObject {
  return {
    quality: source.quality,
    ...(source.materialType ? { materialType: source.materialType } : {}),
    ...(typeof source.verbatim === "boolean" ? { verbatim: source.verbatim } : {}),
    ...(source.verification ? { verification: source.verification } : {}),
    ...(source.discoveredFrom ? { discoveredFrom: source.discoveredFrom } : {}),
    ...(source.mediaUrl ? { mediaUrl: source.mediaUrl } : {}),
  };
}

async function dbCompanyId(companyId: string) {
  const config = getCompanyConfig(companyId);
  if (!config) return null;
  const company = await prisma.company.findUnique({
    where: { ticker_market: { ticker: config.ticker, market: config.market } },
    select: { id: true },
  });
  return company?.id ?? null;
}

async function readLatestFromDb(companyId: string): Promise<EarningsCallRecord | null> {
  const companyDbId = await dbCompanyId(companyId);
  if (!companyDbId) return null;
  const call = await prisma.earningsCall.findFirst({
    where: { companyId: companyDbId },
    orderBy: [{ heldAt: "desc" }, { updatedAt: "desc" }],
    include: {
      sourceDoc: true,
      notes: { orderBy: { version: "desc" }, take: 1 },
    },
  });
  return call ? mapDbCall(call, companyId) : null;
}

type DbCall = Prisma.EarningsCallGetPayload<{
  include: {
    sourceDoc: true;
    notes: true;
  };
}>;

function mapDbCall(call: DbCall, companyId: string): EarningsCallRecord | null {
  const note = call.notes[0];
  if (!call || !note || !call.sourceDoc?.rawText) return null;
  const metadata = (call.sourceDoc.metadata as SourceMetadata | null) ?? {};
  return {
    id: call.id,
    companyId,
    fiscalYear: call.fiscalYear,
    fiscalQuarter: call.fiscalQuarter,
    periodLabel: call.periodLabel,
    title: call.title,
    heldAt: call.heldAt?.toISOString(),
    language: call.language,
    status: callStatus(call.status),
    source: {
      provider: (call.sourceDoc.provider ?? "manual") as EarningsCallSource["provider"],
      label: call.sourceDoc.title ?? "Earnings call transcript",
      url: call.sourceDoc.url ?? undefined,
      quality: metadata.quality ?? "manual",
      usageRights: (call.sourceDoc.usageRights ?? "user-provided") as EarningsCallSource["usageRights"],
      materialType: metadata.materialType ?? "transcript",
      verbatim: metadata.verbatim ?? metadata.materialType !== "prepared-remarks",
      verification: metadata.verification,
      discoveredFrom: metadata.discoveredFrom,
      mediaUrl: metadata.mediaUrl,
    },
    contentHash: call.sourceDoc.contentHash ?? "",
    rawText: call.sourceDoc.rawText,
    transcript: call.transcript as unknown as TranscriptTurn[],
    note: {
      headline: note.headline,
      managementHighlights: note.managementHighlights as unknown as EarningsCallNoteData["managementHighlights"],
      financialKpis: ((note.sourceMap as Record<string, unknown> | null)?.financialKpis ?? []) as EarningsCallNoteData["financialKpis"],
      strategicTopics: ((note.sourceMap as Record<string, unknown> | null)?.strategicTopics ?? []) as EarningsCallNoteData["strategicTopics"],
      guidance: note.guidance as unknown as EarningsCallNoteData["guidance"],
      risks: ((note.sourceMap as Record<string, unknown> | null)?.risks ?? []) as EarningsCallNoteData["risks"],
      capitalAllocation: ((note.sourceMap as Record<string, unknown> | null)?.capitalAllocation ?? []) as EarningsCallNoteData["capitalAllocation"],
      qaHighlights: note.qaHighlights as unknown as EarningsCallNoteData["qaHighlights"],
      watchItems: note.watchItems as unknown as EarningsCallNoteData["watchItems"],
      sourceMap: ((note.sourceMap as { citations?: Record<string, string[]> } | null)?.citations ??
        (note.sourceMap as Record<string, string[]> | null)) ?? undefined,
      model: note.model ?? undefined,
      promptVersion: note.promptVersion ?? undefined,
    },
    createdAt: call.createdAt.toISOString(),
    updatedAt: call.updatedAt.toISOString(),
  };
}

export async function getLatestEarningsCall(companyId: string, periodLabel?: string) {
  if (shouldUseDatabase()) {
    try {
      const dbCall = await readLatestFromDb(companyId);
      if (dbCall && (!periodLabel || dbCall.periodLabel === periodLabel)) return dbCall;
    } catch (error) {
      console.warn("DB earnings call read failed; falling back to snapshot", error);
    }
  }
  const snapshot = await readEarningsCallSnapshot();
  return (
    snapshot.calls
      .filter((call) => call.companyId === companyId && (!periodLabel || call.periodLabel === periodLabel))
      .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))[0] ?? null
  );
}

export async function getEarningsCallById(callId: string) {
  if (shouldUseDatabase()) {
    const call = await prisma.earningsCall.findUnique({
      where: { id: callId },
      include: {
        company: true,
        sourceDoc: true,
        notes: { orderBy: { version: "desc" }, take: 1 },
      },
    });
    if (call) {
      return mapDbCall(call, getCompanyConfig(call.company.ticker)?.id ?? call.company.ticker);
    }
  }
  return (await readEarningsCallSnapshot()).calls.find((call) => call.id === callId) ?? null;
}

async function saveToDb(record: EarningsCallRecord) {
  const config = getCompanyConfig(record.companyId);
  if (!config) throw new Error(`Company not found: ${record.companyId}`);
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.upsert({
      where: { ticker_market: { ticker: config.ticker, market: config.market } },
      create: {
        name: config.name,
        ticker: config.ticker,
        market: config.market,
        industry: config.industry,
        irUrl: config.irUrl,
        secCik: config.secCik,
        hkexCode: config.hkexCode,
      },
      update: { name: config.name, industry: config.industry, irUrl: config.irUrl },
    });
    const report = await tx.earningsReport.findUnique({
      where: {
        companyId_fiscalYear_fiscalQuarter: {
          companyId: company.id,
          fiscalYear: record.fiscalYear,
          fiscalQuarter: record.fiscalQuarter,
        },
      },
      select: { id: true },
    });
    const sourceDoc = await tx.sourceDocument.upsert({
      where: { contentHash: record.contentHash },
      create: {
        companyId: company.id,
        reportId: report?.id,
        type:
          record.source.materialType === "prepared-remarks"
            ? "EARNINGS_CALL_PREPARED_REMARKS"
            : "EARNINGS_CALL_TRANSCRIPT",
        title: record.source.label,
        url: record.source.url,
        contentHash: record.contentHash,
        rawText: record.rawText,
        provider: record.source.provider,
        usageRights: record.source.usageRights,
        metadata: sourceMetadata(record.source),
      },
      update: {
        companyId: company.id,
        reportId: report?.id,
        title: record.source.label,
        url: record.source.url,
        rawText: record.rawText,
        provider: record.source.provider,
        usageRights: record.source.usageRights,
        metadata: sourceMetadata(record.source),
      },
    });
    const call = await tx.earningsCall.upsert({
      where: {
        companyId_fiscalYear_fiscalQuarter: {
          companyId: company.id,
          fiscalYear: record.fiscalYear,
          fiscalQuarter: record.fiscalQuarter,
        },
      },
      create: {
        companyId: company.id,
        reportId: report?.id,
        sourceDocId: sourceDoc.id,
        fiscalYear: record.fiscalYear,
        fiscalQuarter: record.fiscalQuarter,
        periodLabel: record.periodLabel,
        title: record.title,
        heldAt: record.heldAt ? new Date(record.heldAt) : undefined,
        language: record.language,
        status: record.status === "published" ? "PUBLISHED" : "NEEDS_REVIEW",
        transcript: record.transcript as unknown as Prisma.InputJsonValue,
      },
      update: {
        reportId: report?.id,
        sourceDocId: sourceDoc.id,
        title: record.title,
        heldAt: record.heldAt ? new Date(record.heldAt) : undefined,
        language: record.language,
        status: record.status === "published" ? "PUBLISHED" : "NEEDS_REVIEW",
        transcript: record.transcript as unknown as Prisma.InputJsonValue,
      },
    });
    await tx.earningsCallNote.deleteMany({ where: { earningsCallId: call.id } });
    await tx.earningsCallNote.create({
      data: {
        earningsCallId: call.id,
        headline: record.note.headline,
        managementHighlights: record.note.managementHighlights as unknown as Prisma.InputJsonValue,
        guidance: record.note.guidance as unknown as Prisma.InputJsonValue,
        qaHighlights: record.note.qaHighlights as unknown as Prisma.InputJsonValue,
        watchItems: record.note.watchItems as unknown as Prisma.InputJsonValue,
        sourceMap: {
          citations: record.note.sourceMap ?? {},
          financialKpis: record.note.financialKpis ?? [],
          strategicTopics: record.note.strategicTopics ?? [],
          risks: record.note.risks ?? [],
          capitalAllocation: record.note.capitalAllocation ?? [],
        } as unknown as Prisma.InputJsonValue,
        model: record.note.model,
        promptVersion: record.note.promptVersion,
        publishedAt: record.status === "published" ? new Date() : undefined,
      },
    });
    return call.id;
  });
}

export async function saveEarningsCall(record: EarningsCallRecord) {
  const existing = await getLatestEarningsCall(record.companyId, record.periodLabel);
  if (existing && !shouldReplaceEarningsCall(existing, record)) return existing;
  if (shouldUseDatabase()) {
    const id = await saveToDb(record);
    return { ...record, id };
  }
  return upsertEarningsCallSnapshot(record);
}
