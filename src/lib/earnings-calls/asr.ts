import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import ffmpegPath from "ffmpeg-static";

const DEFAULT_ASR_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_PCM_SAMPLE_RATE = 16_000;
const DEFAULT_PCM_CHANNELS = 1;
const DEFAULT_REQUEST_INTERVAL_MS = 2_000;
const DEFAULT_MAX_REQUEST_INTERVAL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 1_800_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_CHUNK_SECONDS = 600;
const DEFAULT_MAX_PCM_BYTES = 256 * 1024 * 1024;

type AsrProtocol = "openai" | "multipart-pcm";

export type PreparedAsrAudio = {
  bytes: Buffer;
  fileName: string;
  contentType: "application/octet-stream";
  durationSeconds: number;
  converted: boolean;
};

function numberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function asrProtocol(): AsrProtocol {
  const configured = process.env.ASR_PROTOCOL?.trim().toLowerCase();
  if (configured === "multipart-pcm" || configured === "ducc-pcm") return "multipart-pcm";
  return "openai";
}

export function asrEndpoint() {
  const explicit = process.env.ASR_TRANSCRIBE_URL?.trim();
  if (explicit) return explicit;
  const base = (process.env.ASR_BASE_URL?.trim() || DEFAULT_ASR_BASE_URL).replace(/\/$/, "");
  const path = process.env.ASR_TRANSCRIBE_PATH?.trim() || (asrProtocol() === "multipart-pcm" ? "/transcribe" : "/audio/transcriptions");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function asrConfigured() {
  if (asrProtocol() === "multipart-pcm") {
    return Boolean(process.env.ASR_TRANSCRIBE_URL?.trim() || process.env.ASR_BASE_URL?.trim());
  }
  return Boolean(process.env.ASR_API_KEY?.trim());
}

function pcmSampleRate() {
  return numberEnv("ASR_PCM_SAMPLE_RATE", DEFAULT_PCM_SAMPLE_RATE) || DEFAULT_PCM_SAMPLE_RATE;
}

function pcmChannels() {
  return numberEnv("ASR_PCM_CHANNELS", DEFAULT_PCM_CHANNELS) || DEFAULT_PCM_CHANNELS;
}

function maxPcmBytes() {
  return numberEnv("ASR_MAX_PCM_BYTES", DEFAULT_MAX_PCM_BYTES) || DEFAULT_MAX_PCM_BYTES;
}

function cacheDirectory() {
  return process.env.ASR_CACHE_DIR?.trim() || path.join(process.cwd(), ".cache", "earnings-calls", "asr");
}

function sha256(...values: Array<string | Buffer>) {
  const hash = createHash("sha256");
  for (const value of values) hash.update(value);
  return hash.digest("hex");
}

async function readCacheFile(filePath: string, maxBytes: number) {
  try {
    const bytes = await fs.readFile(filePath);
    if (!bytes.length || bytes.length > maxBytes) throw new Error(`Invalid ASR cache file: ${filePath}`);
    return bytes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeCacheFile(filePath: string, bytes: Buffer) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryPath, bytes, { flag: "wx" });
    await fs.rename(temporaryPath, filePath);
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
}

export function pcmDurationSeconds(byteLength: number) {
  return byteLength / (pcmSampleRate() * pcmChannels() * 2);
}

export function isPcmAudio(fileName: string, contentType = "") {
  const lowerName = fileName.toLowerCase();
  const lowerType = contentType.toLowerCase();
  return /\.pcm(?:$|[?#])/i.test(lowerName) || /(?:audio\/pcm|audio\/x-pcm|audio\/raw)/i.test(lowerType);
}

function pcmFileName(fileName: string) {
  const base = fileName.split(/[?#]/, 1)[0].split("/").pop() || "earnings-call";
  return `${base.replace(/\.[^.]+$/, "")}.pcm`;
}

function ffmpegExecutable() {
  return process.env.FFMPEG_PATH?.trim() || ffmpegPath || "ffmpeg";
}

function collectPcm(child: ReturnType<typeof spawn>, fileName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!child.stdout || !child.stderr) {
      reject(new Error(`PCM conversion failed for ${fileName}: ffmpeg pipes are unavailable`));
      return;
    }
    const output: Buffer[] = [];
    const errors: Buffer[] = [];
    let outputBytes = 0;
    const maxBytes = maxPcmBytes();
    let oversized = false;
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.byteLength;
      if (outputBytes > maxBytes) {
        oversized = true;
        child.kill("SIGKILL");
        return;
      }
      output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", (error) => {
      reject(new Error(`PCM conversion failed for ${fileName}: ${error.message}`));
    });
    child.on("close", (code) => {
      if (oversized) {
        reject(new Error("PCM output exceeds ASR_MAX_PCM_BYTES"));
      } else if (code !== 0) {
        reject(new Error(`PCM conversion failed for ${fileName}: ${Buffer.concat(errors).toString("utf8").trim() || `ffmpeg exited with ${code}`}`));
      } else {
        resolve(Buffer.concat(output));
      }
    });
  });
}

