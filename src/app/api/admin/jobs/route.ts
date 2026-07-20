import { NextRequest, NextResponse } from "next/server";
import type { JobStatus, JobType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { shouldUseDatabase } from "@/lib/job-monitor";

export async function GET(request: NextRequest) {
  if (!shouldUseDatabase()) {
    return NextResponse.json({ mode: "snapshot", jobs: [], summary: {}, databaseRequired: true });
  }

  const status = request.nextUrl.searchParams.get("status") as JobStatus | null;
  const type = request.nextUrl.searchParams.get("type") as JobType | null;
  const companyId = request.nextUrl.searchParams.get("companyId");
  const where: Prisma.ProcessingJobWhereInput = {
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(companyId ? { companyId } : {}),
  };
  const [jobs, grouped] = await Promise.all([
    prisma.processingJob.findMany({ where, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.processingJob.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const companyIds = [...new Set(jobs.map((job) => job.companyId).filter((id): id is string => Boolean(id)))];
  const companies = companyIds.length
    ? await prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true, ticker: true } })
    : [];
  const companyMap = new Map(companies.map((company) => [company.id, company]));

  return NextResponse.json({
    mode: "sql",
    summary: Object.fromEntries(grouped.map((item) => [item.status, item._count._all])),
    jobs: jobs.map((job) => ({
      ...job,
      company: job.companyId ? companyMap.get(job.companyId) ?? null : null,
      canRetry: (job.status === "FAILED" || job.status === "SKIPPED") && job.attempts < job.maxAttempts,
    })),
  });
}
