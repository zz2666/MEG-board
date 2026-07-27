import assert from "node:assert/strict";
import test from "node:test";
import { companyForPeriod, periodMatches } from "./historical-company";
import type { Company } from "./mock-data";

const company: Company = {
  id: "example",
  name: "Example",
  ticker: "EX",
  market: "US",
  industry: "Software",
  fiscalPeriod: "2026 Q2",
  reportDate: "2026-08-01",
  shareReaction: "待接入",
  status: "已发布",
  aiTag: "战略投入",
  dataQuality: "SEC verified",
  sourceUrl: "https://example.com/2026-q2",
  sourceLabel: "SEC filing",
  quickNote: "Latest note",
  highlights: [],
  risks: [],
  metrics: [],
  quarters: [
    { period: "25Q1", revenue: 100, grossProfit: 40, netProfit: 10, grossMargin: 40, operatingMargin: 20, expenseRatio: 20 },
    { period: "25Q4", revenue: 110, grossProfit: 44, netProfit: 11, grossMargin: 40, operatingMargin: 21, expenseRatio: 19 },
    {
      period: "26Q1",
      revenue: 120,
      grossProfit: 54,
      netProfit: 15,
      grossMargin: 45,
      operatingMargin: 25,
      expenseRatio: 20,
      releaseDate: "2026-05-01",
      sourceUrl: "https://example.com/2026-q1",
      sourceLabel: "SEC filing",
      quickNote: "Quarter-specific note",
    },
    { period: "26Q2", revenue: 125, grossProfit: 56, netProfit: 16, grossMargin: 44.8, operatingMargin: 25.2, expenseRatio: 19.6 },
  ],
  segments: [
    {
      name: "Cloud",
      revenue: 60,
      displayRevenue: "$60bn",
      share: 50,
      yoy: 50,
      qoq: 20,
      driver: "Reported segment",
      color: "#155eef",
      trend: [40, 50, 60],
      trendPeriods: ["25Q1", "25Q4", "26Q1"],
      trendBasis: "reported",
    },
  ],
  aiDevelopments: [],
};

test("normalizes short and long fiscal period labels", () => {
  assert.equal(periodMatches("26Q1", "2026-Q1"), true);
  assert.equal(periodMatches("2025 Q4", "25Q4"), true);
});

test("builds a historical quarter with real comparisons, segments, source and note", () => {
  const historical = companyForPeriod(company, "2026-Q1");
  assert.ok(historical);

  const revenue = historical.metrics.find((metric) => metric.label === "总营收");
  const margin = historical.metrics.find((metric) => metric.label === "毛利率");
  assert.equal(revenue?.yoy, 20);
  assert.equal(revenue?.qoq, 9.1);
  assert.equal(margin?.yoy, 5);
  assert.equal(margin?.qoq, 5);
  assert.equal(historical.quickNote, "Quarter-specific note");
  assert.equal(historical.sourceUrl, "https://example.com/2026-q1");
  assert.equal(historical.segments[0]?.revenue, 60);
  assert.equal(historical.segments[0]?.yoy, 50);
  assert.equal(historical.segments[0]?.qoq, 20);
});

test("returns null comparisons instead of zero when a base quarter is missing", () => {
  const historical = companyForPeriod(company, "2025-Q4");
  assert.ok(historical);

  const revenue = historical.metrics.find((metric) => metric.label === "总营收");
  assert.equal(revenue?.yoy, null);
  assert.equal(revenue?.qoq, null);
  assert.equal(historical.sourceUrl, undefined);
  assert.match(historical.quickNote, /未披露/);
});
