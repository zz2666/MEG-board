import assert from "node:assert/strict";
import test from "node:test";
import { parseStructuredJsonText } from "./openai-responses";

test("parses the first complete structured JSON object", () => {
  assert.deepEqual(
    parseStructuredJsonText('preface {"headline":"Cloud {growth}","items":["a"]}\n{"extra":true}'),
    { headline: "Cloud {growth}", items: ["a"] },
  );
});

test("parses fenced JSON with escaped quotes", () => {
  assert.deepEqual(
    parseStructuredJsonText('```json\n{"text":"management said \\\"strong demand\\\""}\n```'),
    { text: 'management said "strong demand"' },
  );
});
