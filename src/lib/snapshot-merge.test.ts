import assert from "node:assert/strict";
import test from "node:test";
import type { Company } from "./mock-data";
import { mergeDashboardCompany } from "./snapshot-merge";

function company(period: string, quality: Company["dataQuality"]): Company {
  return {
    id: "example", name: "Example", ticker: "EX", market: "US", industry: "Tech",
    fiscalPeriod: period, reportDate: "2026-01-01", shareReaction: "未配置", status: "已发布",
    aiTag: "暂无明确披露", dataQuality: quality, quickNote: "note", highlights: [], risks: [],
    metrics: [], quarters: [], segments: [], aiDevelopments: [],
  };
}

test("official data wins over third-party data for the same period", () => {
  assert.equal(mergeDashboardCompany(company("2026 Q1", "AkShare third-party"), company("2026Q1", "SEC verified")).dataQuality, "SEC verified");
});

test("a newer period wins even when the older period is official", () => {
  assert.equal(mergeDashboardCompany(company("2025 FY", "SEC verified"), company("2026 Q1", "AkShare third-party")).fiscalPeriod, "2026 Q1");
});

test("official Q4 wins over third-party FY at the same fiscal-year boundary", () => {
  const merged = mergeDashboardCompany(
    company("2026 FY", "AkShare third-party"),
    company("2026 Q4", "SEC verified"),
  );
  assert.equal(merged.fiscalPeriod, "2026 Q4");
  assert.equal(merged.dataQuality, "SEC verified");
});

test("drops non-canonical placeholder periods from merged history", () => {
  const existing = company("2026 Q1", "AkShare third-party");
  existing.quarters = [
    { period: "26PQ", revenue: 1, grossProfit: 1, netProfit: 1, grossMargin: 1, operatingMargin: 1, expenseRatio: 1 },
  ];
  const incoming = company("2026 Q1", "SEC verified");
  incoming.quarters = [
    { period: "25Q4", revenue: 2, grossProfit: 2, netProfit: 2, grossMargin: 2, operatingMargin: 2, expenseRatio: 2 },
  ];
  assert.deepEqual(mergeDashboardCompany(existing, incoming).quarters.map((point) => point.period), ["25Q4"]);
});
