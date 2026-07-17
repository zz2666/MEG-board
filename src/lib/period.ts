export type FiscalQuarter = "Q1" | "Q2" | "Q3" | "Q4" | "FY";

export type FiscalPeriod = {
  fiscalYear: number;
  fiscalQuarter: FiscalQuarter;
  periodLabel: string;
  periodKey: string;
};

const quarterRank: Record<FiscalQuarter, number> = { Q1: 1, Q2: 2, Q3: 3, Q4: 4, FY: 5 };

export function parseFiscalPeriod(value: string): FiscalPeriod {
  const normalized = value.trim().toUpperCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const yearFirst = normalized.match(/^(20\d{2})\s*(Q[1-4]|FY)$/);
  const quarterFirst = normalized.match(/^(Q[1-4]|FY)\s*(20\d{2})$/);
  const fiscalYear = Number(yearFirst?.[1] ?? quarterFirst?.[2]);
  const fiscalQuarter = (yearFirst?.[2] ?? quarterFirst?.[1]) as FiscalQuarter | undefined;
  if (!fiscalYear || !fiscalQuarter) throw new Error("Unsupported fiscal period: " + value);
  return {
    fiscalYear,
    fiscalQuarter,
    periodLabel: fiscalYear + " " + fiscalQuarter,
    periodKey: String(fiscalYear) + fiscalQuarter,
  };
}

export function fiscalPeriodFromParts(fiscalYear: number, fiscalQuarter: string) {
  return parseFiscalPeriod(fiscalYear + " " + fiscalQuarter);
}

export function compareFiscalPeriods(first: string, second: string) {
  const a = parseFiscalPeriod(first);
  const b = parseFiscalPeriod(second);
  return a.fiscalYear - b.fiscalYear || quarterRank[a.fiscalQuarter] - quarterRank[b.fiscalQuarter];
}

export function sameFiscalPeriod(first?: string, second?: string) {
  if (!first || !second) return false;
  try {
    return parseFiscalPeriod(first).periodKey === parseFiscalPeriod(second).periodKey;
  } catch {
    return false;
  }
}

/** Q4 and FY end on the same fiscal-year boundary, even though their durations differ. */
export function sameFiscalReportingBoundary(first?: string, second?: string) {
  if (!first || !second) return false;
  try {
    const a = parseFiscalPeriod(first);
    const b = parseFiscalPeriod(second);
    if (a.fiscalYear !== b.fiscalYear) return false;
    if (a.fiscalQuarter === b.fiscalQuarter) return true;
    return [a.fiscalQuarter, b.fiscalQuarter].every((quarter) => quarter === "Q4" || quarter === "FY");
  } catch {
    return false;
  }
}

export function previousFiscalQuarter(value: string) {
  const current = parseFiscalPeriod(value);
  if (current.fiscalQuarter === "FY") return fiscalPeriodFromParts(current.fiscalYear, "Q4");
  const quarter = Number(current.fiscalQuarter.slice(1));
  return quarter === 1
    ? fiscalPeriodFromParts(current.fiscalYear - 1, "Q4")
    : fiscalPeriodFromParts(current.fiscalYear, `Q${quarter - 1}`);
}
