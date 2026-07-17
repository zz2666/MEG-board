import "dotenv/config";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readEarningsCallSnapshot } from "@/lib/earnings-calls/snapshot";
import { readEarningsSnapshot } from "@/lib/snapshot";
import { trackedCompanyConfigs } from "@/lib/sources/company-config";
import { hasPdfTextCompanyProfile } from "@/lib/sources/pdf-text-profile";
import { hasSec6kCompanyProfile } from "@/lib/sources/sec-6k-standard-profile";

const registeredProfiles = new Set([
  "netease-q1-2026",
  "baidu-q1-2026",
  "aeromexico-20f-2025",
  "sec-companyfacts-us-tech",
]);

function parserFamily(profile: string | undefined) {
  if (profile === "sec-companyfacts-us-tech") return "SEC CompanyFacts / 10-Q XBRL";
  if (profile === "sec-6k-standard") return "SEC 6-K Exhibit HTML";
  if (profile === "pdf-text-standard") return "Official PDF text parser";
  if (profile === "aeromexico-20f-2025") return "SEC 20-F / 6-K parser";
  if (profile?.includes("q1-2026")) return "Deterministic company profile";
  return "Source discovery only";
}

function parserRegistered(companyId: string, profile: string | undefined) {
  return (
    registeredProfiles.has(profile ?? "") ||
    (profile === "pdf-text-standard" && hasPdfTextCompanyProfile(companyId)) ||
    (profile === "sec-6k-standard" && hasSec6kCompanyProfile(companyId))
  );
}

async function main() {
  const [earnings, calls] = await Promise.all([readEarningsSnapshot(), readEarningsCallSnapshot()]);
  const rows = trackedCompanyConfigs.map((company) => {
    const financial = earnings?.companies.find((item) => item.id === company.id);
    const call = calls.calls
      .filter((item) => item.companyId === company.id)
      .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))[0];
    const officialPublished =
      financial?.dataQuality === "SEC verified" || financial?.dataQuality === "Official verified";
    return {
      id: company.id,
      name: company.name,
      provider: company.sourceProvider,
      family: parserFamily(company.parserProfile),
      parserStatus: officialPublished
        ? "validated"
        : parserRegistered(company.id, company.parserProfile)
          ? "registered-unverified"
          : "not-configured",
      financialPeriod: financial?.fiscalPeriod ?? "none",
      financialCoverage: officialPublished
        ? "official-published"
        : financial?.dataQuality === "AkShare third-party"
          ? "third-party-fallback"
          : "missing",
      segmentCoverage: financial?.segments.length ? `yes:${financial.segments.length}` : "no",
      earningsCall: call
        ? call.source.materialType === "prepared-remarks"
          ? "official-non-verbatim"
          : call.source.verification ?? "transcript"
        : company.officialEarningsCallReplayUrls?.length
          ? "official-media-only"
          : "missing",
    };
  });

  console.table(rows);
  const summary = {
    total: rows.length,
    officialPublished: rows.filter((item) => item.financialCoverage === "official-published").length,
    thirdPartyFallback: rows.filter((item) => item.financialCoverage === "third-party-fallback").length,
    parserValidated: rows.filter((item) => item.parserStatus === "validated").length,
    parserRegisteredUnverified: rows.filter((item) => item.parserStatus === "registered-unverified").length,
    earningsCallPublished: rows.filter((item) => !["missing", "official-media-only"].includes(item.earningsCall)).length,
    earningsCallMediaOnly: rows.filter((item) => item.earningsCall === "official-media-only").length,
  };
  console.log(JSON.stringify({ summary }));

  if (process.argv.includes("--write")) {
    const outputPath = path.join(process.cwd(), "data", "coverage-report.json");
    await fs.writeFile(outputPath, `${JSON.stringify({ generatedAt: new Date().toISOString(), summary, companies: rows }, null, 2)}\n`);
    console.log(`wrote ${outputPath}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
