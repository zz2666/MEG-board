import { NextResponse } from "next/server";
import { recordToView } from "@/lib/earnings-calls/store";
import { refreshEarningsCall } from "@/lib/earnings-calls/service";

type RefreshRequest = { periodLabel?: string };

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  if (process.env.EARNINGS_CALLS_ENABLED === "false") {
    return NextResponse.json({ error: "Earnings calls are disabled" }, { status: 404 });
  }
  try {
    const { companyId } = await params;
    const body = (await request.json()) as RefreshRequest;
    const periodLabel = body.periodLabel?.trim();
    if (!periodLabel) return NextResponse.json({ error: "periodLabel is required" }, { status: 400 });
    const call = await refreshEarningsCall(companyId, periodLabel);
    return NextResponse.json({
      status: call.status,
      message:
        call.status === "published"
          ? "电话会逐字稿和中文摘要已更新。"
          : "逐字稿已保存；未配置模型，当前为待校验抽取稿。",
      call: recordToView(call),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Earnings call refresh failed";
    const status = message.startsWith("Company not found") ? 404 : message.startsWith("No verified") ? 404 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
