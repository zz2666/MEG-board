import assert from "node:assert/strict";
import test from "node:test";
import { asrConfigured, asrEndpoint, asrProtocol, isAsrOutOfMemoryError, isPcmAudio, parseAsrResponse, pcmDurationSeconds } from "./asr";

test("recognizes PCM uploads and calculates their duration", () => {
  assert.equal(isPcmAudio("1000008012.pcm", "application/octet-stream"), true);
  assert.equal(isPcmAudio("call.mp3", "audio/mpeg"), false);
  assert.equal(pcmDurationSeconds(16000 * 2 * 3), 3);
});

test("parses JSON, nested JSON, and plain-text ASR responses", () => {
  assert.equal(parseAsrResponse('{"text":"hello"}', "application/json"), "hello");
  assert.equal(parseAsrResponse('{"data":{"transcript":"hello"}}', "application/json"), "hello");
  assert.equal(parseAsrResponse('{"text":"","asr_raw_text":"language zh<asr_text>你好"}', "application/json"), "你好");
  assert.equal(parseAsrResponse('{"text":"","asr_raw_text":"language None<asr_text>"}', "application/json"), null);
  assert.equal(parseAsrResponse("hello", "text/plain"), "hello");
});

test("builds the development PCM endpoint from environment settings", () => {
  const previous = {
    protocol: process.env.ASR_PROTOCOL,
    base: process.env.ASR_BASE_URL,
    path: process.env.ASR_TRANSCRIBE_PATH,
  };
  process.env.ASR_PROTOCOL = "multipart-pcm";
  process.env.ASR_BASE_URL = "http://10.138.183.147:8017";
  process.env.ASR_TRANSCRIBE_PATH = "/transcribe";
  assert.equal(asrProtocol(), "multipart-pcm");
  assert.equal(asrConfigured(), true);
  assert.equal(asrEndpoint(), "http://10.138.183.147:8017/transcribe");
  if (previous.protocol === undefined) delete process.env.ASR_PROTOCOL;
  else process.env.ASR_PROTOCOL = previous.protocol;
  if (previous.base === undefined) delete process.env.ASR_BASE_URL;
  else process.env.ASR_BASE_URL = previous.base;
  if (previous.path === undefined) delete process.env.ASR_TRANSCRIBE_PATH;
  else process.env.ASR_TRANSCRIBE_PATH = previous.path;
});

test("recognizes ASR memory failures for adaptive chunking", () => {
  assert.equal(isAsrOutOfMemoryError(new Error("OutOfMemoryError: CUDA out of memory")), true);
  assert.equal(isAsrOutOfMemoryError(new Error("ASR endpoint returned HTTP 500")), false);
});
