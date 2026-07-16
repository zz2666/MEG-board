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

export async function upsertEarningsCallSnapshot(record: EarningsCallRecord) {
  const snapshot = await readEarningsCallSnapshot();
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
}
