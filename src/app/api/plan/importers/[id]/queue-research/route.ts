import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { computeRequestHash, DEFAULT_JOB_MUTEX_PROVIDER } from "@/lib/plan/core/api-cache-lease";
import { resolveImporterEntityById } from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

const DEEP_RESEARCH_ENDPOINT_KEY = "deep_company_research";
const PRIORITY_QUEUE_EPOCH = new Date("1970-01-01T00:00:00.000Z");

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePlanAdmin();
    const { id } = await context.params;
    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer entity not found" }, { status: 404 });
    }

    const antigravityPrompt = `Run priority deep research for queued SB Interlab export importer "${entity.canonicalName}" (${entity.countryCode}) using: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --country ${entity.countryCode} --limit 1, research via search_web and export-job:fetch-page, and ingest via export-job:ingest.`;

    const now = new Date();
    const requestHash = computeRequestHash({ entityId: entity.id });

    const existingCache = await prisma.exportApiCacheEntry.findUnique({
      where: {
        provider_endpointKey_requestHash: {
          provider: DEFAULT_JOB_MUTEX_PROVIDER,
          endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
          requestHash,
        },
      },
      select: {
        id: true,
        status: true,
        lockExpiresAt: true,
      },
    });

    if (
      existingCache &&
      existingCache.status === "IN_FLIGHT" &&
      existingCache.lockExpiresAt &&
      existingCache.lockExpiresAt.getTime() > now.getTime()
    ) {
      return NextResponse.json({
        ok: true,
        entityId: entity.id,
        companyName: entity.canonicalName,
        countryCode: entity.countryCode,
        status: "IN_FLIGHT",
        antigravityPrompt,
      });
    }

    const canonicalParamsJson: Prisma.InputJsonValue = {
      entityId: entity.id,
      companyName: entity.canonicalName,
      countryCode: entity.countryCode,
      priority: "USER_REQUESTED",
      requestedAt: now.toISOString(),
      requestedById: ctx.userId,
    };

    await prisma.$transaction([
      prisma.exportEntity.update({
        where: { id: entity.id },
        data: { nextResearchAfter: PRIORITY_QUEUE_EPOCH },
      }),
      prisma.exportApiCacheEntry.upsert({
        where: {
          provider_endpointKey_requestHash: {
            provider: DEFAULT_JOB_MUTEX_PROVIDER,
            endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
            requestHash,
          },
        },
        create: {
          provider: DEFAULT_JOB_MUTEX_PROVIDER,
          endpointKey: DEEP_RESEARCH_ENDPOINT_KEY,
          requestHash,
          canonicalParamsJson,
          status: "EMPTY",
          expiresAt: PRIORITY_QUEUE_EPOCH,
          lockToken: null,
          lockExpiresAt: null,
          fetchedAt: null,
        },
        update: {
          canonicalParamsJson,
          status: "EMPTY",
          expiresAt: PRIORITY_QUEUE_EPOCH,
          lockToken: null,
          lockExpiresAt: null,
          fetchedAt: null,
        },
      }),
    ]);

    invalidateCrmExportPlanTags();

    return NextResponse.json({
      ok: true,
      entityId: entity.id,
      companyName: entity.canonicalName,
      countryCode: entity.countryCode,
      status: "QUEUED",
      antigravityPrompt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to queue priority deep research";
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
