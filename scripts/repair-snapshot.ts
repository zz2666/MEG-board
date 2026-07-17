import { readEarningsSnapshot, writeEarningsSnapshot } from "@/lib/snapshot";
import { parseFiscalPeriod } from "@/lib/period";
import { getCompanyConfig } from "@/lib/sources/company-config";
import type { Company } from "@/lib/mock-data";

function hasMetric(company: Company, label: string) {
  return company.metrics.some((metric) => metric.label === label);
}

function repairCompany(company: Company): Company {
  const config = getCompanyConfig(company.id);
  const microsoftPeriodFix = company.id === "microsoft" && company.fiscalPeriod === "2025 Q3";
  const fiscalPeriod = microsoftPeriodFix ? "2026 Q3" : company.fiscalPeriod;
  const period = parseFiscalPeriod(fiscalPeriod);
  const replaceStalePeriod = (value: string) =>
    microsoftPeriodFix ? value.replace(/2025\s*Q3/g, "2026 Q3") : value;
  const dataQuality = company.dataQuality;
  const repaired = {
    ...company,
    fiscalPeriod,
    shareReaction: company.shareReaction.includes("待接入")
      ? "未配置实时行情源；需接入交易所/行情 API 后校验财报后首个交易窗口。"
      : company.shareReaction,
    quickNote: replaceStalePeriod(company.quickNote),
    highlights: company.highlights.map((item) =>
      !company.segments.length && item.includes("分部收入已按官方披露抽取")
        ? `${company.name} 当前来源只覆盖公司级核心指标，业务分部等待官方公告 parser。`
        : replaceStalePeriod(item),
    ),
    risks: company.risks.map((item) =>
      item.includes("市场反应和一致预期差异尚未接入实时行情源")
        ? "市场反应需要接入实时/历史行情源后校验。"
        : replaceStalePeriod(item),
    ),
    quarters: company.quarters.map((point) => ({
      ...point,
      period:
        microsoftPeriodFix && /^(\d{2})(Q[1-4]|FY)$/.test(point.period)
          ? `${String(Number(point.period.slice(0, 2)) + 1).padStart(2, "0")}${point.period.slice(2)}`
          : point.period,
      operatingMargin:
        hasMetric(company, "营业利润率") || point.operatingMargin !== 0 ? point.operatingMargin : null,
      expenseRatio: hasMetric(company, "费用率") || point.expenseRatio !== 0 ? point.expenseRatio : null,
    })),
    coverage: {
      periodKey: period.periodKey,
      financials:
        dataQuality === "SEC verified" || dataQuality === "Official verified"
          ? "official-published" as const
          : dataQuality === "AkShare third-party"
            ? "third-party-fallback" as const
            : "demo" as const,
      parser:
        dataQuality === "SEC verified" || dataQuality === "Official verified"
          ? "validated" as const
          : config?.parserProfile
            ? "registered-unverified" as const
            : "not-configured" as const,
      sourceProvider: config?.sourceProvider,
      parserProfile: config?.parserProfile,
      lastCheckedAt: company.verifiedAt,
    },
  };

  return repaired;
}

async function main() {
  const snapshot = await readEarningsSnapshot();
  if (!snapshot) {
    throw new Error("No data/earnings-snapshot.json found");
  }

  await writeEarningsSnapshot({
    ...snapshot,
    generatedAt: new Date().toISOString(),
    provenance: {
      ...snapshot.provenance,
      note:
        "Snapshot combines official verified parsers when available with AkShare/EastMoney third-party historical indicators for broader coverage. Missing operating margin, expense ratio, segment data, and market reaction are shown as unavailable instead of zero.",
    },
    companies: snapshot.companies.map(repairCompany),
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
