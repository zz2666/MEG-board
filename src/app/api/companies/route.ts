import { NextResponse } from "next/server";
import { getDashboardCompanies } from "@/lib/dashboard-data";

export async function GET() {
  return NextResponse.json(await getDashboardCompanies());
}

export async function HEAD() {
  return NextResponse.json({ fetchedAt: new Date().toISOString() });
}
