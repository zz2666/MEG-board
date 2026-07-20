import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { shouldUseDatabase } from "@/lib/job-monitor";
import { getDashboardCompanies } from "@/lib/dashboard-data";
import { dataGapReasonLabels } from "@/lib/data-availability";

const decisions = ["APPROVED", "CORRECTED", "REJECTED"] as const;

export async function GET() {
  if (!shouldUseDatabase()) {
    const dashboard = await getDashboardCompanies();
    return NextResponse.json({
      mode: "snapshot",
      databaseRequired: true,
      issues: dashboard.companies.flatMap((company) =>
        (company.dataGaps ?? []).map((gap) => ({
          id: `snapshot:${company.id}:${gap.field}`,
          field: gap.field,
          label: gap.label,
          reason: gap.reason,
          reasonLabel: dataGapReasonLabels[gap.reason],
          status: "OPEN",
          details: gap.details,
          company: { id: company.id, name: company.name, ticker: company.ticker },
          report: { id: null, periodLabel: company.fiscalPeriod, status: company.status, sourceUrl: company.sourceUrl, isHumanReviewed: false },
          readOnly: true,
        })),
      ),
    });
  }
  const issues = await prisma.dataIssue.findMany({
    where: { status: "OPEN" },
    orderBy: { detectedAt: "desc" },
    take: 100,
    include: {
      company: { select: { id: true, name: true, ticker: true } },
      report: {
        select: { id: true, periodLabel: true, status: true, sourceUrl: true, isHumanReviewed: true },
      },
    },
  });
  return NextResponse.json({ mode: "sql", issues });
}

export async function POST(request: NextRequest) {
  if (!shouldUseDatabase()) {
    return NextResponse.json({ error: "人工校验写入需要 PostgreSQL。" }, { status: 503 });
  }
  const body = (await request.json()) as {
    issueId?: string;
    reviewer?: string;
    decision?: (typeof decisions)[number];
    note?: string;
    changes?: unknown;
    acceptMissing?: boolean;
  };
  if (!body.issueId || !body.reviewer?.trim() || !body.decision || !decisions.includes(body.decision)) {
    return NextResponse.json({ error: "issueId、reviewer 和有效 decision 为必填。" }, { status: 400 });
  }
  const issue = await prisma.dataIssue.findUnique({ where: { id: body.issueId } });
  if (!issue?.reportId) {
    return NextResponse.json({ error: "该问题尚未关联财报，需先完成来源解析。" }, { status: 422 });
  }
  const result = await prisma.$transaction(async (tx) => {
    const review = await tx.reviewRecord.create({
      data: {
        reportId: issue.reportId!,
        dataIssueId: issue.id,
        reviewer: body.reviewer!.trim(),
        decision: body.decision!,
        note: body.note?.trim(),
        changes: body.changes === undefined ? undefined : (body.changes as object),
      },
    });
    const resolved = body.decision !== "REJECTED";
    await tx.dataIssue.update({
      where: { id: issue.id },
      data: resolved
        ? {
            status: body.acceptMissing ? "ACCEPTED_MISSING" : "RESOLVED",
            resolvedAt: new Date(),
            resolutionNote: body.note?.trim() || `${body.decision} by ${body.reviewer}`,
          }
        : { details: body.note?.trim() || issue.details },
    });
    if (resolved) {
      await tx.earningsReport.update({
        where: { id: issue.reportId! },
        data: { isHumanReviewed: true, status: "PUBLISHED" },
      });
    }
    return review;
  });
  return NextResponse.json({ review: result });
}
