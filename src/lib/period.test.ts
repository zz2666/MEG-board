import assert from "node:assert/strict";
import test from "node:test";
import {
  compareFiscalPeriods,
  parseFiscalPeriod,
  previousFiscalQuarter,
  sameFiscalPeriod,
  sameFiscalReportingBoundary,
} from "./period";

test("normalizes supported fiscal period labels", () => {
  assert.deepEqual(parseFiscalPeriod("2026q2"), {
    fiscalYear: 2026,
    fiscalQuarter: "Q2",
    periodLabel: "2026 Q2",
    periodKey: "2026Q2",
  });
  assert.equal(parseFiscalPeriod("Q4 2026").periodLabel, "2026 Q4");
  assert.equal(parseFiscalPeriod("2026-FY").periodKey, "2026FY");
});

test("compares and matches normalized fiscal periods", () => {
  assert.equal(sameFiscalPeriod("2026Q1", "2026 Q1"), true);
  assert.ok(compareFiscalPeriods("2026 Q2", "2025 FY") > 0);
});

test("treats Q4 and FY as the same fiscal reporting boundary", () => {
  assert.equal(sameFiscalReportingBoundary("2026 Q4", "2026 FY"), true);
  assert.equal(sameFiscalReportingBoundary("2026 Q3", "2026 FY"), false);
  assert.equal(sameFiscalReportingBoundary("2025 Q4", "2026 FY"), false);
});

test("derives the previous fiscal quarter across year boundaries", () => {
  assert.equal(previousFiscalQuarter("2026 Q1").periodLabel, "2025 Q4");
  assert.equal(previousFiscalQuarter("2026 Q3").periodLabel, "2026 Q2");
});
