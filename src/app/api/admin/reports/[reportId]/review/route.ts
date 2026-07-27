import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { shouldUseDatabase } from "@/lib/job-monitor";

type MetricCorrection = { id?: string; normalized?: string; value: number; unit?: string; yoy?: number | null; qoq?: number | null };
type SegmentCorrection = { id?: string; name?: string; revenue?: number | null; share?: number | null; yoy?: number | null; qoq?: number | null; grossMargin?: number | null; driver?: string | null };

export async function GET(_: Request, context: { params: Promise<{ reportId: string }> }) {
  if (!shouldUseDatabase()) return NextResponse.json({ error: "人工校验详情需要 PostgreSQL。" }, { status: 503 });
  const { reportId } = await context.params;
  const report = await prisma.earningsReport.findUnique({
    where: { id: reportId },
    include: {
      company: { select: { id: true, name: true, ticker: true } },
      metrics: true,
      segments: true,
      marketReactionData: true,
      dataIssues: { where: { status: "OPEN" }, orderBy: { detectedAt: "desc" } },
      reviewRecords: { orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  if (!report) return NextResponse.json({ error: "财报不存在。" }, { status: 404 });
  return NextResponse.json({ report });
}

export async function POST(request: Request, context: { params: Promise<{ reportId: string }> }) {
  if (!shouldUseDatabase()) return NextResponse.json({ error: "人工校验写入需要 PostgreSQL。" }, { status: 503 });
  const { reportId } = await context.params;
  const body = (await request.json()) as {
    issueId?: string;
    reviewer?: string;
    decision?: "APPROVED" | "CORRECTED" | "REJECTED";
    note?: string;
    acceptMissing?: boolean;
    metrics?: MetricCorrection[];
    segments?: SegmentCorrection[];
    marketReaction?: {
      baselineDate?: string; reactionDate?: string; baselineClose?: number; reactionOpen?: number; reactionClose?: number;
      openChangePct?: number; closeChangePct?: number; currency?: string; provider?: string; methodology?: string; status?: string; sourceUrl?: string;
      eventSession?: string; baselineVolume?: number; reactionVolume?: number; volumeChangePct?: number; turnoverRate?: number;
      benchmarkLabel?: string; benchmarkChangePct?: number; excessReturnPct?: number;
    };
  };
  if (!body.reviewer?.trim() || !body.decision || !["APPROVED", "CORRECTED", "REJECTED"].includes(body.decision)) {
    return NextResponse.json({ error: "reviewer 和有效 decision 为必填。" }, { status: 400 });
  }
  const report = await prisma.earningsReport.findUnique({ where: { id: reportId }, include: { dataIssues: { where: { status: "OPEN" } } } });
  if (!report) return NextResponse.json({ error: "财报不存在。" }, { status: 404 });

  const result = await prisma.$transaction(async (tx) => {
    const changed: Record<string, unknown> = { metrics: [], segments: [], marketReaction: Boolean(body.marketReaction) };
    for (const correction of body.metrics ?? []) {
      if (!Number.isFinite(correction.value)) continue;
      const target = correction.id
        ? await tx.financialMetric.findFirst({ where: { id: correction.id, reportId } })
        : correction.normalized
          ? await tx.financialMetric.findFirst({ where: { reportId, normalized: correction.normalized } })
          : null;
      if (!target) continue;
      const updated = await tx.financialMetric.update({
        where: { id: target.id },
        data: {
          value: correction.value,
          unit: correction.unit ?? target.unit,
          yoy: correction.yoy === undefined ? target.yoy : correction.yoy,
          qoq: correction.qoq === undefined ? target.qoq : correction.qoq,
          isManual: true,
        },
      });
      (changed.metrics as unknown[]).push(updated.normalized);
    }
    for (const correction of body.segments ?? []) {
      const target = correction.id
        ? await tx.businessSegment.findFirst({ where: { id: correction.id, reportId } })
        : correction.name
          ? await tx.businessSegment.findFirst({ where: { reportId, name: correction.name } })
          : null;
      if (!target) continue;
      const updated = await tx.businessSegment.update({
        where: { id: target.id },
        data: {
          revenue: correction.revenue === undefined ? target.revenue : correction.revenue,
          share: correction.share === undefined ? target.share : correction.share,
          yoy: correction.yoy === undefined ? target.yoy : correction.yoy,
          qoq: correction.qoq === undefined ? target.qoq : correction.qoq,
          grossMargin: correction.grossMargin === undefined ? target.grossMargin : correction.grossMargin,
          driver: correction.driver === undefined ? target.driver : correction.driver,
          confidence: 1,
        },
      });
      (changed.segments as unknown[]).push(updated.name);
    }
    if (body.marketReaction) {
      await tx.marketReaction.upsert({
        where: { reportId },
        create: { reportId, ...body.marketReaction },
        update: body.marketReaction,
      });
    }
    const issue = body.issueId ? report.dataIssues.find((item) => item.id === body.issueId) : report.dataIssues[0];
    const resolved = body.decision !== "REJECTED";
    await tx.reviewRecord.create({
      data: {
        reportId,
        dataIssueId: issue?.id,
        reviewer: body.reviewer!.trim(),
        decision: body.decision!,
        note: body.note?.trim(),
        changes: changed as Prisma.InputJsonValue,
      },
    });
    if (issue && resolved) {
      await tx.dataIssue.update({
        where: { id: issue.id },
        data: {
          status: body.acceptMissing ? "ACCEPTED_MISSING" : "RESOLVED",
          resolvedAt: new Date(),
          resolutionNote: body.note?.trim() || `由 ${body.reviewer} 确认。`,
        },
      });
    }
    await tx.earningsReport.update({
      where: { id: reportId },
      data: {
        isHumanReviewed: resolved,
        status: resolved ? "PUBLISHED" : "NEEDS_REVIEW",
      },
    });
    return changed;
  });
  return NextResponse.json({ reportId, changed: result });
}
