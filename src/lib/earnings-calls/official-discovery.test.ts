import assert from "node:assert/strict";
import test from "node:test";
import { classifyOfficialMaterial, extractOfficialLinks } from "./official-discovery";

test("classifies the three official earnings-call material layers", () => {
  assert.equal(classifyOfficialMaterial("Q1 2026 earnings call transcript.pdf", "application/pdf"), "transcript");
  assert.equal(classifyOfficialMaterial("2026年第一季度业绩说明会会议纪要.PDF", "application/pdf"), "prepared-remarks");
  assert.equal(classifyOfficialMaterial("Watch the earnings webcast replay"), "audio-asr");
  assert.equal(classifyOfficialMaterial("Quarterly financial statements.pdf", "application/pdf"), null);
});

test("does not classify ordinary earnings releases as call materials", () => {
  assert.equal(
    classifyOfficialMaterial("Alibaba March Quarter 2026 financial results release.pdf", "application/pdf"),
    null,
  );
  assert.equal(classifyOfficialMaterial("2026年第一季度业绩公告.pdf", "application/pdf"), null);
});

test("extracts official document and embedded media links", () => {
  const links = extractOfficialLinks(
    `
      <a href="/results/q1-transcript.pdf">Transcript &amp; Q&amp;A</a>
      <a href="javascript:void(0)">Ignore</a>
      <audio controls><source src="https://media.example.com/q1-call.mp3"></audio>
      <iframe src="https://events.example.com/q1-webcast"></iframe>
    `,
    "https://ir.example.com/earnings/2026-q1/",
  );
  assert.deepEqual(
    links.map((link) => [link.url, link.label]),
    [
      ["https://ir.example.com/results/q1-transcript.pdf", "Transcript & Q&A"],
      ["https://media.example.com/q1-call.mp3", "webcast audio/video"],
      ["https://events.example.com/q1-webcast", "webcast audio/video"],
    ],
  );
});
