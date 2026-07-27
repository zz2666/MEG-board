import assert from "node:assert/strict";
import test from "node:test";
import { buildSegmentHistory } from "./segment-history";

test("uses reported segment history in fiscal-period order", () => {
  const history = buildSegmentHistory({
    currentPeriod: "2026 Q2",
    currentRevenue: 120,
    yoy: 20,
    qoq: 10,
    reported: [
      { periodLabel: "2026 Q2", revenue: 120 },
      { periodLabel: "2025 Q2", revenue: 96 },
      { periodLabel: "2026 Q1", revenue: 108 },
    ],
  });

  assert.deepEqual(history.periods, ["25Q2", "26Q1", "26Q2"]);
  assert.deepEqual(history.values, [96, 108, 120]);
  assert.equal(history.basis, "reported");
});

test("derives comparison bases only from disclosed growth rates", () => {
  const history = buildSegmentHistory({
    currentPeriod: "2026 Q1",
    currentRevenue: 120,
    yoy: 20,
    qoq: 50,
  });

  assert.deepEqual(history.periods, ["25Q1", "25Q4", "26Q1"]);
  assert.deepEqual(history.values, [100, 80, 120]);
  assert.equal(history.basis, "derived");
});

test("does not fabricate segment history when growth rates are unavailable", () => {
  const history = buildSegmentHistory({ currentPeriod: "2026 Q1", currentRevenue: 42 });

  assert.deepEqual(history.periods, ["26Q1"]);
  assert.deepEqual(history.values, [42]);
  assert.equal(history.basis, "reported");
});
