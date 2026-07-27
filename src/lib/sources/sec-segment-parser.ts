import type { ParsedBusinessSegment } from "@/lib/sources/types";
import { extractNumbers, normalizeLabel, numberFromToken, rowText } from "@/lib/sources/profile-utils";
import { parseFiscalPeriod } from "@/lib/period";

type SegmentSpec = { name: string; labels: string[]; driver: string };
type SegmentProfile = {
  specs: SegmentSpec[];
  mode: "same-row" | "following-revenue-row";
  currentIndex: number;
  priorIndex: number;
};

const profiles: Record<string, SegmentProfile> = {
  alphabet: {
    mode: "same-row", currentIndex: 1, priorIndex: 0,
    specs: [
      { name: "Google Services", labels: ["Google Services total", "Google Services"], driver: "搜索、YouTube 与网络广告仍是主体收入来源。" },
      { name: "Google Cloud", labels: ["Google Cloud"], driver: "云业务受企业 AI 基础设施需求驱动。" },
      { name: "Other Bets", labels: ["Other Bets"], driver: "前沿项目仍处于投入和商业化验证阶段。" },
    ],
  },
  meta: {
    mode: "same-row", currentIndex: 0, priorIndex: 1,
    specs: [
      { name: "Family of Apps", labels: ["Family of Apps"], driver: "社交与广告生态是集团主要收入来源。" },
      { name: "Reality Labs", labels: ["Reality Labs"], driver: "硬件与元宇宙投入仍带来分部亏损压力。" },
    ],
  },
  apple: {
    mode: "same-row", currentIndex: 0, priorIndex: 1,
    specs: [
      { name: "iPhone", labels: ["iPhone"], driver: "iPhone 仍是最大的单一产品收入来源。" },
      { name: "Mac", labels: ["Mac"], driver: "Mac 产品周期与设备换机需求决定季度波动。" },
      { name: "iPad", labels: ["iPad"], driver: "iPad 受产品更新节奏影响。" },
      { name: "Wearables, Home and Accessories", labels: ["Wearables, Home and Accessories", "Wearables, Home, and Accessories"], driver: "可穿戴、家居和配件收入跟随设备生态变化。" },
      { name: "Services", labels: ["Services"], driver: "服务业务提供相对稳定的高毛利收入。" },
    ],
  },
  microsoft: {
    mode: "following-revenue-row", currentIndex: 0, priorIndex: 1,
    specs: [
      { name: "Productivity and Business Processes", labels: ["Productivity and Business Processes"], driver: "Office、LinkedIn 与 Dynamics 受企业软件需求驱动。" },
      { name: "Intelligent Cloud", labels: ["Intelligent Cloud"], driver: "Azure 与云服务是 AI 基础设施增长核心。" },
      { name: "More Personal Computing", labels: ["More Personal Computing"], driver: "Windows、游戏和搜索广告受消费与设备周期影响。" },
    ],
  },
};

function rows(html: string) {
  return [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)].map((match) => match[0]);
}

function rowValues(row: string) {
  const cells = [...row.matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)];
  if (!cells.length) {
    const text = rowText(row).replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]+);/gi, " ");
    return extractNumbers(text).map((value) => value / 1000);
  }
  return cells.flatMap((cell) => {
    const text = rowText(cell[1]).replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]+);/gi, " ");
    const value = numberFromToken(text);
    return value === null ? [] : [value / 1000];
  });
}

function sameRowCandidates(htmlRows: string[], labels: string[], currentIndex: number, priorIndex: number) {
  return htmlRows.flatMap((row) => {
    const text = rowText(row);
    const normalized = normalizeLabel(text);
    if (text.includes("%") || !labels.some((label) => normalized.includes(normalizeLabel(label)))) return [];
    const values = rowValues(row);
    const current = values[currentIndex];
    const prior = values[priorIndex];
    return current !== undefined && prior !== undefined && current >= 0 ? [{ current, prior }] : [];
  });
}

function followingRevenueCandidates(htmlRows: string[], labels: string[], currentIndex: number, priorIndex: number) {
  const candidates: Array<{ current: number; prior: number }> = [];
  htmlRows.forEach((row, index) => {
    const normalized = normalizeLabel(rowText(row));
    if (!labels.some((label) => normalized.includes(normalizeLabel(label)))) return;
    for (const next of htmlRows.slice(index + 1, index + 4)) {
      const nextText = normalizeLabel(rowText(next));
      if (!nextText.startsWith("revenue")) continue;
      const values = rowValues(next);
      const current = values[currentIndex];
      const prior = values[priorIndex];
      if (current !== undefined && prior !== undefined && current >= 0) candidates.push({ current, prior });
      break;
    }
  });
  return candidates;
}

function segmentValues(htmlRows: string[], profile: SegmentProfile, spec: SegmentSpec, totalRevenue: number) {
  const candidates = profile.mode === "same-row"
    ? sameRowCandidates(htmlRows, spec.labels, profile.currentIndex, profile.priorIndex)
    : followingRevenueCandidates(htmlRows, spec.labels, profile.currentIndex, profile.priorIndex);
  return candidates
    .filter((candidate) => candidate.current <= totalRevenue * 1.02)
    .sort((first, second) => second.current - first.current)[0] ?? null;
}

export function parseSecFilingSegments(params: {
  companyId: string;
  html: string;
  revenue: number;
  sourceUrl: string;
  periodLabel: string;
}): ParsedBusinessSegment[] {
  const profile = profiles[params.companyId];
  if (!profile?.specs.length || !params.html) return [];
  const htmlRows = rows(params.html);
  const period = parseFiscalPeriod(params.periodLabel);
  const priorPeriod = `${period.fiscalYear - 1} ${period.fiscalQuarter}`;
  const segments = profile.specs.flatMap((spec) => {
    const values = segmentValues(htmlRows, profile, spec, params.revenue);
    if (!values) return [];
    return [{
      name: spec.name,
      revenue: values.current,
      revenueUnit: "USD bn" as const,
      share: params.revenue > 0 ? Number(((values.current / params.revenue) * 100).toFixed(1)) : null,
      yoy: values.prior === 0 ? null : Number((((values.current - values.prior) / Math.abs(values.prior)) * 100).toFixed(1)),
      qoq: null,
      driver: spec.driver,
      confidence: 0.9,
      history: [
        { periodLabel: priorPeriod, revenue: values.prior },
        { periodLabel: params.periodLabel, revenue: values.current },
      ],
    }];
  });
  const segmentTotal = segments.reduce((sum, segment) => sum + (segment.revenue ?? 0), 0);
  if (segments.length !== profile.specs.length || segmentTotal < params.revenue * 0.8 || segmentTotal > params.revenue * 1.02) {
    return [];
  }
  return segments;
}
