import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { refreshCompanyEarnings } from "@/lib/earnings-refresh";
import { findConfigForJob, shouldUseDatabase } from "@/lib/job-monitor";

export async function POST(_: Request, context: { params: Promise<{ jobId: string }> }) {
  if (!shouldUseDatabase()) {
    return NextResponse.json({ error: "失败重跑需要 PostgreSQL 持久化任务。" }, { status: 503 });
  }
  const { jobId } = await context.params;
  const job = await prisma.processingJob.findUnique({ where: { id: jobId } });
  if (!job) return NextResponse.json({ error: "任务不存在。" }, { status: 404 });
  if (job.status !== "FAILED" && job.status !== "SKIPPED") {
    return NextResponse.json({ error: "只有失败或跳过的任务可以重跑。" }, { status: 409 });
  }
  if (job.attempts >= job.maxAttempts) {
    return NextResponse.json({ error: `已达到最大重试次数 ${job.maxAttempts}。` }, { status: 409 });
  }
  const config = await findConfigForJob(job);
  if (!config) return NextResponse.json({ error: "任务无法映射到跟踪公司配置。" }, { status: 422 });

  const claimed = await prisma.processingJob.updateMany({
    where: { id: job.id, status: { in: ["FAILED", "SKIPPED"] } },
    data: { status: "QUEUED", nextRetryAt: null },
  });
  if (!claimed.count) return NextResponse.json({ error: "任务已被其他请求领取。" }, { status: 409 });

  const result = await refreshCompanyEarnings(config.id, {
    persist: true,
    snapshot: false,
    checkLatest: true,
    monitorJobId: job.id,
  });
  return NextResponse.json({ jobId: job.id, result });
}
