import { htmlToText } from "@/lib/sources/sec";
import type { ParsedBusinessSegment } from "@/lib/sources/types";

type SegmentSpec = { name: string; labels: string[]; driver: string };

const profile: Record<string, SegmentSpec[]> = {
  alphabet: [
    { name: "Google Services", labels: ["Google Services"], driver: "搜索、YouTube 与网络广告仍是主体收入来源。" },
    { name: "Google Cloud", labels: ["Google Cloud"], driver: "云业务受企业 AI 基础设施需求驱动。" },
    { name: "Other Bets", labels: ["Other Bets"], driver: "前沿项目仍处于投入和商业化验证阶段。" },
  ],
  meta: [
    { name: "Family of Apps", labels: ["Family of Apps"], driver: "社交与广告生态是集团主要收入来源。" },
    { name: "Reality Labs", labels: ["Reality Labs"], driver: "硬件与元宇宙投入仍带来分部亏损压力。" },
  ],
  apple: [
    { name: "iPhone", labels: ["iPhone"], driver: "iPhone 仍是最大的单一产品收入来源。" },
    { name: "Mac", labels: ["Mac"], driver: "Mac 产品周期与设备换机需求决定季度波动。" },
    { name: "iPad", labels: ["iPad"], driver: "iPad 受产品更新节奏影响。" },
    { name: "Wearables, Home and Accessories", labels: ["Wearables, Home and Accessories", "Wearables, Home, and Accessories"], driver: "可穿戴、家居和配件收入跟随设备生态变化。" },
    { name: "Services", labels: ["Services"], driver: "服务业务提供相对稳定的高毛利收入。" },
  ],
  microsoft: [
    { name: "Productivity and Business Processes", labels: ["Productivity and Business Processes"], driver: "Office、LinkedIn 与 Dynamics 受企业软件需求驱动。" },
    { name: "Intelligent Cloud", labels: ["Intelligent Cloud"], driver: "Azure 与云服务是 AI 基础设施增长核心。" },
    { name: "More Personal Computing", labels: ["More Personal Computing"], driver: "Windows、游戏和搜索广告受消费与设备周期影响。" },
  ],
};

function escapeRegex(value: string) {
  return value.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
}

function firstAmountAfter(text: string, label: string) {
  const index = text.search(new RegExp(escapeRegex(label), "i"));
  if (index < 0) return null;
  const window = text.slice(index + label.length, index + label.length + 650);
  const candidates = [...window.matchAll(/(\$)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(million|billion)?/gi)];
  const match = candidates.find((candidate) => {
    const raw = candidate[2];
    const value = Number.parseFloat(raw.replaceAll(",", ""));
    if (!candidate[1] && !candidate[3] && !raw.includes(",") && value >= 1990 && value <= 2100) return false;
    return Boolean(candidate[1] || candidate[3] || raw.includes(","));
  });
  if (!match) return null;
  const value = Number.parseFloat(match[2].replaceAll(",", ""));
  if (!Number.isFinite(value)) return null;
  return match[3]?.toLowerCase() === "million" || (match[2].includes(",") && value > 1000) ? value / 1000 : value;
}

export function parseSecFilingSegments(params: {
  companyId: string;
  html: string;
  revenue: number;
  sourceUrl: string;
}): ParsedBusinessSegment[] {
  const specs = profile[params.companyId];
  if (!specs?.length || !params.html) return [];
  const text = htmlToText(params.html);
  return specs.flatMap((spec) => {
    const revenue = spec.labels.map((label) => firstAmountAfter(text, label)).find((value): value is number => value !== null);
    if (revenue === undefined || revenue <= 0) return [];
    return [{
      name: spec.name,
      revenue,
      revenueUnit: "USD bn" as const,
      share: params.revenue > 0 ? Number(((revenue / params.revenue) * 100).toFixed(1)) : null,
      yoy: null,
      qoq: null,
      driver: spec.driver,
      confidence: 0.72,
    }];
  });
}
