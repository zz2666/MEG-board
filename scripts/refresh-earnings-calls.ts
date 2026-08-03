import "dotenv/config";
import { prisma } from "@/lib/db";
import { discoverAndFetchEarningsCall } from "@/lib/earnings-calls/providers";
import { importEarningsCallMaterial } from "@/lib/earnings-calls/service";
import { getCompanyConfig, trackedCompanyConfigs } from "@/lib/sources/company-config";

type Args = {
  company?: string;
  period?: string;
  all?: boolean;
  discoverOnly?: boolean;
  noLlm?: boolean;
};

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--company") args.company = argv[index + 1];
    if (argv[index] === "--period") args.period = argv[index + 1];
    if (argv[index] === "--all") args.all = true;
    if (argv[index] === "--discover-only") args.discoverOnly = true;
    if (argv[index] === "--no-llm") args.noLlm = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.noLlm) delete process.env.OPENAI_API_KEY;
  const configs = args.company
    ? [getCompanyConfig(args.company)].filter((config) => Boolean(config))
    : trackedCompanyConfigs.filter((config) => Boolean(config.earningsCallPeriod));
  if (!configs.length) throw new Error(args.company ? `Company not found: ${args.company}` : "No earnings-call adapters configured");

  const counts: Record<string, number> = {};
  for (const config of configs) {
    if (!config) continue;
    const periodLabel = args.period || config.earningsCallPeriod;
    if (!periodLabel) {
      console.log(JSON.stringify({ id: config.id, status: "skipped", error: "No earningsCallPeriod configured" }));
      counts.skipped = (counts.skipped ?? 0) + 1;
      continue;
    }
    const startedAt = Date.now();
    try {
      const material = await discoverAndFetchEarningsCall(config, periodLabel);
      const call = args.discoverOnly ? null : await importEarningsCallMaterial(material);
      const status = args.discoverOnly ? "discovered" : call?.status ?? "failed";
      counts[status] = (counts[status] ?? 0) + 1;
      console.log(
        JSON.stringify({
          id: config.id,
          periodLabel,
          status,
          provider: material.source.provider,
          materialType: material.source.materialType ?? "transcript",
          verification: material.source.verification,
          sourceUrl: material.source.url,
          characters: material.rawText.length,
          durationMs: Date.now() - startedAt,
          ...(config.officialEarningsCallReplayUrls?.length
            ? { officialReplayUrls: config.officialEarningsCallReplayUrls }
            : {}),
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const mediaOnly = /Official webcast found .* no ASR provider is configured/i.test(message);
      const status = mediaOnly ? "official-media-only" : "failed";
      counts[status] = (counts[status] ?? 0) + 1;
      console.log(
        JSON.stringify({
          id: config.id,
          periodLabel,
          status,
          durationMs: Date.now() - startedAt,
          error: message,
          ...(config.officialEarningsCallReplayUrls?.length
            ? { officialReplayUrls: config.officialEarningsCallReplayUrls }
            : {}),
        }),
      );
    }
  }
  console.log(JSON.stringify({ summary: counts, total: configs.length }));
  if (counts.failed) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
