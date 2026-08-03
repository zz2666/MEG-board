import "dotenv/config";
import { prepareAsrAudioFromUrl } from "@/lib/earnings-calls/asr";
import { resolveMediaServerReplay } from "@/lib/earnings-calls/media-server";
import { getCompanyConfig, trackedCompanyConfigs } from "@/lib/sources/company-config";

function companyIds(argv: string[]) {
  const index = argv.indexOf("--company");
  if (index < 0) return [];
  return (argv[index + 1] || "").split(",").map((value) => value.trim()).filter(Boolean);
}

async function main() {
  const argv = process.argv.slice(2);
  const requestedIds = companyIds(argv);
  const configs = requestedIds.length
    ? requestedIds.map((id) => getCompanyConfig(id)).filter((config) => Boolean(config))
    : trackedCompanyConfigs.filter((config) => config.officialEarningsCallReplayUrls?.length);
  if (!configs.length) throw new Error("No companies with official replay URLs were selected");

  let failed = 0;
  for (const config of configs) {
    if (!config) continue;
    const replayUrl = config.officialEarningsCallReplayUrls?.[0];
    if (!replayUrl) continue;
    const startedAt = Date.now();
    try {
      const resolved = /https:\/\/[^/]*media-server\.com\/mmc\/p\//i.test(replayUrl)
        ? await resolveMediaServerReplay(replayUrl, 30_000)
        : { mediaUrl: replayUrl, title: `${config.name} ${config.earningsCallPeriod || ""} Earnings Call` };
      const audio = await prepareAsrAudioFromUrl(resolved.mediaUrl);
      console.log(JSON.stringify({
        id: config.id,
        periodLabel: config.earningsCallPeriod,
        status: "prepared",
        title: resolved.title,
        heldAt: resolved.heldAt,
        replayUrl,
        mediaUrl: resolved.mediaUrl,
        durationSeconds: Number(audio.durationSeconds.toFixed(2)),
        pcmBytes: audio.bytes.byteLength,
        durationMs: Date.now() - startedAt,
      }));
    } catch (error) {
      failed += 1;
      console.log(JSON.stringify({
        id: config.id,
        periodLabel: config.earningsCallPeriod,
        status: "failed",
        replayUrl,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
