import "dotenv/config";
import { prisma } from "@/lib/db";
import { refreshCompanyEarnings } from "@/lib/earnings-refresh";
import { trackedCompanyConfigs } from "@/lib/sources/company-config";

function parseArgs(argv: string[]) {
  const args: { all?: boolean; company?: string; noSnapshot?: boolean; noPersist?: boolean; checkLatest?: boolean } = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--all") args.all = true;
    if (arg === "--company") args.company = argv[index + 1];
    if (arg === "--no-snapshot") args.noSnapshot = true;
    if (arg === "--no-persist") args.noPersist = true;
    if (arg === "--check-latest") args.checkLatest = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.company && !args.all) {
    console.log("Usage: npm run refresh:earnings -- (--company aeromexico | --all) [--check-latest]");
    process.exitCode = 1;
    return;
  }

  const options = {
    persist: !args.noPersist,
    snapshot: !args.noSnapshot,
    checkLatest: args.checkLatest ?? false,
  };
  if (args.company) {
    const result = await refreshCompanyEarnings(args.company, options);
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const counts: Record<string, number> = {};
  for (const config of trackedCompanyConfigs) {
    const startedAt = Date.now();
    try {
      const result = await refreshCompanyEarnings(config.id, options);
      counts[result.status] = (counts[result.status] ?? 0) + 1;
      console.log(
        JSON.stringify({
          id: config.id,
          status: result.status,
          durationMs: Date.now() - startedAt,
          sourceTitle: "sourceTitle" in result ? result.sourceTitle : undefined,
          error: "error" in result ? result.error : undefined,
        }),
      );
    } catch (error) {
      counts.exception = (counts.exception ?? 0) + 1;
      console.log(
        JSON.stringify({
          id: config.id,
          status: "exception",
          durationMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  console.log(JSON.stringify({ summary: counts, total: trackedCompanyConfigs.length }));
  if (Object.entries(counts).some(([status, count]) => status !== "published" && count > 0)) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
