import assert from "node:assert/strict";
import test from "node:test";
import { extractTranscriptBytes } from "./providers";

test("preserves HTML block boundaries for speaker-labelled transcripts", async () => {
  const text = await extractTranscriptBytes(
    Buffer.from(`
      <html><body>
        <p>Operator: Welcome to the call.</p>
        <p>Sundar Pichai, CEO, Alphabet and Google: Demand remains strong.</p>
      </body></html>
    `),
    "transcript.html",
    "text/html",
  );

  assert.deepEqual(text.split("\n"), [
    "Operator: Welcome to the call.",
    "Sundar Pichai, CEO, Alphabet and Google: Demand remains strong.",
  ]);
});
