import assert from "node:assert/strict";
import test from "node:test";
import { earningsCallSourceRank, shouldReplaceEarningsCall } from "./snapshot";
import type { EarningsCallSource } from "./types";

function record(materialType: EarningsCallSource["materialType"], quality: EarningsCallSource["quality"], verification?: EarningsCallSource["verification"]) {
  return {
    source: {
      provider: "official-ir" as const,
      label: "source",
      url: "https://example.com/source",
      quality,
      usageRights: "full-text" as const,
      materialType,
      verification,
    },
  };
}

test("does not replace a transcript with lower-quality call material", () => {
  const transcript = record("transcript", "official", "official-verbatim");
  const slides = record("prepared-remarks", "official", "official-non-verbatim");
  const asr = record("audio-asr", "official", "machine-generated-pending-review");

  assert.ok(earningsCallSourceRank(transcript) > earningsCallSourceRank(asr));
  assert.ok(earningsCallSourceRank(asr) > earningsCallSourceRank(slides));
  assert.equal(shouldReplaceEarningsCall(transcript, slides), false);
  assert.equal(shouldReplaceEarningsCall(transcript, asr), false);
  assert.equal(shouldReplaceEarningsCall(transcript, transcript), true);
});
