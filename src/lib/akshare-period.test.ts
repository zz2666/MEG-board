import assert from "node:assert/strict";
import test from "node:test";
import { normalizedAksharePeriod, type AkshareReportPayload } from "./sources/akshare";
import type { CompanySourceConfig } from "./sources/types";

function config(id: string, fiscalYearEndMonth: number): CompanySourceConfig {
  return {
    id, name: id, ticker: id, displayTicker: id, market: "US", industry: "test",
    sourceProvider: "sec", fiscalYearEndMonth,
  };
}

function report(reportDate: string, fiscalYear: number, fiscalQuarter: string): AkshareReportPayload {
  return {
    fiscalYear, fiscalQuarter, periodLabel: `${fiscalYear} ${fiscalQuarter}`, reportDate,
    currencyUnit: "USD bn", metrics: [],
  };
}

test("maps Microsoft calendar dates to its June fiscal year", () => {
  assert.equal(normalizedAksharePeriod(config("microsoft", 6), report("2026-03-31", 2025, "Q3")).periodLabel, "2026 Q3");
});

test("maps Apple calendar dates to its September fiscal year", () => {
  assert.equal(normalizedAksharePeriod(config("apple", 9), report("2026-03-31", 2026, "Q1")).periodLabel, "2026 Q2");
});

test("preserves annual reporting for a March fiscal year", () => {
  assert.equal(normalizedAksharePeriod(config("alibaba", 3), report("2026-03-31", 2026, "FY")).periodLabel, "2026 FY");
});