function transcodeToPcm(bytes: Buffer, fileName: string): Promise<Buffer> {
  const child = spawn(
    ffmpegExecutable(),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      "pipe:0",
      "-vn",
      "-ac",
      String(pcmChannels()),
      "-ar",
      String(pcmSampleRate()),
      "-f",
      "s16le",
      "pipe:1",
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  child.stdin.on("error", () => undefined);
  child.stdin.end(bytes);
  return collectPcm(child, fileName);
}

function responseHeaders(response: Response) {
  const headers: Record<string, string> = {};
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = response.headers.get(name);
    if (value) headers[name] = value;
  }
  return headers;
}

async function createMediaRelay(sourceUrl: string) {
  const source = new URL(sourceUrl);
  if (source.protocol !== "https:") throw new Error("Remote ASR media must use HTTPS");
  const sourceDirectory = new URL("./", source);
  const extension = source.pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".media";
  const entryPath = `/media${extension}`;
  const server = createServer(async (request, response) => {
    try {
      const requestUrl = request.url || entryPath;
      const upstreamUrl = requestUrl.split("?", 1)[0] === entryPath
        ? source
        : new URL(requestUrl.replace(/^\//, ""), sourceDirectory);
      if (upstreamUrl.protocol !== "https:" || upstreamUrl.hostname !== source.hostname) {
        response.writeHead(403).end();
        return;
      }
      const headers: Record<string, string> = {};
      if (request.headers.range) headers.Range = request.headers.range;
      const upstream = await fetch(upstreamUrl, {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers,
        signal: AbortSignal.timeout(numberEnv("ASR_MEDIA_FETCH_TIMEOUT_MS", 300_000)),
        cache: "no-store",
      });
      response.writeHead(upstream.status, responseHeaders(upstream));
      if (request.method === "HEAD" || !upstream.body) {
        response.end();
        return;
      }
      await pipeline(Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]), response);
    } catch (error) {
      if (!response.headersSent) response.writeHead(502);
      response.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Failed to start local media relay");
  }
  return {
    url: `http://127.0.0.1:${address.port}${entryPath}`,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

export async function prepareAsrAudioFromUrl(sourceUrl: string): Promise<PreparedAsrAudio> {
  const source = new URL(sourceUrl);
  if (source.protocol !== "https:") throw new Error("Remote ASR media must use HTTPS");
  const fileName = source.pathname.split("/").pop() || "earnings-call.media";
  const cacheKey = sha256(
    "pcm-v1\0",
    String(pcmSampleRate()),
    "\0",
    String(pcmChannels()),
    "\0",
    source.toString(),
  );
  const cachePath = path.join(cacheDirectory(), "pcm", `${cacheKey}.pcm`);
  const cached = await readCacheFile(cachePath, maxPcmBytes());
  if (cached) {
    return {
      bytes: cached,
      fileName: pcmFileName(fileName),
      contentType: "application/octet-stream",
      durationSeconds: pcmDurationSeconds(cached.byteLength),
      converted: true,
    };
  }
  const relay = await createMediaRelay(source.toString());
  try {
    const child = spawn(
      ffmpegExecutable(),
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        relay.url,
        "-vn",
        "-ac",
        String(pcmChannels()),
        "-ar",
        String(pcmSampleRate()),
        "-f",
        "s16le",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const bytes = await collectPcm(child, fileName);
    await writeCacheFile(cachePath, bytes);
    return {
      bytes,
      fileName: pcmFileName(fileName),
      contentType: "application/octet-stream",
      durationSeconds: pcmDurationSeconds(bytes.byteLength),
      converted: true,
    };
  } finally {
    await relay.close();
  }
}

export async function prepareAsrAudio(bytes: Buffer, fileName: string, contentType = ""): Promise<PreparedAsrAudio> {
  if (isPcmAudio(fileName, contentType)) {
    return {
      bytes,
      fileName: pcmFileName(fileName),
      contentType: "application/octet-stream",
      durationSeconds: pcmDurationSeconds(bytes.byteLength),
      converted: false,
    };
  }
  const converted = await transcodeToPcm(bytes, fileName);
  return {
    bytes: converted,
    fileName: pcmFileName(fileName),
    contentType: "application/octet-stream",
    durationSeconds: pcmDurationSeconds(converted.byteLength),
    converted: true,
  };
}

function requestIntervalMs(durationSeconds: number) {
  const base = numberEnv("ASR_REQUEST_INTERVAL_MS", DEFAULT_REQUEST_INTERVAL_MS);
  const max = numberEnv("ASR_MAX_REQUEST_INTERVAL_MS", DEFAULT_MAX_REQUEST_INTERVAL_MS);
  const durationScale = durationSeconds > 0 ? Math.max(1, durationSeconds / 180) : 1;
  return Math.min(max || DEFAULT_MAX_REQUEST_INTERVAL_MS, Math.max(base, Math.ceil(base * durationScale)));
}

let queueTail = Promise.resolve();
let nextRequestAt = 0;

function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function enqueueAsrRequest<T>(durationSeconds: number, task: () => Promise<T>) {
  const previous = queueTail;
  let release!: () => void;
  queueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const waitMs = Math.max(0, nextRequestAt - Date.now());
    if (waitMs) await sleep(waitMs);
    return await task();
  } finally {
    nextRequestAt = Date.now() + requestIntervalMs(durationSeconds);
    release();
  }
}

function responseText(payload: unknown) {
  if (typeof payload === "string") return payload.trim();
  if (!payload || typeof payload !== "object") return "";
  const item = payload as Record<string, unknown>;
  const rawText = typeof item.asr_raw_text === "string" ? item.asr_raw_text : "";
  const asrTextMarker = rawText.indexOf("<asr_text>");
  const normalizedRawText = asrTextMarker >= 0 ? rawText.slice(asrTextMarker + "<asr_text>".length).trim() : rawText.trim();
  const candidates = [
    item.text,
    item.transcript,
    item.result,
    normalizedRawText,
    (item.data as Record<string, unknown> | undefined)?.text,
    (item.data as Record<string, unknown> | undefined)?.transcript,
  ];
  return candidates.find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim() || "";
}

export function parseAsrResponse(body: string, contentType = "") {
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (contentType.includes("json") || /^[\[{]/.test(trimmed)) {
    try {
      return responseText(JSON.parse(trimmed)) || null;
    } catch {
      // Some compatible services append plain text despite a JSON content type.
    }
  }
  return trimmed;
}

async function requestOnce(audio: PreparedAsrAudio) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio.bytes)], { type: audio.contentType }), audio.fileName);
  if (asrProtocol() === "openai") form.append("model", process.env.ASR_MODEL?.trim() || "gpt-4o-mini-transcribe");
  const headers: Record<string, string> = { Accept: "application/json, text/plain" };
  const apiKey = process.env.ASR_API_KEY?.trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), numberEnv("ASR_TIMEOUT_MS", DEFAULT_TIMEOUT_MS));
  try {
    const response = await fetch(asrEndpoint(), { method: "POST", headers, body: form, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) {
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new Error(`ASR endpoint returned HTTP ${response.status}${retryable ? " (retryable)" : ""}: ${body.slice(0, 300)}`);
    }
    return parseAsrResponse(body, response.headers.get("content-type") || "");
  } finally {
    clearTimeout(timeout);
  }
}

