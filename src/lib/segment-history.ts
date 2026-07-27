import { compareFiscalPeriods, parseFiscalPeriod, previousFiscalQuarter } from "@/lib/period";

type HistoryPoint = { periodLabel: string; revenue: number };

function shortPeriod(value: string) {
  const period = parseFiscalPeriod(value);
  return `${String(period.fiscalYear).slice(2)}${period.fiscalQuarter}`;
}

function priorYearPeriod(value: string) {
  const period = parseFiscalPeriod(value);
  return `${period.fiscalYear - 1} ${period.fiscalQuarter}`;
}

function baseValue(current: number, change: number | null | undefined) {
  if (change === null || change === undefined || change <= -100) return null;
  return current / (1 + change / 100);
}

export function buildSegmentHistory(params: {
  currentPeriod: string;
  currentRevenue: number;
  yoy?: number | null;
  qoq?: number | null;
  reported?: HistoryPoint[];
}) {
  const reported = (params.reported ?? []).filter(
    (point) => Number.isFinite(point.revenue) && point.revenue >= 0,
  );
  const points = new Map<string, HistoryPoint>();
  for (const point of reported) points.set(parseFiscalPeriod(point.periodLabel).periodKey, point);

  let basis: "reported" | "derived" = reported.length > 1 ? "reported" : "derived";
  if (reported.length <= 1) {
    const priorYear = baseValue(params.currentRevenue, params.yoy);
    if (priorYear !== null) {
      const periodLabel = priorYearPeriod(params.currentPeriod);
      points.set(parseFiscalPeriod(periodLabel).periodKey, { periodLabel, revenue: priorYear });
    }
    const previousQuarter = baseValue(params.currentRevenue, params.qoq);
    if (previousQuarter !== null) {
      const periodLabel = previousFiscalQuarter(params.currentPeriod).periodLabel;
      points.set(parseFiscalPeriod(periodLabel).periodKey, { periodLabel, revenue: previousQuarter });
    }
  }

  points.set(parseFiscalPeriod(params.currentPeriod).periodKey, {
    periodLabel: params.currentPeriod,
    revenue: params.currentRevenue,
  });
  const ordered = [...points.values()].sort((first, second) =>
    compareFiscalPeriods(first.periodLabel, second.periodLabel),
  );
  if (ordered.length === 1) basis = "reported";

  return {
    values: ordered.map((point) => Number(point.revenue.toFixed(4))),
    periods: ordered.map((point) => shortPeriod(point.periodLabel)),
    basis,
  };
}
