import { randomUUID } from "node:crypto";
import { getCompanyConfig } from "@/lib/sources/company-config";
import {
  contentHash,
  hasBrokenTranscriptStructure,
  normalizePlainTranscript,
  parsePeriodLabel,
  standardizeTranscriptTurns,
} from "./normalize";
import { discoverAndFetchEarningsCall } from "./providers";
import { saveEarningsCall } from "./store";
import { summarizeEarningsCall } from "./summary";
import type { EarningsCallRecord, ImportedCallMaterial } from "./types";

const MAX_TRANSCRIPT_CHARACTERS = 500_000;

export async function importEarningsCallMaterial(material: ImportedCallMaterial) {
  const config = getCompanyConfig(material.companyId);
  if (!config) throw new Error(`Company not found: ${material.companyId}`);
  const rawText = material.rawText.trim();
  if (rawText.length < 200) throw new Error("Transcript text must contain at least 200 characters");
  if (rawText.length > MAX_TRANSCRIPT_CHARACTERS) throw new Error("Transcript text exceeds 500,000 characters");
  const period = parsePeriodLabel(material.periodLabel);
  const transcript = standardizeTranscriptTurns(
    material.transcript?.length ? material.transcript : normalizePlainTranscript(rawText),
  );
  if (!transcript.length) throw new Error("No transcript turns could be parsed");
  const { note, usedLlm } = await summarizeEarningsCall({
    companyName: config.name,
    periodLabel: period.periodLabel,
    turns: transcript,
    materialType: material.source.materialType,
  });
  const missingExpectedQa = transcript.some((turn) => turn.section === "qa" && turn.role === "analyst") && !note.qaHighlights.length;
  const brokenTranscriptStructure = hasBrokenTranscriptStructure(rawText, transcript, material.source.materialType);
  const now = new Date().toISOString();
  const record: EarningsCallRecord = {
    id: `${config.id}-${period.fiscalYear}-${period.fiscalQuarter.toLowerCase()}-${randomUUID().slice(0, 8)}`,
    companyId: config.id,
    fiscalYear: period.fiscalYear,
    fiscalQuarter: period.fiscalQuarter,
    periodLabel: period.periodLabel,
    title: material.title?.trim() || `${config.name} ${period.periodLabel} Earnings Call`,
    heldAt: material.heldAt,
    language: /[\u3400-\u9fff]/.test(rawText.slice(0, 5_000)) ? "zh" : "en",
    status:
      usedLlm &&
      material.source.verification !== "machine-generated-pending-review" &&
      !missingExpectedQa &&
      !brokenTranscriptStructure
        ? "published"
        : "needs-review",
    source: material.source,
    contentHash: contentHash(rawText),
    rawText,
    transcript,
    note,
    createdAt: now,
    updatedAt: now,
  };
  return saveEarningsCall(record);
}

export async function refreshEarningsCall(companyId: string, periodLabel: string) {
  const config = getCompanyConfig(companyId);
  if (!config) throw new Error(`Company not found: ${companyId}`);
  return importEarningsCallMaterial(await discoverAndFetchEarningsCall(config, periodLabel));
}