export function isAsrOutOfMemoryError(error: unknown) {
  return error instanceof Error && /(?:OutOfMemoryError|CUDA out of memory)/i.test(error.message);
}

async function requestChunkWithRetries(chunk: PreparedAsrAudio) {
  return enqueueAsrRequest(chunk.durationSeconds, async () => {
    const maxAttempts = Math.max(1, numberEnv("ASR_MAX_ATTEMPTS", DEFAULT_MAX_ATTEMPTS));
    const interval = requestIntervalMs(chunk.durationSeconds);
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await requestOnce(chunk);
      } catch (error) {
        lastError = error;
        if (isAsrOutOfMemoryError(error)) throw error;
        const retryable = error instanceof Error && /retryable|abort|fetch|timed out/i.test(error.message);
        if (!retryable || attempt === maxAttempts) throw error;
        await sleep(Math.max(interval, 500 * 2 ** (attempt - 1)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("ASR transcription failed");
  });
}

async function transcribeChunk(chunk: PreparedAsrAudio, minimumChunkSeconds: number): Promise<string[]> {
  const transcriptCacheKey = sha256(
    "transcript-v1\0",
    asrProtocol(),
    "\0",
    asrEndpoint(),
    "\0",
    process.env.ASR_MODEL?.trim() || "",
    "\0",
    chunk.bytes,
  );
  const transcriptCachePath = path.join(cacheDirectory(), "transcripts", `${transcriptCacheKey}.txt`);
  const cachedTranscript = await readCacheFile(transcriptCachePath, 4 * 1024 * 1024);
  if (cachedTranscript) return [cachedTranscript.toString("utf8").trim()];

  try {
    const transcript = await requestChunkWithRetries(chunk);
    if (!transcript) return [];
    await writeCacheFile(transcriptCachePath, Buffer.from(transcript, "utf8"));
    return [transcript];
  } catch (error) {
    if (!isAsrOutOfMemoryError(error) || chunk.durationSeconds <= minimumChunkSeconds) throw error;
    const bytesPerFrame = pcmChannels() * 2;
    const middle = Math.floor(chunk.bytes.byteLength / 2 / bytesPerFrame) * bytesPerFrame;
    if (middle <= 0 || middle >= chunk.bytes.byteLength) throw error;
    const parts = [chunk.bytes.subarray(0, middle), chunk.bytes.subarray(middle)];
    const transcripts: string[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      transcripts.push(...await transcribeChunk({
        ...chunk,
        bytes: parts[index],
        fileName: chunk.fileName.replace(/\.pcm$/i, `-split-${index + 1}.pcm`),
        durationSeconds: pcmDurationSeconds(parts[index].byteLength),
      }, minimumChunkSeconds));
    }
    return transcripts;
  }
}

export async function transcribePcmAudio(audio: PreparedAsrAudio) {
  const configuredChunkSeconds = Math.max(60, numberEnv("ASR_CHUNK_SECONDS", DEFAULT_CHUNK_SECONDS));
  const chunkSeconds = asrProtocol() === "multipart-pcm"
    ? Math.min(DEFAULT_CHUNK_SECONDS, configuredChunkSeconds)
    : configuredChunkSeconds;
  const chunkBytes = Math.floor(chunkSeconds * pcmSampleRate() * pcmChannels() * 2);
  const chunks: PreparedAsrAudio[] = [];
  for (let offset = 0, index = 1; offset < audio.bytes.length; offset += chunkBytes, index += 1) {
    const bytes = audio.bytes.subarray(offset, Math.min(offset + chunkBytes, audio.bytes.length));
    chunks.push({
      ...audio,
      bytes,
      fileName: audio.fileName.replace(/\.pcm$/i, `-part-${index}.pcm`),
      durationSeconds: pcmDurationSeconds(bytes.byteLength),
    });
  }
  const transcripts: string[] = [];
  const minimumChunkSeconds = Math.max(1, numberEnv("ASR_MIN_CHUNK_SECONDS", 10));
  for (const chunk of chunks) {
    transcripts.push(...await transcribeChunk(chunk, minimumChunkSeconds));
  }
  return transcripts.join("\n\n").trim() || null;
}
