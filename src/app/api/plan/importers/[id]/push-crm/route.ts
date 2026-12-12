import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getCountryDisplayName, normalizeCountryCode } from "@/lib/plan/constants";
import {
  pickPrimarySourceType,
  resolveImporterEntityById,
} from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as { createOpportunity?: boolean };

    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer entity not found" }, { status: 404 });
    }

    const countryName = getCountryDisplayName(entity.countryCode);
    const primarySource = pickPrimarySourceType(entity.sources, entity.verificationStatus);
    const brands = Array.isArray(entity.carriedBrandsJson)
      ? (entity.carriedBrandsJson as string[])
      : [];
    const totalBlValueUsd = Number(entity.totalBlValueUsd);
    const avgValuedShipmentUsd =
      entity.avgValuedShipmentUsd !== null ? Number(entity.avgValuedShipmentUsd) : null;
    const shipmentOrSkuCount = entity.totalBlShipments || entity.totalActiveFdaSkus || null;

    // 1. Country-aware CRM Company lookup (prevents cross-country collisions e.g. DKSH PH vs DKSH MY)
    let companyId = entity.crmCompanyId;
    if (!companyId) {
      const sameNameCompanies = await prisma.company.findMany({
        where: {
          name: { equals: entity.canonicalName, mode: "insensitive" },
        },
        select: { id: true, country: true },
        take: 10,
      });

      const exactCountryMatch = sameNameCompanies.find(
        (c) => normalizeCountryCode(c.country) === entity.countryCode
      );
      // Domestic Thai CRM companies often have blank country; ONLY match blank country for TH entities!
      const blankCountryMatch =
        entity.countryCode === "TH"
          ? sameNameCompanies.find((c) => !c.country || !c.country.trim())
          : null;
      const matchedCompany = exactCountryMatch || blankCountryMatch || null;

      if (matchedCompany) {
        companyId = matchedCompany.id;
      } else {
        const noteLines = [
          `[Export Plan Importer] Source: ${primarySource} (${entity.verificationStatus})`,
          entity.primaryHs6 ? `HS Code: ${entity.primaryHs6}` : null,
          shipmentOrSkuCount ? `Shipments/SKUs: ${shipmentOrSkuCount}` : null,
          totalBlValueUsd > 0 ? `Est. Import Value: $${Math.round(totalBlValueUsd).toLocaleString()}` : null,
          brands.length > 0 ? `Portfolio: ${brands.slice(0, 6).join(", ")}` : null,
          entity.website ? `Website: ${entity.website}` : null,
        ]
          .filter(Boolean)
          .join("\n");

        const created = await prisma.company.create({
          data: {
            name: entity.canonicalName,
            country: countryName,
            address: entity.address,
            phone: entity.phone,
            phones: entity.phone ? [entity.phone] : [],
            email: entity.generalEmail,
            emails: entity.generalEmail ? [entity.generalEmail] : [],
            notes: noteLines,
            type: "CUSTOMER",
            status: "UNQUALIFIED",
          },
          select: { id: true },
        });
        companyId = created.id;
      }

      // Non-unique crmCompanyId: multiple country subsidiaries (e.g. DKSH MY + DKSH SG) can safely link 1 Company
      await prisma.exportEntity.update({
        where: { id: entity.id },
        data: { crmCompanyId: companyId },
      });
    }

    // 2. Idempotent Opportunity creation (prevents duplicate deals on double-click!)
    let opportunityId: string | null = null;
    let opportunityReused = false;
    if (body.createOpportunity !== false) {
      const topicPrefix = `[Export Lead] ${entity.canonicalName} (${entity.countryCode}`;
      const existingOpenOpp = await prisma.opportunity.findFirst({
        where: {
          companyId,
          status: "OPEN",
          topic: { startsWith: topicPrefix },
        },
        select: { id: true },
        orderBy: { createdAt: "desc" },
      });

      if (existingOpenOpp) {
        opportunityId = existingOpenOpp.id;
        opportunityReused = true;
      } else {
        const firstStage = await prisma.pipelineStage.findFirst({
          orderBy: { order: "asc" },
          select: { id: true },
        });
        const opp = await prisma.opportunity.create({
          data: {
            topic: `[Export Lead] ${entity.canonicalName} (${entity.countryCode}${entity.primaryHs6 ? ` · HS ${entity.primaryHs6}` : ""})`,
            companyId,
            ownerId: actor.userId,
            pipelineStageId: firstStage?.id || null,
            status: "OPEN",
            currency: "THB",
            value:
              avgValuedShipmentUsd !== null && avgValuedShipmentUsd > 0
                ? Math.round(avgValuedShipmentUsd * 34.5)
                : 0,
          },
          select: { id: true },
        });
        opportunityId = opp.id;

        // Carry over recent /plan Progress Tracking activities into the new CRM Deal ActivityLog
        const recentTrackingLogs = await prisma.exportEntityActivity.findMany({
          where: { entityId: entity.id, isDeleted: false },
          select: { activityType: true, content: true, emailSubject: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 8,
        });
        if (recentTrackingLogs.length > 0) {
          const summaryLines = recentTrackingLogs
            .reverse()
            .map((a) => {
              const dt = a.createdAt.toISOString().slice(0, 10);
              const subj = a.emailSubject ? ` (${a.emailSubject})` : "";
              return `- [${dt} · ${a.activityType}]${subj} ${a.content.slice(0, 180)}`;
            })
            .join("\n");
          await prisma.activityLog.create({
            data: {
              opportunityId: opp.id,
              userId: actor.userId,
              type: "SYSTEM_UPDATE",
              content: `[Promoted from /plan Progress Tracking]\n${summaryLines}`,
            },
          });
        }
      }
    }

    // Keep current active stage (or mark VISIT if untracked) and record CRM promotion log
    const now = new Date();
    const currentTracking = await prisma.exportEntity.findUnique({
      where: { id: entity.id },
      select: { trackingStage: true },
    });
    const preservedStage =
      currentTracking?.trackingStage &&
      currentTracking.trackingStage !== "DROPPED" &&
      currentTracking.trackingStage !== "HOMEWORK"
        ? currentTracking.trackingStage
        : "VISIT";
    await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        trackingStage: preservedStage,
        trackedAt: now,
        lastActivityAt: now,
        lastActivitySnippet: "Promoted to active CRM Pipeline",
        hasUnreadReply: false,
      },
    });
    await prisma.exportEntityActivity.create({
      data: {
        entityId: entity.id,
        userId: actor.userId,
        activityType: "STAGE_CHANGE",
        content: opportunityId
          ? `Promoted to active CRM Pipeline (Deal ID: ${opportunityId})`
          : "Linked to CRM Company record",
      },
    });

    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      entityId: entity.id,
      companyId,
      opportunityId,
      opportunityReused,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to push importer to CRM";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
