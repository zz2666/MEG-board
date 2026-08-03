import "dotenv/config";
import { readFile } from "node:fs/promises";
import { prepareAsrAudio, transcribePcmAudio } from "@/lib/earnings-calls/asr";

function fileArgument(argv: string[]) {
  const index = argv.indexOf("--file");
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main() {
  const fileName = fileArgument(process.argv.slice(2));
  if (!fileName) throw new Error("Use --file <path-to-pcm>");
  const bytes = await readFile(fileName);
  const maxBytes = Number(process.env.ASR_MAX_PCM_BYTES ?? 256 * 1024 * 1024);
  if (bytes.byteLength > maxBytes) throw new Error(`PCM file exceeds ASR_MAX_PCM_BYTES (${maxBytes} bytes)`);
  const audio = await prepareAsrAudio(bytes, fileName, "application/octet-stream");
  const startedAt = Date.now();
  const text = await transcribePcmAudio(audio);
  console.log(
    JSON.stringify({
      file: fileName,
      durationSeconds: Number(audio.durationSeconds.toFixed(2)),
      bytes: audio.bytes.byteLength,
      converted: audio.converted,
      elapsedMs: Date.now() - startedAt,
      status: text ? "transcribed" : "empty",
      text,
    }),
  );
  if (!text) process.exitCode = 2;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
