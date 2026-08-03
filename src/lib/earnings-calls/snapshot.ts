import { promises as fs } from "node:fs";
import path from "node:path";
import type { EarningsCallRecord, EarningsCallSnapshot } from "./types";

export const earningsCallSnapshotPath = path.join(process.cwd(), "data", "earnings-calls-snapshot.json");

export async function readEarningsCallSnapshot(): Promise<EarningsCallSnapshot> {
  try {
    return JSON.parse(await fs.readFile(earningsCallSnapshotPath, "utf8")) as EarningsCallSnapshot;
  } catch {
    return { generatedAt: new Date(0).toISOString(), calls: [] };
  }
}

export async function writeEarningsCallSnapshot(snapshot: EarningsCallSnapshot) {
  await fs.mkdir(path.dirname(earningsCallSnapshotPath), { recursive: true });
  await fs.writeFile(earningsCallSnapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
}

export function earningsCallSourceRank(record: Pick<EarningsCallRecord, "source">) {
  const materialRank = {
    transcript: 300,
    "audio-asr": 200,
    "prepared-remarks": 100,
  }[record.source.materialType ?? "transcript"];
  const qualityRank = { official: 30, manual: 20, "third-party": 10 }[record.source.quality];
  const verificationRank = record.source.verification === "official-verbatim" ? 20 : 0;
  return materialRank + qualityRank + verificationRank;
}

export function shouldReplaceEarningsCall(
  existing: Pick<EarningsCallRecord, "source">,
  incoming: Pick<EarningsCallRecord, "source">,
) {
  return earningsCallSourceRank(incoming) >= earningsCallSourceRank(existing);
}

export async function upsertEarningsCallSnapshot(record: EarningsCallRecord) {
  const snapshot = await readEarningsCallSnapshot();
  const existing = snapshot.calls.find(
    (item) =>
      item.companyId === record.companyId &&
      item.fiscalYear === record.fiscalYear &&
      item.fiscalQuarter === record.fiscalQuarter,
  );
  if (existing && !shouldReplaceEarningsCall(existing, record)) return existing;
  const calls = snapshot.calls.filter(
    (item) =>
      !(
        item.companyId === record.companyId &&
        item.fiscalYear === record.fiscalYear &&
        item.fiscalQuarter === record.fiscalQuarter
      ),
  );
  calls.push(record);
  await writeEarningsCallSnapshot({ generatedAt: new Date().toISOString(), calls });
  return record;
}
