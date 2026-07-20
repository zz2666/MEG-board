import { mapDbCompanyToDashboard, hasPublishedFinancials } from "@/lib/db-to-dashboard";
import { prisma } from "@/lib/db";
import { companies } from "@/lib/mock-data";
import { enrichCompanyDataAvailability } from "@/lib/data-availability";
import { readEarningsSnapshot } from "@/lib/snapshot";
import { fetchVerifiedNetEase } from "@/lib/sources/sec-netease";

function shouldUseDatabase() {
  const databaseUrl = process.env.DATABASE_URL;
  return Boolean(databaseUrl && !databaseUrl.includes("localhost:5432"));
}

async function fetchDbCompanies() {
  const rows = await prisma.company.findMany({
    where: { isTracked: true },
    include: {
      aiDevelopments: { orderBy: { publishedAt: "desc" }, take: 5 },
      reports: {
        where: { status: "PUBLISHED" },
        orderBy: [{ fiscalYear: "asc" }, { fiscalQuarter: "asc" }],
        include: {
          metrics: true,
          segments: true,
          marketReactionData: true,
          quickNotes: { orderBy: { version: "desc" }, take: 1 },
        },
      },
    },
  });
  return rows
    .filter(hasPublishedFinancials)
    .map(mapDbCompanyToDashboard)
    .filter((company): company is NonNullable<typeof company> => Boolean(company))
    .map(enrichCompanyDataAvailability);
}

export async function getDashboardCompanies() {
  if (shouldUseDatabase()) {
    try {
      const dbCompanies = await fetchDbCompanies();
      if (dbCompanies.length) {
        return {
          fetchedAt: new Date().toISOString(),
          provenance: {
            mode: "sql",
            verifiedCompanies: dbCompanies.map((company) => company?.id).filter(Boolean),
            note: "Dashboard data is loaded from PostgreSQL with field-level source and review metadata.",
          },
          companies: dbCompanies,
        };
      }
    } catch (error) {
      console.warn("DB company fetch failed; falling back to snapshot/live SEC/mock data", error);
    }
  }

  const snapshot = await readEarningsSnapshot();
  if (snapshot?.companies.length) {
    const snapshotCompanies = snapshot.companies.map(enrichCompanyDataAvailability);
    const officialPublished = snapshotCompanies.filter(
      (company) => company.dataQuality === "SEC verified" || company.dataQuality === "Official verified",
    );
    return {
      fetchedAt: snapshot.generatedAt,
      provenance: {
        ...snapshot.provenance,
        verifiedCompanies: officialPublished.map((company) => company.id),
        coverage: {
          officialPublished: officialPublished.length,
          thirdPartyFallback: snapshotCompanies.filter((company) => company.dataQuality === "AkShare third-party").length,
          total: snapshotCompanies.length,
        },
      },
      companies: snapshotCompanies,
    };
  }

  try {
    const netease = await fetchVerifiedNetEase();
    return {
      fetchedAt: new Date().toISOString(),
      provenance: { mode: "live-sec", verifiedCompanies: ["netease"], note: "NetEase is parsed live from SEC 6-K." },
      companies: [netease, ...companies.filter((company) => company.id !== "netease")].map(
        enrichCompanyDataAvailability,
      ),
    };
  } catch (error) {
    return {
      fetchedAt: new Date().toISOString(),
      provenance: {
        mode: "verified-fallback",
        verifiedCompanies: ["netease"],
        error: error instanceof Error ? error.message : "Unknown SEC fetch error",
        note: "Live SEC fetch failed; local seed is displayed.",
      },
      companies: companies.map(enrichCompanyDataAvailability),
    };
  }
}
