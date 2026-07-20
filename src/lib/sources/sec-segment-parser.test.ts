import test from "node:test";
import assert from "node:assert/strict";
import { parseSecFilingSegments } from "@/lib/sources/sec-segment-parser";

test("SEC filing table parser extracts tagged segment amounts", () => {
  const segments = parseSecFilingSegments({
    companyId: "alphabet",
    html: "<table><tr><td>Google Services</td><td>$ 90,236</td></tr><tr><td>Google Cloud</td><td>$ 12,260</td></tr><tr><td>Other Bets</td><td>$ 450</td></tr></table>",
    revenue: 102.9,
    sourceUrl: "https://www.sec.gov/example",
  });
  assert.equal(segments.length, 3);
  assert.equal(segments[0].revenue, 90.236);
  assert.equal(segments[1].revenue, 12.26);
  assert.equal(segments[0].share, 87.7);
});
