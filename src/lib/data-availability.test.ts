import test from "node:test";
import assert from "node:assert/strict";
import { companies } from "@/lib/mock-data";
import { enrichCompanyDataAvailability, parseLegacyMarketReaction } from "@/lib/data-availability";

test("legacy market reaction is normalized into structured fields", () => {
  const reaction = parseLegacyMarketReaction("美股财报后首个交易日收盘 -1.2%，开盘 -0.2%（2026-05-04，基准为 2026-05-01 收盘）。");
  assert.equal(reaction.status, "estimated");
  assert.equal(reaction.closeChangePct, -1.2);
  assert.equal(reaction.openChangePct, -0.2);
  assert.equal(reaction.reactionDate, "2026-05-04");
  assert.equal(reaction.baselineDate, "2026-05-01");
});

test("missing market data and segments have separate reasons", () => {
  const company = enrichCompanyDataAvailability({
    ...companies[0],
    id: "alphabet",
    segments: [],
    shareReaction: "行情反应待接入实时行情源校验。",
  });
  assert.ok(company.dataGaps?.some((gap) => gap.field === "segments" && gap.reason === "PARSER_NOT_CONFIGURED"));
  const withReaction = enrichCompanyDataAvailability({
    ...companies[0],
    id: "apple",
    shareReaction: "美股财报后首个交易日收盘 -1.2%，开盘 -0.2%（2026-05-04，基准为 2026-05-01 收盘）。",
  });
  assert.ok(!withReaction.dataGaps?.some((gap) => gap.field === "marketReaction"));
});
