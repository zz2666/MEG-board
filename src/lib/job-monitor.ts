import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getCompanyConfig } from "@/lib/sources/company-config";
import type { CompanySourceConfig } from "@/lib/sources/types";
import { upsertTrackedCompany } from "@/lib/sources/persist";

export function shouldUseDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  return Boolean(databaseUrl && !databaseUrl.includes("localhost:5432"));
}

type JobResult = {
  status: string;
  error?: string;
  failureStage?: string;
  jobEvents?: unknown;
};

export async function beginRefreshJob(config: CompanySourceConfig, retryJobId?: string) {
  if (!shouldUseDatabase()) return null;
  const company = await upsertTrackedCompany(prisma, config);
  const payload = { companyConfigId: config.id, parserProfile: config.parserProfile ?? null };
  if (retryJobId) {
    const existing = await prisma.processingJob.update({
      where: { id: retryJobId },
      data: {
        companyId: company.id,
        type: "REFRESH_EARNINGS",
        status: "RUNNING",
        attempts: { increment: 1 },
        error: null,
        payload,
        startedAt: new Date(),
        finishedAt: null,
        nextRetryAt: null,
        lastHeartbeatAt: new Date(),
      },
    });
    return existing.id;
  }
  const job = await prisma.processingJob.create({
    data: {
      companyId: company.id,
      type: "REFRESH_EARNINGS",
      status: "RUNNING",
      attempts: 1,
      maxAttempts: 3,
      payload,
      startedAt: new Date(),
      lastHeartbeatAt: new Date(),
    },
  });
  return job.id;
}

export async function finishRefreshJob(jobId: string | null, result: JobResult) {
  if (!jobId || !shouldUseDatabase()) return;
  const status = result.status === "published" ? "SUCCEEDED" : result.status === "skipped" ? "SKIPPED" : "FAILED";
  await prisma.processingJob.update({
    where: { id: jobId },
    data: {
      status,
      error: result.error ?? null,
      payload: {
        resultStatus: result.status,
        failureStage: result.failureStage ?? null,
        jobEvents: result.jobEvents ?? [],
      },
      finishedAt: new Date(),
      lastHeartbeatAt: new Date(),
      nextRetryAt: status === "FAILED" ? new Date(Date.now() + 15 * 60 * 1000) : null,
    },
  });
}

export async function findConfigForJob(job: { companyId: string | null; payload: unknown }) {
  const payload = job.payload && typeof job.payload === "object" ? (job.payload as { companyConfigId?: string }) : {};
  if (payload.companyConfigId) return getCompanyConfig(payload.companyConfigId);
  if (!job.companyId) return null;
  const company = await prisma.company.findUnique({ where: { id: job.companyId } });
  if (!company) return null;
  const configs = (await import("@/lib/sources/company-config")).trackedCompanyConfigs;
  return configs.find((config) => config.ticker === company.ticker || config.secCik === company.secCik || config.hkexCode === company.hkexCode) ?? null;
}

export async function syncDataIssue(params: {
  companyId: string;
  reportId?: string;
  field: string;
  label: string;
  reason: "SOURCE_NOT_FOUND" | "SOURCE_FETCH_FAILED" | "PARSER_NOT_CONFIGURED" | "PARSER_FAILED" | "NOT_DISCLOSED" | "NOT_APPLICABLE" | "LOW_CONFIDENCE" | "AWAITING_REVIEW" | "MARKET_DATA_UNAVAILABLE";
  details?: string;
}) {
  if (!shouldUseDatabase()) return;
  const existing = await prisma.dataIssue.findFirst({
    where: { companyId: params.companyId, reportId: params.reportId ?? null, field: params.field, status: "OPEN" },
  });
  if (existing) {
    await prisma.dataIssue.update({ where: { id: existing.id }, data: { details: params.details, reason: params.reason } });
    return existing.id;
  }
  const item = await prisma.dataIssue.create({ data: { ...params } });
  return item.id;
}

export async function resolveDataIssuesForField(
  tx: Prisma.TransactionClient,
  reportId: string,
  field: string,
  note?: string,
) {
  await tx.dataIssue.updateMany({
    where: { reportId, field, status: "OPEN" },
    data: { status: "RESOLVED", resolvedAt: new Date(), resolutionNote: note ?? "结构化数据已更新。" },
  });
}
