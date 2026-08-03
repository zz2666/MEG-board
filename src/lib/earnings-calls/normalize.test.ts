import assert from "node:assert/strict";
import test from "node:test";
import {
  alphaVantageSymbol,
  hasBrokenTranscriptStructure,
  normalizeAlphaVantageTranscript,
  normalizeAsrTranscript,
  normalizeEarningsCallApiTranscript,
  normalizePlainTranscript,
  parsePeriodLabel,
  standardizeTranscriptTurns,
} from "./normalize";

test("normalizes Alpha Vantage turns and switches to Q&A at the first analyst", () => {
  const turns = normalizeAlphaVantageTranscript([
    { speaker: "Jane Doe", title: "Chief Executive Officer", content: "Prepared remarks." },
    { speaker: "Operator", title: "Operator", content: "We will now begin the Q&A." },
    { speaker: "Alex Smith", title: "Research Analyst", content: "What changed this quarter?" },
    { speaker: "Jane Doe", title: "CEO", content: "Demand improved." },
  ]);
  assert.deepEqual(
    turns.map((turn) => [turn.id, turn.role, turn.section]),
    [
      ["turn-1", "management", "prepared-remarks"],
      ["turn-2", "operator", "qa"],
      ["turn-3", "analyst", "qa"],
      ["turn-4", "management", "qa"],
    ],
  );
});

test("maps EarningsCall speaker ids to names, roles, and Q&A sections", () => {
  const turns = normalizeEarningsCallApiTranscript(
    [
      { speaker: "spk1", text: "Welcome to the call." },
      { speaker: "spk2", text: "Revenue grew year over year." },
      { speaker: "spk3", text: "What is your outlook?" },
      { speaker: "spk2", text: "We expect demand to remain stable." },
    ],
    {
      spk1: { name: "Operator", title: "Conference Operator" },
      spk2: { name: "Jane Doe", title: "CEO" },
      spk3: { name: "Alex Smith", title: "Analyst, Example Securities" },
    },
  );
  assert.deepEqual(
    turns.map((turn) => [turn.speaker, turn.role, turn.section]),
    [
      ["Operator", "operator", "prepared-remarks"],
      ["Jane Doe", "management", "prepared-remarks"],
      ["Alex Smith", "analyst", "qa"],
      ["Jane Doe", "management", "qa"],
    ],
  );
});

test("splits comma-separated management titles in official transcripts", () => {
  const turns = normalizePlainTranscript([
    "Operator: We will now begin the question-and-answer session.",
    "Jane Analyst (Example Securities): What is driving cloud growth?",
    "Sundar Pichai, CEO, Alphabet and Google: Demand for AI infrastructure remains strong.",
    "Anat Ashkenazi, SVP and CFO, Alphabet and Google: Cloud margins also expanded.",
  ].join("\n"));

  assert.deepEqual(
    turns.map((turn) => ({ speaker: turn.speaker, role: turn.role, section: turn.section })),
    [
      { speaker: "Operator", role: "operator", section: "qa" },
      { speaker: "Jane Analyst (Example Securities)", role: "analyst", section: "qa" },
      { speaker: "Sundar Pichai", role: "management", section: "qa" },
      { speaker: "Anat Ashkenazi", role: "management", section: "qa" },
    ],
  );
});

test("normalizes speaker-labelled plain text", () => {
  const turns = normalizePlainTranscript(`
Jane Doe -- Chief Executive Officer: Revenue grew in the quarter.

Questions and Answers

Alex Smith -- Research Analyst: What is the full-year outlook?

Jane Doe -- Chief Executive Officer: We expect demand to remain stable.
`);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].role, "management");
  assert.equal(turns[1].role, "analyst");
  assert.equal(turns[2].section, "qa");
});

test("normalizes PDF-style speaker headings without colons", () => {
  const turns = normalizePlainTranscript(`
Operator
Welcome to the call.
Jane Doe - Example Inc. - Chief Financial Officer
Revenue increased year over year.
Creation contest is a perfect example: we attracted many creators.
`);
  assert.deepEqual(
    turns.map((turn) => [turn.speaker, turn.role]),
    [
      ["Operator", "operator"],
      ["Jane Doe", "management"],
    ],
  );
  assert.match(turns[1].content, /Creation contest is a perfect example/);
});

