import "dotenv/config";
import { prisma } from "@/lib/db";
import { hasBrokenTranscriptStructure, standardizeTranscriptTurns } from "@/lib/earnings-calls/normalize";
import { readEarningsCallSnapshot } from "@/lib/earnings-calls/snapshot";
import { saveEarningsCall } from "@/lib/earnings-calls/store";
import { generateEarningsCallHeadline, summarizeEarningsCall } from "@/lib/earnings-calls/summary";

type Args = { company?: string; all?: boolean; force?: boolean; headlines?: boolean };

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--company") args.company = argv[index + 1];
    if (argv[index] === "--all") args.all = true;
    if (argv[index] === "--force") args.force = true;
    if (argv[index] === "--headlines") args.headlines = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.all && !args.company) throw new Error("Use --all or --company <id>");
  const snapshot = await readEarningsCallSnapshot();
  const calls = snapshot.calls.filter((call) => !args.company || call.companyId === args.company);
  if (!calls.length) throw new Error(args.company ? `No transcript found for ${args.company}` : "No transcripts found");

  const summary = { published: 0, skipped: 0, failed: 0 };
  for (const call of calls) {
    if (!args.force && call.note.promptVersion === "earnings-call-v2-standard" && call.note.model) {
      summary.skipped += 1;
      console.log(JSON.stringify({ companyId: call.companyId, status: "skipped", reason: "already-standardized" }));
      continue;
    }
    try {
      const transcript = standardizeTranscriptTurns(call.transcript);
      if (args.headlines) {
        const headline = await generateEarningsCallHeadline({
          companyName: call.title.replace(/\s+20\d{2}\s+(?:Q[1-4]|FY).*$/i, ""),
          periodLabel: call.periodLabel,
          note: call.note,
        });
        await saveEarningsCall({
          ...call,
          transcript,
          note: { ...call.note, headline },
          updatedAt: new Date().toISOString(),
        });
        summary.published += 1;
        console.log(JSON.stringify({ companyId: call.companyId, status: "published", headline }));
        continue;
      }
      const { note, usedLlm } = await summarizeEarningsCall({
        companyName: call.title.replace(/\s+20\d{2}\s+(?:Q[1-4]|FY).*$/i, ""),
        periodLabel: call.periodLabel,
        turns: transcript,
        materialType: call.source.materialType,
      });
      if (!usedLlm) throw new Error("OPENAI_API_KEY is not configured");
      const missingExpectedQa = transcript.some((turn) => turn.section === "qa" && turn.role === "analyst") && !note.qaHighlights.length;
      const brokenTranscriptStructure = hasBrokenTranscriptStructure(call.rawText, transcript, call.source.materialType);
      await saveEarningsCall({
        ...call,
        transcript,
        note,
        status:
          call.source.verification === "machine-generated-pending-review" || missingExpectedQa || brokenTranscriptStructure
            ? "needs-review"
            : "published",
        updatedAt: new Date().toISOString(),
      });
      summary.published += 1;
      console.log(
        JSON.stringify({
          companyId: call.companyId,
          periodLabel: call.periodLabel,
          status: missingExpectedQa || brokenTranscriptStructure ? "needs-review" : "published",
          model: note.model,
          promptVersion: note.promptVersion,
          managementHighlights: note.managementHighlights.length,
          financialKpis: note.financialKpis?.length ?? 0,
          strategicTopics: note.strategicTopics?.length ?? 0,
          guidance: note.guidance.length,
          risks: note.risks?.length ?? 0,
          capitalAllocation: note.capitalAllocation?.length ?? 0,
          qaHighlights: note.qaHighlights.length,
        }),
      );
    } catch (error) {
      summary.failed += 1;
      console.error(JSON.stringify({
        companyId: call.companyId,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }
  console.log(JSON.stringify({ summary, total: calls.length }));
  if (summary.failed) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
