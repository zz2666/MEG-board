import assert from "node:assert/strict";
import test from "node:test";
import { alibabaQuarterlyCandidates, classifyOfficialMaterial, extractOfficialLinks } from "./official-discovery";
import { isMediaServerGuestbookInput, mediaServerItemMedia, parseMediaServerLanding } from "./media-server";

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

test("extracts Alibaba transcript and presentation from its IR manifest", () => {
  const html = `<script>window.__ICE_PAGE_PROPS__={"QuarterlyData":[{"eventDateLocal":"May 13, 2026","documentTitle":"March Quarter 2026 and Full Fiscal Year 2026 Results","urls":{"transcriptUrl":"https://data.alibabagroup.com/q4-transcript.pdf","presentationUrl":"https://data.alibabagroup.com/q4-results.pdf","webcastUrl":"https://edge.media-server.com/mmc/p/example"}}]};</script>`;
  assert.deepEqual(
    alibabaQuarterlyCandidates(html, "2026 Q4", "https://www.alibabagroup.com/en-US/ir-financial-reports-financial-results").map(
      (candidate) => candidate.kind,
    ),
    ["transcript", "prepared-remarks", "audio-asr"],
  );
});

test("does not treat a generic March quarter as Alibaba fiscal Q4", () => {
  const html = `<script>window.__ICE_PAGE_PROPS__={"QuarterlyData":[{"documentTitle":"March Quarter 2026 Results","urls":{"transcriptUrl":"https://data.alibabagroup.com/march-transcript.pdf"}}]};</script>`;
  assert.deepEqual(
    alibabaQuarterlyCandidates(html, "2026 Q4", "https://www.alibabagroup.com/en-US/ir-financial-reports-financial-results"),
    [],
  );
});

test("parses Media Server player and item metadata", () => {
  assert.deepEqual(
    parseMediaServerLanding(`
      <script>
        MMC.player.Env.VERSIONTIME = '1784650241';
        MMC.player.Env.PLAYER_HASH = 'jid2bv5a';
      </script>
    `),
    { version: "1784650241", playerHash: "jid2bv5a" },
  );
  assert.equal(
    mediaServerItemMedia({
      item: { clip: { master_path: "https://media.example.com/call.m3u8" } },
    }),
    "https://media.example.com/call.m3u8",
  );
  assert.equal(mediaServerItemMedia({ item: { clip: { master_path: "http://localhost/call.m3u8" } } }), null);
});

test("submits only real Media Server guestbook inputs", () => {
  assert.equal(
    isMediaServerGuestbookInput({ data_name: "email", type: "email", mandatory: true, container: "GUESTBOOK" }),
    true,
  );
  assert.equal(
    isMediaServerGuestbookInput({ data_name: "salutation", type: "survey_single", mandatory: true, container: "GUESTBOOK" }),
    true,
  );
  assert.equal(
    isMediaServerGuestbookInput({ data_name: "welcome", type: "welcome", mandatory: true, container: "LAYOUT" }),
    false,
  );
  assert.equal(
    isMediaServerGuestbookInput({ data_name: "submit", type: "submit", mandatory: true, container: "GUESTBOOK" }),
    false,
  );
});
