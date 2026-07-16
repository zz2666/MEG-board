import { NextResponse } from "next/server";
import { extractTranscriptBytes, fetchTranscriptUrl } from "@/lib/earnings-calls/providers";
import { importEarningsCallMaterial } from "@/lib/earnings-calls/service";
import { recordToView } from "@/lib/earnings-calls/store";
import type { EarningsCallSource } from "@/lib/earnings-calls/types";
import { getCompanyConfig } from "@/lib/sources/company-config";

type ImportValues = {
  periodLabel?: string;
  title?: string;
  heldAt?: string;
  sourceUrl?: string;
  materialType?: "transcript" | "prepared-remarks";
  transcript?: string;
  file?: File;
};

function manualImportEnabled() {
  return process.env.ENABLE_MANUAL_CALL_IMPORT === "true" || process.env.NODE_ENV !== "production";
}

async function requestValues(request: Request): Promise<ImportValues> {
  if (request.headers.get("content-type")?.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    return {
      periodLabel: form.get("periodLabel")?.toString(),
      title: form.get("title")?.toString(),
      heldAt: form.get("heldAt")?.toString(),
      sourceUrl: form.get("sourceUrl")?.toString(),
      materialType: form.get("materialType") === "prepared-remarks" ? "prepared-remarks" : "transcript",
      transcript: form.get("transcript")?.toString(),
      file: file instanceof File && file.size ? file : undefined,
    };
  }
  return (await request.json()) as ImportValues;
}

function sourceFor(values: ImportValues, irUrl?: string): EarningsCallSource {
  const materialType = values.materialType === "prepared-remarks" ? "prepared-remarks" : "transcript";
  let official = false;
  if (values.sourceUrl && irUrl) {
    try {
      official = new URL(values.sourceUrl).hostname === new URL(irUrl).hostname;
    } catch {
      official = false;
    }
  }
  return official
    ? {
        provider: "official-ir",
        label:
          materialType === "prepared-remarks"
            ? "Official prepared remarks / meeting minutes (not verbatim)"
            : "Official investor relations transcript",
        url: values.sourceUrl,
        quality: "official",
        usageRights: "full-text",
        materialType,
        verbatim: materialType === "transcript",
        verification: materialType === "transcript" ? "official-verbatim" : "official-non-verbatim",
      }
    : {
        provider: "manual",
        label: values.file?.name || (materialType === "transcript" ? "Manually imported transcript" : "Manually imported call material"),
        url: values.sourceUrl,
        quality: "manual",
        usageRights: "user-provided",
        materialType,
        verbatim: materialType === "transcript",
        verification: "user-provided",
      };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string }> },
) {
  if (!manualImportEnabled()) {
    return NextResponse.json({ error: "Manual earnings call import is disabled" }, { status: 403 });
  }
  try {
    const { companyId } = await params;
    const config = getCompanyConfig(companyId);
    if (!config) return NextResponse.json({ error: `Company not found: ${companyId}` }, { status: 404 });
    const values = await requestValues(request);
    if (!values.periodLabel?.trim()) {
      return NextResponse.json({ error: "periodLabel is required" }, { status: 400 });
    }
    let rawText = values.transcript?.trim() ?? "";
    if (values.file) {
      rawText = await extractTranscriptBytes(
        Buffer.from(await values.file.arrayBuffer()),
        values.file.name,
        values.file.type,
      );
    } else if (!rawText && values.sourceUrl) {
      rawText = await fetchTranscriptUrl(values.sourceUrl);
    }
    if (!rawText) {
      return NextResponse.json({ error: "Provide transcript text, a file, or a source URL" }, { status: 400 });
    }
    const call = await importEarningsCallMaterial({
      companyId,
      periodLabel: values.periodLabel,
      title: values.title,
      heldAt: values.heldAt,
      sourceUrl: values.sourceUrl,
      rawText,
      source: sourceFor(values, config.irUrl),
    });
    return NextResponse.json(
      {
        status: call.status,
        message: call.status === "published" ? "电话会已导入并生成摘要。" : "电话会已导入，摘要待校验。",
        call: recordToView(call),
      },
      { status: 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Earnings call import failed";
    const status = /required|must contain|exceeds|Unsupported/.test(message) ? 400 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}
