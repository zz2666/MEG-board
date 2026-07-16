import { NextResponse } from "next/server";
import { getEarningsCallById } from "@/lib/earnings-calls/store";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ callId: string }> },
) {
  const { callId } = await params;
  const call = await getEarningsCallById(callId);
  if (!call) return NextResponse.json({ error: `Earnings call not found: ${callId}` }, { status: 404 });

  const allowFullThirdParty = process.env.ALLOW_THIRD_PARTY_TRANSCRIPT_DISPLAY === "true";
  const limited = call.source.usageRights === "internal-summary-only" && !allowFullThirdParty;
  const citedTurnIds = new Set(Object.values(call.note.sourceMap ?? {}).flat());
  const turns = limited ? call.transcript.filter((turn) => citedTurnIds.has(turn.id)) : call.transcript;

  return NextResponse.json({
    callId,
    title: call.title,
    source: call.source,
    limited,
    turns,
  });
}
