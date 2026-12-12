import { NextResponse } from "next/server";
import type { ContactType, OpportunityType } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requirePlanAdmin } from "@/lib/plan/auth";
import {
  syncExportEntityToCrmAccount,
  type CrmAccountPoolMode,
} from "@/lib/plan/crm-account-sync";

export const dynamic = "force-dynamic";

const ALLOWED_CONTACT_TYPES = new Set<ContactType>([
  "CUSTOMER",
  "TRADER",
  "SHIPPING",
  "SUPPLIER",
  "PARTNER",
  "OTHER",
]);

/**
 * POST /api/plan/importers/[id]/push-crm
 *
 * Syncs an Export Radar company + ALL contacts (including Gmail CC colleagues) into
 * CRM Account (/contact) in Active (QUALIFIED/ON) or Future Pool (UNQUALIFIED/OFF) mode,
 * and optionally promotes into /pipeline with custom topic, owner, team members, and full
 * conversation + AI Overview handoff.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePlanAdmin();
    const { id } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      createOpportunity?: boolean;
      accountMode?: CrmAccountPoolMode;
      accountType?: ContactType;
      topic?: string | null;
      ownerId?: string | null;
      opportunityType?: OpportunityType;
      teamMemberIds?: string[];
      contactIds?: string[];
    };

    const safeAccountMode: CrmAccountPoolMode | undefined =
      body.accountMode === "FUTURE_POOL" || body.accountMode === "ACTIVE"
        ? body.accountMode
        : undefined;
    const safeAccountType: ContactType | undefined =
      body.accountType && ALLOWED_CONTACT_TYPES.has(body.accountType)
        ? body.accountType
        : undefined;
    const safeOppType: OpportunityType | undefined =
      body.opportunityType === "INTERNAL_TASK" || body.opportunityType === "SALES_DEAL"
        ? body.opportunityType
        : undefined;

    const result = await syncExportEntityToCrmAccount(prisma, {
      entityId: id,
      actorUserId: actor.userId,
      createOpportunity: body.createOpportunity !== false,
      accountMode: safeAccountMode,
      accountType: safeAccountType,
      topic: typeof body.topic === "string" ? body.topic : null,
      ownerId: typeof body.ownerId === "string" ? body.ownerId : null,
      opportunityType: safeOppType,
      teamMemberIds: Array.isArray(body.teamMemberIds)
        ? body.teamMemberIds.filter((s): s is string => typeof s === "string")
        : undefined,
      contactIds: Array.isArray(body.contactIds)
        ? body.contactIds.filter((s): s is string => typeof s === "string")
        : undefined,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Failed to save company to CRM";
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
