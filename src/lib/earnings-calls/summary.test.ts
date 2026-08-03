import assert from "node:assert/strict";
import test from "node:test";
import { cleanGeneratedText } from "./summary";

test("removes internal split-turn markers from human-facing summary text", () => {
  assert.equal(
    cleanGeneratedText("Cloud growth accelerated (turn-12-part-2), while margins expanded [turn-14-part-1]."),
    "Cloud growth accelerated, while margins expanded.",
  );
});
