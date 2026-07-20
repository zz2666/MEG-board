import { NextResponse } from "next/server";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { buildCompanyCsv, buildCompanyMarkdown, exportFilename } from "@/lib/exports";
import { formatDashboardMoneyValue } from "@/lib/financial-format";

function normalizePeriod(value: string) {
  const compact = value.replace(/[\s_-]+/g, "").toUpperCase();
  return /^\d{2}(?:Q\d|FY)$/.test(compact) ? `20${compact}` : compact;
}

function companyForPeriod(company: NonNullable<Awaited<ReturnType<typeof getDashboardCompanies>>["companies"]>[number], period?: string) {
  if (!period || normalizePeriod(company.fiscalPeriod) === normalizePeriod(period)) return company;
  const quarter = company.quarters.find((item) => normalizePeriod(item.period) === normalizePeriod(period));
  if (!quarter) return company;
  const unit = company.metrics.find((metric) => metric.unit !== "%")?.unit ?? "RMB";
  const currency = unit === "USD" || unit === "HKD" ? unit : "RMB";
  return {
    ...company,
    fiscalPeriod: quarter.period,
    reportDate: "",
    quickNote: `${company.name} ${quarter.period} 历史趋势数据。该季度未保留完整财报字段。`,
    metrics: [
      { label: "总营收", shortLabel: "Revenue", value: quarter.revenue, displayValue: formatDashboardMoneyValue(quarter.revenue, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", rank: "趋势" },
      { label: "毛利润", shortLabel: "Gross Profit", value: quarter.grossProfit, displayValue: formatDashboardMoneyValue(quarter.grossProfit, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", rank: "趋势" },
      { label: "毛利率", shortLabel: "Gross Margin", value: quarter.grossMargin, displayValue: quarter.grossMargin.toFixed(1) + "%", unit: "%", yoy: 0, qoq: 0, source: "历史趋势结构化点", rank: "趋势" },
      { label: "归母净利润", shortLabel: "Net Income", value: quarter.netProfit, displayValue: formatDashboardMoneyValue(quarter.netProfit, currency), unit: currency, yoy: 0, qoq: 0, source: "历史趋势结构化点", rank: "趋势" },
    ],
    segments: [],
  };
}

export async function GET(request: Request, context: { params: Promise<{ companyId: string; format: string }> }) {
  const { companyId, format } = await context.params;
  if (format !== "markdown" && format !== "csv") {
    return NextResponse.json({ error: "仅支持 markdown 和 csv 导出。" }, { status: 400 });
  }
  const dashboard = await getDashboardCompanies();
  const company = dashboard.companies.find((item) => item?.id === companyId);
  if (!company) return NextResponse.json({ error: "公司不存在。" }, { status: 404 });
  const exportCompany = companyForPeriod(company, new URL(request.url).searchParams.get("period") ?? undefined);
  const isCsv = format === "csv";
  const body = isCsv ? buildCompanyCsv(exportCompany) : buildCompanyMarkdown(exportCompany);
  const filename = exportFilename(exportCompany, isCsv ? "csv" : "md");
  return new NextResponse(body, {
    headers: {
      "Content-Type": isCsv ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8",
      "Content-Disposition": 'attachment; filename="' + filename + '"',
      "Cache-Control": "no-store",
    },
  });
}
