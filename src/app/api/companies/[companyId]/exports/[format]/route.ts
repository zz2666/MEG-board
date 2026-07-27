import { NextResponse } from "next/server";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { buildCompanyCsv, buildCompanyMarkdown, exportFilename } from "@/lib/exports";
import { companyForPeriod } from "@/lib/historical-company";

export async function GET(request: Request, context: { params: Promise<{ companyId: string; format: string }> }) {
  const { companyId, format } = await context.params;
  if (format !== "markdown" && format !== "csv") {
    return NextResponse.json({ error: "仅支持 markdown 和 csv 导出。" }, { status: 400 });
  }
  const dashboard = await getDashboardCompanies();
  const company = dashboard.companies.find((item) => item?.id === companyId);
  if (!company) return NextResponse.json({ error: "公司不存在。" }, { status: 404 });
  const exportCompany = companyForPeriod(company, new URL(request.url).searchParams.get("period") ?? undefined);
  if (!exportCompany) return NextResponse.json({ error: "财报期次不存在。" }, { status: 404 });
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
