import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  findDuplicateImporterInCountry,
  intakeManualImporter,
} from "@/lib/plan/core/manual-importer-intake";
import { deriveManualIntakeHints } from "@/lib/plan/core/manual-intake-helpers";

export const dynamic = "force-dynamic";

const ManualImporterPostSchema = z.object({
  countryCode: z.string().trim().min(2).max(2),
  companyName: z.string().trim().max(200).optional().default(""),
  intakeChannel: z
    .enum(["EXHIBITION", "ONLINE_DISCOVERY", "REFERRAL", "BUSINESS_CARD"])
    .optional()
    .default("EXHIBITION"),
  eventOrReference: z.string().trim().max(160).optional().nullable(),
  website: z.string().trim().max(300).optional().nullable(),
  phone: z.string().trim().max(60).optional().nullable(),
  email: z.string().trim().max(160).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().max(120).optional().nullable(),
  contactName: z.string().trim().max(120).optional().nullable(),
  contactJobTitle: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  autoQueueAi: z.boolean().optional().default(true),
  addToTracking: z.boolean().optional().default(false),
  mergeIntoExistingId: z.string().trim().max(80).optional().nullable(),
  allowRestoreDismissed: z.boolean().optional().default(false),
});

/**
 * GET /api/plan/importers/manual?countryCode=PH&companyName=...&website=...&email=...&phone=...
 *
 * Fast read-only duplicate pre-check so Sales sees existing matches immediately while typing.
 */
export async function GET(request: Request) {
  try {
    await requirePlanAdmin();
    const { searchParams } = new URL(request.url);
    const countryCode = (searchParams.get("countryCode") || "").trim().toUpperCase();
    const companyName = searchParams.get("companyName");
    const website = searchParams.get("website");
    const email = searchParams.get("email");
    const phone = searchParams.get("phone");

    if (!/^[A-Z]{2}$/.test(countryCode)) {
      return NextResponse.json({ duplicate: null });
    }

    const derived = deriveManualIntakeHints({ companyName, email, website });
    const duplicate = await findDuplicateImporterInCountry(prisma, {
      countryCode,
      companyName: derived.companyName ?? companyName,
      website: derived.website ?? website,
      email,
      phone,
    });

    return NextResponse.json({ duplicate });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to check duplicate";
    const status = msg.toLowerCase().includes("forbidden") ? 403 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}

/**
 * POST /api/plan/importers/manual
 *
 * Adds a manually discovered overseas importer (accepts Company Name OR corporate Email / Website)
 * with strict multi-layer duplicate blocking and automatic $0 AI Deep Research queueing.
 */
export async function POST(request: Request) {
  try {
    const actor = await requirePlanAdmin();
    const rawBody = await request.json().catch(() => null);
    const parsed = ManualImporterPostSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        { error: firstIssue?.message || "Invalid input fields" },
        { status: 400 }
      );
    }

    const derived = deriveManualIntakeHints({
      companyName: parsed.data.companyName,
      email: parsed.data.email,
      website: parsed.data.website,
    });
    if (!derived.companyName) {
      return NextResponse.json(
        { error: derived.errorReason || "Please enter Company Name or a corporate Email/Website." },
        { status: 400 }
      );
    }

    const result = await intakeManualImporter(prisma, {
      ...parsed.data,
      companyName: derived.companyName,
      website: derived.website,
      addedByUserId: actor.userId,
    });

    if (
      result.outcome === "DUPLICATE_ACTIVE" ||
      result.outcome === "DUPLICATE_DISMISSED"
    ) {
      return NextResponse.json(result, { status: 409 });
    }

    if (result.entityId) {
      const now = new Date();
      await prisma.exportEntity.update({
        where: { id: result.entityId },
        data: {
          leadOrigin: "MANUAL",
          ...(parsed.data.addToTracking
            ? {
                trackingStage: "PITCH_SENT",
                trackingOwnerId: actor.userId,
                trackedAt: now,
                lastActivityAt: now,
                lastActivitySnippet: "Added to Progress Tracking board",
              }
            : {}),
        },
      });
    }

    invalidateCrmExportPlanTags();
    return NextResponse.json(
      { ...result, addedToTracking: Boolean(parsed.data.addToTracking && result.entityId) },
      { status: result.outcome === "CREATED" ? 201 : 200 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to add company";
    const status = msg.toLowerCase().includes("forbidden")
      ? 403
      : msg.toLowerCase().includes("domestic") || msg.toLowerCase().includes("valid")
        ? 400
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