test("standardizes untitled analyst and management turns after a Q&A transition", () => {
  const turns = standardizeTranscriptTurns([
    {
      id: "turn-1",
      speaker: "Operator",
      role: "operator",
      section: "prepared-remarks",
      content: "We will now open the lines for a question and answer session.",
    },
    {
      id: "turn-2",
      speaker: "Alex Smith",
      role: "unknown",
      section: "prepared-remarks",
      content: "What is your full-year outlook?",
    },
    {
      id: "turn-3",
      speaker: "Jane Doe",
      role: "unknown",
      section: "prepared-remarks",
      content: "We expect demand to remain stable.",
    },
  ]);
  assert.deepEqual(
    turns.map((turn) => [turn.role, turn.section]),
    [
      ["operator", "qa"],
      ["analyst", "qa"],
      ["management", "qa"],
    ],
  );
});

test("keeps a long CFO prepared-remarks turn before an end-of-turn Q&A transition", () => {
  const turns = standardizeTranscriptTurns([
    {
      id: "turn-1",
      speaker: "Jane Doe",
      title: "Chief Financial Officer",
      role: "management",
      section: "qa",
      content: `${"Quarterly results and guidance. ".repeat(30)} We will now move to Q&A.`,
    },
    {
      id: "turn-2",
      speaker: "Operator",
      role: "operator",
      section: "qa",
      content: "The first question comes from Alex Smith.",
    },
  ]);
  assert.equal(turns[0].section, "prepared-remarks");
  assert.equal(turns[1].section, "qa");
});

test("does not treat an operator's future Q&A notice as the current section", () => {
  const turns = standardizeTranscriptTurns([
    {
      id: "turn-1",
      speaker: "Conference Operator",
      role: "operator",
      section: "qa",
      content: "A question and answer session will follow the formal presentation.",
    },
    {
      id: "turn-2",
      speaker: "Jane Doe",
      role: "management",
      section: "qa",
      content: "Revenue grew year over year.",
    },
  ]);
  assert.deepEqual(turns.map((turn) => turn.section), ["prepared-remarks", "prepared-remarks"]);
});

test("keeps Alphabet's opening future Q&A notice in prepared remarks", () => {
  const turns = standardizeTranscriptTurns([
    {
      id: "turn-1",
      speaker: "Operator",
      role: "operator",
      section: "qa",
      content: "After the speaker presentations, there will be a question-and-answer session.",
    },
    {
      id: "turn-2",
      speaker: "Sundar Pichai",
      title: "CEO, Alphabet and Google",
      role: "management",
      section: "qa",
      content: "Alphabet revenue grew year over year.",
    },
  ]);

  assert.deepEqual(turns.map((turn) => turn.section), ["prepared-remarks", "prepared-remarks"]);
});

test("parses supported fiscal period labels", () => {
  assert.deepEqual(parsePeriodLabel("2026 q2"), {
    fiscalYear: 2026,
    fiscalQuarter: "Q2",
    periodLabel: "2026 Q2",
  });
  assert.deepEqual(parsePeriodLabel("Q2 2026"), {
    fiscalYear: 2026,
    fiscalQuarter: "Q2",
    periodLabel: "2026 Q2",
  });
});

test("prefers a US/ADR symbol for Alpha Vantage", () => {
  assert.equal(alphaVantageSymbol("9999.HK", "9999.HK / NTES"), "NTES");
  assert.equal(alphaVantageSymbol("AAPL", "AAPL"), "AAPL");
  assert.equal(alphaVantageSymbol("0700.HK", "0700.HK"), null);
});

test("flags a long transcript that collapsed into too few turns", () => {
  const turn = {
    id: "turn-1",
    speaker: "Unknown speaker",
    role: "unknown" as const,
    section: "prepared-remarks" as const,
    content: "x".repeat(5_001),
  };
  assert.equal(hasBrokenTranscriptStructure(turn.content, [turn], "transcript"), true);
  assert.equal(hasBrokenTranscriptStructure(turn.content, [turn], "prepared-remarks"), false);
});

test("preserves ASR request boundaries without inventing speakers", () => {
  const turns = normalizeAsrTranscript(
    "Management discussed quarterly results.\n\nWe will now take questions from analysts.\n\nThe first question concerns guidance.",
  );
  assert.deepEqual(
    turns.map((turn) => ({ speaker: turn.speaker, role: turn.role, section: turn.section })),
    [
      { speaker: "ASR segment 1", role: "unknown", section: "prepared-remarks" },
      { speaker: "ASR segment 2", role: "unknown", section: "qa" },
      { speaker: "ASR segment 3", role: "unknown", section: "qa" },
    ],
  );
});
