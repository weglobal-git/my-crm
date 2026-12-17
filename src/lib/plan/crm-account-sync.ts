import "server-only";

import type { ContactStatus, ContactType, OpportunityType, PrismaClient } from "@prisma/client";
import {
  CRM_CACHE_TAGS,
  invalidateCrmExportPlanTags,
  invalidateCrmTags,
} from "@/lib/cache/crm-cache";
import { getCountryDisplayName, normalizeCountryCode } from "./constants";
import { computeRequestHash } from "./core/api-cache-lease";
import type { TrackingAiOverviewDto } from "./core/tracking-ai-overview";
import {
  pickPrimarySourceType,
  resolveImporterEntityById,
} from "./plan-snapshot";

export type CrmAccountPoolMode = "ACTIVE" | "FUTURE_POOL";

export interface SyncExportEntityToCrmResult {
  entityId: string;
  companyId: string;
  companyCreated: boolean;
  accountMode: CrmAccountPoolMode;
  accountType: ContactType;
  contactsSyncedCount: number;
  contactsExistingCount: number;
  totalContactsInAccount: number;
  opportunityId: string | null;
  opportunityReused: boolean;
}

function mergeUniqueStrings(
  existing: string[],
  incoming: Array<string | null | undefined>
): string[] {
  const seen = new Set(existing.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const out = [...existing.map((s) => s.trim()).filter(Boolean)];
  for (const raw of incoming) {
    const clean = raw?.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Syncs a single newly auto-captured or discovered export contact into an already-linked
 * CRM Account (`Company` + `Contact`) without duplicates. Safe to call during Gmail sync.
 */
export async function syncSingleExportContactToCrmCompany(
  prisma: PrismaClient,
  params: {
    crmCompanyId: string;
    exportContactId?: string | null;
    fullName: string | null;
    email: string | null;
    phone?: string | null;
    jobTitle?: string | null;
    department?: string | null;
    accountMode?: CrmAccountPoolMode;
    accountType?: ContactType;
  }
): Promise<{ contactId: string | null; created: boolean }> {
  const cleanEmail = params.email?.trim().toLowerCase() || null;
  const cleanPhone = params.phone?.trim() || null;
  const fallbackName =
    params.fullName?.trim() ||
    (cleanEmail ? cleanEmail.split("@")[0] : null) ||
    "Export Contact";

  const isFuturePool = params.accountMode === "FUTURE_POOL";
  const targetStatus: ContactStatus = isFuturePool ? "UNQUALIFIED" : "QUALIFIED";
  const targetIsActive = !isFuturePool;
  const targetType: ContactType = params.accountType ?? "CUSTOMER";

  const existingContacts = await prisma.contact.findMany({
    where: { companyId: params.crmCompanyId },
    select: {
      id: true,
      name: true,
      email: true,
      emails: true,
      phone: true,
      phones: true,
      role: true,
      status: true,
      isActive: true,
    },
  });

  const matched = existingContacts.find((c) => {
    if (cleanEmail) {
      const primary = c.email?.trim().toLowerCase();
      if (primary === cleanEmail) return true;
      if (c.emails.some((e) => e.trim().toLowerCase() === cleanEmail)) return true;
    }
    return c.name.trim().toLowerCase() === fallbackName.toLowerCase();
  });

  let contactId: string;
  let created = false;

  if (matched) {
    contactId = matched.id;
    const nextEmails = mergeUniqueStrings(matched.emails, [matched.email, cleanEmail]);
    const nextPhones = mergeUniqueStrings(matched.phones, [matched.phone, cleanPhone]);
    await prisma.contact.update({
      where: { id: matched.id },
      data: {
        email: matched.email || cleanEmail,
        emails: nextEmails,
        phone: matched.phone || cleanPhone,
        phones: nextPhones,
        role: matched.role || params.jobTitle?.trim() || undefined,
        ...(params.accountMode
          ? { status: targetStatus, isActive: targetIsActive }
          : {}),
      },
    });
  } else {
    const row = await prisma.contact.create({
      data: {
        companyId: params.crmCompanyId,
        name: fallbackName,
        email: cleanEmail,
        emails: cleanEmail ? [cleanEmail] : [],
        phone: cleanPhone,
        phones: cleanPhone ? [cleanPhone] : [],
        role: params.jobTitle?.trim() || null,
        contactDepartment: params.department?.trim() || null,
        isEmailVerified: Boolean(cleanEmail),
        isActive: targetIsActive,
        type: targetType,
        status: targetStatus,
      },
      select: { id: true },
    });
    contactId = row.id;
    created = true;
  }

  if (params.exportContactId) {
    await prisma.exportEntityContact.update({
      where: { id: params.exportContactId },
      data: { crmContactId: contactId },
    });
  }

  if (cleanEmail || cleanPhone) {
    const comp = await prisma.company.findUnique({
      where: { id: params.crmCompanyId },
      select: { email: true, emails: true, phone: true, phones: true },
    });
    if (comp) {
      await prisma.company.update({
        where: { id: params.crmCompanyId },
        data: {
          email: comp.email || cleanEmail,
          emails: mergeUniqueStrings(comp.emails, [comp.email, cleanEmail]),
          phone: comp.phone || cleanPhone,
          phones: mergeUniqueStrings(comp.phones, [comp.phone, cleanPhone]),
        },
      });
    }
  }

  return { contactId, created };
}

/**
 * Saves an Export Radar entity + ALL discovered/Gmail-captured contacts into CRM Account
 * (`Company` + `Contact` in /contact), natively aligned with QUALIFIED (ON) vs UNQUALIFIED (Future Pool OFF),
 * and optionally creates a Pipeline Deal with full conversation & AI Overview handoff.
 */
export async function syncExportEntityToCrmAccount(
  prisma: PrismaClient,
  params: {
    entityId: string;
    actorUserId: string;
    createOpportunity: boolean;
    accountMode?: CrmAccountPoolMode;
    accountType?: ContactType;
    topic?: string | null;
    ownerId?: string | null;
    opportunityType?: OpportunityType;
    teamMemberIds?: string[];
    contactIds?: string[];
  }
): Promise<SyncExportEntityToCrmResult> {
  const entity = await resolveImporterEntityById(params.entityId);
  if (!entity) {
    throw new Error("Importer entity not found");
  }

  const metaRow = await prisma.exportEntity.findUnique({
    where: { id: entity.id },
    select: { trackingGoal: true, trackingStage: true, linkedOpportunityId: true },
  });

  const accountMode: CrmAccountPoolMode = params.createOpportunity
    ? "ACTIVE"
    : (params.accountMode ?? "ACTIVE");
  const companyStatus: ContactStatus =
    accountMode === "FUTURE_POOL" ? "UNQUALIFIED" : "QUALIFIED";
  const accountType: ContactType =
    params.accountType ??
    (metaRow?.trackingGoal === "SERVICE_PARTNER" ? "PARTNER" : "CUSTOMER");

  const countryName = getCountryDisplayName(entity.countryCode);
  const primarySource = pickPrimarySourceType(
    entity.sources,
    entity.verificationStatus
  );
  const brands = Array.isArray(entity.carriedBrandsJson)
    ? (entity.carriedBrandsJson as string[])
    : [];
  const totalBlValueUsd = Number(entity.totalBlValueUsd);
  const avgValuedShipmentUsd =
    entity.avgValuedShipmentUsd !== null
      ? Number(entity.avgValuedShipmentUsd)
      : null;
  const shipmentOrSkuCount =
    entity.totalBlShipments || entity.totalActiveFdaSkus || null;

  const entityContacts = await prisma.exportEntityContact.findMany({
    where: {
      entityId: entity.id,
      employmentStatus: "ACTIVE",
      ...(params.contactIds && params.contactIds.length > 0
        ? { id: { in: params.contactIds } }
        : {}),
    },
    select: {
      id: true,
      contactType: true,
      fullName: true,
      jobTitle: true,
      department: true,
      email: true,
      phone: true,
      whatsappDigits: true,
      crmContactId: true,
    },
    orderBy: [{ contactType: "asc" }, { confidence: "desc" }],
  });

  const allEmails = mergeUniqueStrings(
    [],
    [entity.generalEmail, ...entityContacts.map((c) => c.email)]
  );
  const allPhones = mergeUniqueStrings(
    [],
    [entity.phone, ...entityContacts.map((c) => c.phone)]
  );

  // 1. Country-aware CRM Account (Company) lookup or creation
  let companyId = entity.crmCompanyId;
  let companyCreated = false;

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
    const blankCountryMatch =
      entity.countryCode === "TH"
        ? sameNameCompanies.find((c) => !c.country || !c.country.trim())
        : null;
    const matchedCompany = exactCountryMatch || blankCountryMatch || null;

    if (matchedCompany) {
      companyId = matchedCompany.id;
    } else {
      const noteLines = [
        `[Export Radar] Source: ${primarySource} (${entity.verificationStatus})`,
        entity.primaryHs6 ? `HS Code: ${entity.primaryHs6}` : null,
        shipmentOrSkuCount ? `Shipments/SKUs: ${shipmentOrSkuCount}` : null,
        totalBlValueUsd > 0
          ? `Est. Import Value: $${Math.round(totalBlValueUsd).toLocaleString()}`
          : null,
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
          phone: allPhones[0] || null,
          phones: allPhones,
          email: allEmails[0] || null,
          emails: allEmails,
          notes: noteLines,
          type: accountType,
          status: companyStatus,
        },
        select: { id: true },
      });
      companyId = created.id;
      companyCreated = true;
    }

    await prisma.exportEntity.update({
      where: { id: entity.id },
      data: { crmCompanyId: companyId },
    });
  }

  if (!companyCreated) {
    const existingComp = await prisma.company.findUnique({
      where: { id: companyId },
      select: {
        email: true,
        emails: true,
        phone: true,
        phones: true,
        address: true,
        status: true,
        type: true,
      },
    });
    if (existingComp) {
      await prisma.company.update({
        where: { id: companyId },
        data: {
          address: existingComp.address || entity.address,
          email: existingComp.email || allEmails[0] || null,
          emails: mergeUniqueStrings(existingComp.emails, allEmails),
          phone: existingComp.phone || allPhones[0] || null,
          phones: mergeUniqueStrings(existingComp.phones, allPhones),
          // Promote to QUALIFIED when actively saving/promoting; honor explicit Future Pool selection
          status:
            accountMode === "ACTIVE" ? "QUALIFIED" : existingComp.status,
          ...(params.accountType ? { type: params.accountType } : {}),
        },
      });
    }
  }

  // 2. Sync ALL ExportEntityContacts into CRM Contact rows
  let contactsSyncedCount = 0;
  let contactsExistingCount = 0;

  for (const ec of entityContacts) {
    if (!ec.email && !ec.phone && !ec.fullName) continue;
    const syncRes = await syncSingleExportContactToCrmCompany(prisma, {
      crmCompanyId: companyId,
      exportContactId: ec.id,
      fullName: ec.fullName || ec.jobTitle || `${entity.canonicalName} Desk`,
      email: ec.email,
      phone: ec.phone || (ec.whatsappDigits ? `+${ec.whatsappDigits}` : null),
      jobTitle: ec.jobTitle,
      department: ec.department,
      accountMode,
      accountType,
    });
    if (syncRes.created) contactsSyncedCount++;
    else contactsExistingCount++;
  }

  if (entityContacts.length === 0 && (entity.generalEmail || entity.phone)) {
    const syncRes = await syncSingleExportContactToCrmCompany(prisma, {
      crmCompanyId: companyId,
      fullName: `${entity.canonicalName} Main Contact`,
      email: entity.generalEmail,
      phone: entity.phone,
      jobTitle: "Main Desk",
      department: "COMMERCIAL",
      accountMode,
      accountType,
    });
    if (syncRes.created) contactsSyncedCount++;
    else contactsExistingCount++;
  }

  let totalContactsInAccount = await prisma.contact.count({
    where: { companyId, isActive: true },
  });

  if (totalContactsInAccount === 0) {
    const syncRes = await syncSingleExportContactToCrmCompany(prisma, {
      crmCompanyId: companyId,
      fullName: entity.canonicalName,
      email: allEmails[0] || null,
      phone: allPhones[0] || null,
      accountMode,
      accountType,
    });
    if (syncRes.created) contactsSyncedCount++;
    totalContactsInAccount = 1;
  }

  // 3. Optional Pipeline Deal creation with FULL conversation + AI Overview handoff
  let opportunityId: string | null = null;
  let opportunityReused = false;

  if (params.createOpportunity) {
    const customTopic = params.topic?.trim() || "";
    const defaultTopic = `${entity.canonicalName} (${entity.countryCode}${entity.primaryHs6 ? ` · HS ${entity.primaryHs6}` : ""})`;
    const finalTopic = customTopic || defaultTopic;
    const finalOwnerId = params.ownerId?.trim() || params.actorUserId;
    const finalOppType: OpportunityType = params.opportunityType ?? "SALES_DEAL";
    const uniqueTeamIds = Array.from(
      new Set(
        (params.teamMemberIds || [])
          .map((id) => id.trim())
          .filter((id) => id && id !== finalOwnerId)
      )
    );

    const existingOpenOpp =
      !customTopic && metaRow?.linkedOpportunityId
        ? await prisma.opportunity.findFirst({
            where: { id: metaRow.linkedOpportunityId, status: "OPEN" },
            select: { id: true },
          })
        : null;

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
          topic: finalTopic,
          type: finalOppType,
          companyId,
          ownerId: finalOwnerId,
          pipelineStageId: firstStage?.id || null,
          status: "OPEN",
          currency: "THB",
          value:
            avgValuedShipmentUsd !== null && avgValuedShipmentUsd > 0
              ? Math.round(avgValuedShipmentUsd * 34.5)
              : 0,
          ...(uniqueTeamIds.length > 0
            ? {
                teamMembers: {
                  connect: uniqueTeamIds.map((id) => ({ id })),
                },
              }
            : {}),
        },
        select: { id: true },
      });
      opportunityId = opp.id;

      // Full Conversation Handoff: Cached AI Overview + last 15 Radar activities/emails + contacts
      const overviewHash = computeRequestHash({ entityId: entity.id });
      const [recentTrackingLogs, cachedOverviewRow] = await Promise.all([
        prisma.exportEntityActivity.findMany({
          where: { entityId: entity.id, isDeleted: false },
          select: {
            activityType: true,
            content: true,
            emailSubject: true,
            emailFrom: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 15,
        }),
        prisma.exportApiCacheEntry.findUnique({
          where: {
            provider_endpointKey_requestHash: {
              provider: "GEMINI_AI_OVERVIEW",
              endpointKey: "tracking_ai_overview",
              requestHash: overviewHash,
            },
          },
          select: { responseSummaryJson: true },
        }),
      ]);

      const handoffSections: string[] = [
        `[Promoted from /radar · ${entity.canonicalName} (${countryName})]`,
      ];

      const cachedOv = (
        cachedOverviewRow?.responseSummaryJson as
          | { overview?: TrackingAiOverviewDto }
          | null
      )?.overview;
      if (cachedOv) {
        const lead = [
          cachedOv.leadBeforeHighlight,
          cachedOv.highlightedPhrase,
          cachedOv.leadAfterHighlight,
        ]
          .filter(Boolean)
          .join(" ");
        handoffSections.push(`\nAI Summary: ${lead}`);
        for (const b of cachedOv.bullets.slice(0, 3)) {
          handoffSections.push(`• ${b.label}: ${b.text}`);
        }
      }

      if (entityContacts.length > 0) {
        const cLines = entityContacts
          .slice(0, 5)
          .map((c) =>
            [c.fullName, c.jobTitle, c.email, c.phone].filter(Boolean).join(" · ")
          );
        handoffSections.push(`\nSynced Contacts (${totalContactsInAccount}):\n${cLines.map((l) => `- ${l}`).join("\n")}`);
      }

      if (recentTrackingLogs.length > 0) {
        const timeline = recentTrackingLogs
          .reverse()
          .map((a) => {
            const dt = a.createdAt.toISOString().slice(0, 10);
            const from = a.emailFrom ? ` <${a.emailFrom}>` : "";
            const subj = a.emailSubject ? ` "${a.emailSubject}"` : "";
            return `- [${dt} · ${a.activityType}]${from}${subj}: ${a.content.slice(0, 220)}`;
          })
          .join("\n");
        handoffSections.push(`\nConversation Timeline:\n${timeline}`);
      }

      await prisma.activityLog.create({
        data: {
          opportunityId: opp.id,
          userId: params.actorUserId,
          type: "COMMENT",
          content: handoffSections.join("\n"),
        },
      });
    }

    const now = new Date();
    const preservedStage =
      metaRow?.trackingStage &&
      metaRow.trackingStage !== "DROPPED" &&
      metaRow.trackingStage !== "HOMEWORK"
        ? metaRow.trackingStage
        : "VISIT";

    await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        trackingStage: preservedStage,
        linkedOpportunityId: opportunityId,
        trackedAt: now,
        lastActivityAt: now,
        lastActivitySnippet: `Promoted to /pipeline: ${finalTopic}`.slice(0, 140),
        hasUnreadReply: false,
      },
    });
    await prisma.exportEntityActivity.create({
      data: {
        entityId: entity.id,
        userId: params.actorUserId,
        activityType: "STAGE_CHANGE",
        content: `Promoted to /pipeline ("${finalTopic}") · ${contactsSyncedCount} contacts synced`,
      },
    });
  } else {
    const modeLabel =
      accountMode === "FUTURE_POOL"
        ? "Future Pool (OFF / Unqualified)"
        : "Active Account (ON / Qualified)";
    await prisma.exportEntityActivity.create({
      data: {
        entityId: entity.id,
        userId: params.actorUserId,
        activityType: "SYSTEM",
        content: companyCreated
          ? `Saved to CRM ${modeLabel} (${accountType}) with ${totalContactsInAccount} contact(s)`
          : `Synced ${contactsSyncedCount} new contact(s) to CRM ${modeLabel} (${totalContactsInAccount} total)`,
      },
    });
  }

  invalidateCrmExportPlanTags();
  invalidateCrmTags([CRM_CACHE_TAGS.contactFacets]);

  return {
    entityId: entity.id,
    companyId,
    companyCreated,
    accountMode,
    accountType,
    contactsSyncedCount,
    contactsExistingCount,
    totalContactsInAccount,
    opportunityId,
    opportunityReused,
  };
}
