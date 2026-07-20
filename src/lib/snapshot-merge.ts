import type { Company, QuarterPoint } from "@/lib/mock-data";
import { compareFiscalPeriods, sameFiscalReportingBoundary } from "@/lib/period";

function qualityRank(value: Company["dataQuality"]) {
  if (value === "SEC verified" || value === "Official verified") return 3;
  if (value === "AkShare third-party") return 2;
  return 1;
}

function hasComputedMarketReaction(value?: string) {
  return Boolean(value && !["待接入", "未配置", "需接入"].some((keyword) => value.includes(keyword)));
}

function quarterKey(point: QuarterPoint) {
  const match = point.period.match(/^(\d{2})(Q[1-4]|FY)$/i);
  return match ? `20${match[1]}${match[2].toUpperCase()}` : null;
}

function mergeQuarterHistory(first: QuarterPoint[], second: QuarterPoint[]) {
  const rows = new Map<string, QuarterPoint>();
  for (const point of first) {
    const key = quarterKey(point);
    if (key) rows.set(key, point);
  }
  for (const point of second) {
    const key = quarterKey(point);
    if (key) rows.set(key, point);
  }
  return [...rows.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-8)
    .map(([, point]) => point);
}

/** Prefer the newest fiscal period; at the same reporting boundary, official data always wins. */
export function mergeDashboardCompany(first: Company | undefined, second: Company): Company {
  if (!first) return second;
  let preferred = second;
  let fallback = first;
  try {
    const periodOrder = compareFiscalPeriods(second.fiscalPeriod, first.fiscalPeriod);
    const equivalentBoundary = sameFiscalReportingBoundary(second.fiscalPeriod, first.fiscalPeriod);
    if (
      (periodOrder < 0 && !equivalentBoundary) ||
      (equivalentBoundary && qualityRank(first.dataQuality) > qualityRank(second.dataQuality))
    ) {
      preferred = first;
      fallback = second;
    }
  } catch {
    if (qualityRank(first.dataQuality) > qualityRank(second.dataQuality)) {
      preferred = first;
      fallback = second;
    }
  }

  const reaction =
    sameFiscalReportingBoundary(preferred.fiscalPeriod, fallback.fiscalPeriod) &&
    hasComputedMarketReaction(fallback.shareReaction) &&
    !hasComputedMarketReaction(preferred.shareReaction)
      ? fallback.shareReaction
      : preferred.shareReaction;
  const structuredReaction =
    sameFiscalReportingBoundary(preferred.fiscalPeriod, fallback.fiscalPeriod) &&
    fallback.marketReaction?.status !== "unavailable" &&
    preferred.marketReaction?.status === "unavailable"
      ? fallback.marketReaction
      : preferred.marketReaction;

  return {
    ...preferred,
    shareReaction: reaction,
    marketReaction: structuredReaction,
    quarters: mergeQuarterHistory(fallback.quarters, preferred.quarters),
  };
}
