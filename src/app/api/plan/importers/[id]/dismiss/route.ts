import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { resolveImporterEntityById } from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

const DismissBodySchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .optional();

/**
 * POST /api/plan/importers/[id]/dismiss
 *
 * Soft-disqualifies and archives an ExportEntity so it disappears immediately from `/plan`
 * and is permanently blocked from being re-imported or resurrected by future automated
 * Google Maps B2B, legacy bridge, or Local AI Cron runs.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;
    const rawBody = await request.json().catch(() => undefined);
    const parsed = DismissBodySchema.safeParse(rawBody);
    const reason =
      (parsed.success ? parsed.data?.reason : undefined) ||
      "Disqualified by user in Export Plan";

    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer not found" }, { status: 404 });
    }

    const now = new Date();
    const nextLockedFields = Array.from(
      new Set([...entity.lockedFields, "verificationStatus", "factoryFit"])
    );

    await prisma.$transaction(async (tx) => {
      await tx.exportEntity.update({
        where: { id: entity.id },
        data: {
          status: "ARCHIVED",
          verificationStatus: "REJECTED",
          factoryFit: "LOW",
          obmFit: false,
          oemFit: false,
          verifiedById: actor.userId,
          verifiedAt: now,
          lockedFields: nextLockedFields,
        },
      });

      await tx.exportCountryBrandEntity.updateMany({
        where: {
          entityId: entity.id,
          evidenceType: "AI_RESEARCH_CITED",
          isActive: true,
        },
        data: {
          isActive: false,
          reviewStatus: "REJECTED",
        },
      });

      await tx.exportResearchArtifact.updateMany({
        where: {
          entityId: entity.id,
          reviewStatus: "PENDING_REVIEW",
        },
        data: {
          reviewStatus: "REJECTED",
          reviewedById: actor.userId,
          reviewedAt: now,
          rejectionReason: reason,
        },
      });
    });

    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      entityId: entity.id,
      companyName: entity.canonicalName,
      countryCode: entity.countryCode,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to remove company";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
