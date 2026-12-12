import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  syncMyNpraV2,
  syncSgAcraV2,
  syncSgHsaV2,
  syncUkChV2,
} from "@/lib/plan/core/gov-sync";
import { syncSouthKoreaMfdsV2 } from "@/lib/plan/core/kr-gov-sync";
import {
  syncFranceFinancesV2,
  syncHongKongCrV2,
  syncJapanGbizInfoV2,
  syncTaiwanGcisV2,
  type Top30GovSyncResult,
} from "@/lib/plan/core/top30-gov-sync";

export const dynamic = "force-dynamic";

type GovSyncTarget =
  | "HK_CR"
  | "TW_MOEA_GCIS"
  | "FR_FINANCES"
  | "JP_GBIZINFO"
  | "KR_MFDS"
  | "UK_CH"
  | "MY_NPRA"
  | "SG_HSA_ACRA"
  | "TOP30_FREE_ALL";

export async function POST(request: Request) {
  try {
    await requirePlanAdmin();
    const body = (await request.json().catch(() => ({}))) as {
      target?: GovSyncTarget;
    };
    const target: GovSyncTarget = body.target || "TOP30_FREE_ALL";

    const results: Top30GovSyncResult[] = [];

    if (target === "HK_CR" || target === "TOP30_FREE_ALL") {
      results.push(await syncHongKongCrV2(prisma));
    }
    if (target === "TW_MOEA_GCIS" || target === "TOP30_FREE_ALL") {
      results.push(await syncTaiwanGcisV2(prisma));
    }
    if (target === "FR_FINANCES" || target === "TOP30_FREE_ALL") {
      results.push(await syncFranceFinancesV2(prisma));
    }
    if (target === "JP_GBIZINFO" || target === "TOP30_FREE_ALL") {
      results.push(
        await syncJapanGbizInfoV2(prisma, process.env.JP_GBIZINFO_API_TOKEN)
      );
    }
    if (target === "KR_MFDS" || target === "TOP30_FREE_ALL") {
      results.push(
        await syncSouthKoreaMfdsV2(prisma, process.env.KR_DATA_GO_KR_API_KEY)
      );
    }
    if (target === "UK_CH" || target === "TOP30_FREE_ALL") {
      if (!process.env.UK_COMPANIES_HOUSE_API_KEY?.trim()) {
        results.push({
          source: "UK_CH",
          countryCode: "GB",
          fetched: 0,
          imported: 0,
          financialsUpdated: 0,
          skippedReason:
            "UK_COMPANIES_HOUSE_API_KEY not configured (request free key at developer.company-information.service.gov.uk)",
        });
      } else {
        const ukRes = await syncUkChV2(prisma);
        results.push({
          source: "UK_CH",
          countryCode: "GB",
          fetched: ukRes.recordsFetched,
          imported: ukRes.newEntities + ukRes.updatedEntities,
          financialsUpdated: 0,
        });
      }
    }
    if (target === "MY_NPRA") {
      const myRes = await syncMyNpraV2(prisma);
      results.push({
        source: "MY_NPRA",
        countryCode: "MY",
        fetched: myRes.rawRecordsScanned,
        imported: myRes.newEntities + myRes.updatedEntities,
        financialsUpdated: 0,
      });
    }
    if (target === "SG_HSA_ACRA") {
      const [hsaRes, acraRes] = await Promise.all([
        syncSgHsaV2(prisma),
        syncSgAcraV2(prisma),
      ]);
      results.push({
        source: "SG_HSA_ACRA",
        countryCode: "SG",
        fetched: hsaRes.rawRecordsScanned + acraRes.candidatesChecked,
        imported: hsaRes.newEntities + hsaRes.updatedEntities + acraRes.acraEnriched,
        financialsUpdated: 0,
      });
    }

    const totalImported = results.reduce((sum, r) => sum + r.imported, 0);
    const totalFinancials = results.reduce(
      (sum, r) => sum + r.financialsUpdated,
      0
    );

    if (totalImported > 0 || totalFinancials > 0) {
      invalidateCrmExportPlanTags();
    }

    return NextResponse.json({
      success: true,
      target,
      totalImported,
      totalFinancials,
      results,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Top 30 gov sync failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
