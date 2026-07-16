import { NextResponse } from "next/server";
import { getLatestEarningsCall, recordToView } from "@/lib/earnings-calls/store";
import { getCompanyConfig } from "@/lib/sources/company-config";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  const { companyId } = await params;
  if (!getCompanyConfig(companyId)) {
    return NextResponse.json({ error: `Company not found: ${companyId}` }, { status: 404 });
  }
  const periodLabel = new URL(request.url).searchParams.get("periodLabel")?.trim() || undefined;
  const call = await getLatestEarningsCall(companyId, periodLabel);
  return NextResponse.json({
    fetchedAt: new Date().toISOString(),
    call: call ? recordToView(call) : null,
  });
}
