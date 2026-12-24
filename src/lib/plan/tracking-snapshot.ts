import "server-only";

import prisma from "@/lib/prisma";
import { pickPrimarySourceType } from "./plan-snapshot";
import {
  getCachedCrmExportedCountries,
  getCachedExportTrackingOwners,
  getCachedMocRankingsByHs,
} from "./plan-snapshot-cache";
import {
  doesCardNeedEmailReply,
  getDefaultTargetYear,
  isContactedStage,
  normalizeHomeworkChecklist,
  normalizeLeadOrigin,
  normalizeTrackingGoal,
  normalizeTrackingStage,
  TRACKING_ACTIVITY_TYPES,
  type ActiveTrackingStage,
  type ExportTrackingSnapshot,
  type TrackingActivityDto,
  type TrackingActivityType,
  type TrackingCardDto,
  type TrackingCountrySummaryDto,
  type TrackingCountryTargetDto,
} from "./core/tracking-types";
import {
  computeOutreachSequenceState,
  isRoleInboxOnlyForContacts,
} from "./core/outreach-playbook";
import { getGmailConnectionStatus } from "./gmail-client";

const VALID_ACTIVITY_TYPES = new Set<string>(TRACKING_ACTIVITY_TYPES);

function createEmptyStageCounts(): Record<ActiveTrackingStage, number> {
  return {
    PITCH_SENT: 0,
    REPLIED: 0,
    NEGOTIATE: 0,
    VISIT: 0,
  };
}

export async function getExportTrackingSnapshot(options?: {
  targetYear?: number;
  includeArchived?: boolean;
}): Promise<ExportTrackingSnapshot> {
  const targetYear =
    options?.targetYear && Number.isFinite(options.targetYear)
      ? options.targetYear
      : getDefaultTargetYear();

  const [
    trackedEntities,
    archivedCount,
    rawTags,
    rawTargets,
    owners,
    gmailStatus,
    crmExportedCountries,
    mocRankingsByHs,
    inboxUnrepliedCount,
  ] = await Promise.all([
      prisma.exportEntity.findMany({
        where: {
          status: "ACTIVE",
          trackingStage: options?.includeArchived
            ? { not: null }
            : { not: null, notIn: ["DROPPED"] },
        },
        select: {
          id: true,
          countryCode: true,
          canonicalName: true,
          trackingStage: true,
          trackingOrder: true,
          trackingOwnerId: true,
          nextFollowUpAt: true,
          homeworkChecklistJson: true,
          trackingNotes: true,
          lastActivityAt: true,
          lastActivitySnippet: true,
          lastEmailSentAt: true,
          lastReplyAt: true,
          hasUnreadReply: true,
          trackedAt: true,
          baseFitScore: true,
          verificationStatus: true,
          website: true,
          phone: true,
          whatsappDigits: true,
          generalEmail: true,
          primaryHs6: true,
          totalActiveFdaSkus: true,
          totalBlShipments24m: true,
          crmCompanyId: true,
          linkedOpportunityId: true,
          leadOrigin: true,
          trackingGoal: true,
          latitude: true,
          longitude: true,
          city: true,
          address: true,
          sources: {
            select: { sourceType: true },
            take: 5,
          },
          trackingOwner: {
            select: { id: true, name: true, email: true, image: true },
          },
          trackingTags: {
            select: {
              tag: { select: { id: true, name: true, color: true } },
            },
          },
          trackingActivities: {
            where: { isDeleted: false },
            select: {
              id: true,
              entityId: true,
              activityType: true,
              content: true,
              emailSubject: true,
              emailFrom: true,
              emailTo: true,
              gmailThreadId: true,
              gmailMessageId: true,
              createdAt: true,
              user: { select: { id: true, name: true, email: true, image: true } },
            },
            orderBy: { createdAt: "desc" },
            take: 10,
          },
          _count: {
            select: {
              trackingActivities: { where: { isDeleted: false } },
            },
          },
        },
        orderBy: [
          { hasUnreadReply: "desc" },
          { trackingOrder: "asc" },
          { updatedAt: "desc" },
        ],
      }),
      prisma.exportEntity.count({
        where: { status: "ACTIVE", trackingStage: "DROPPED" },
      }),
      prisma.exportTrackingTag.findMany({
        select: {
          id: true,
          name: true,
          color: true,
          _count: { select: { entities: true } },
        },
        orderBy: { name: "asc" },
      }),
      prisma.exportCountryTarget.findMany({
        where: { year: targetYear },
        orderBy: { revenueTargetThb: "desc" },
      }),
      getCachedExportTrackingOwners(),
      getGmailConnectionStatus(),
      getCachedCrmExportedCountries(),
      getCachedMocRankingsByHs(),
      prisma.exportInboundEmailLog
        .count({
          where: {
            replyStatus: "UNREPLIED",
            OR: [
              { aiCategory: { in: ["B2B_BUYER_LEAD", "RETAIL_SMALL_ORDER"] } },
              { sourceType: "WEBFLOW_FORM", aiCategory: "PARTNER_SERVICE" },
            ],
          },
        })
        .catch(() => 0),
    ]);

  // Aggregate human interaction count, bounce/catalog/touch signals, and contact role-inbox status in one parallel batch
  const trackedIds = trackedEntities.map((e) => e.id);
  const [humanInteractionRows, outreachSignalRows, contactSignalRows] =
    trackedIds.length > 0
      ? await Promise.all([
          prisma.exportEntityActivity.groupBy({
            by: ["entityId"],
            where: {
              entityId: { in: trackedIds },
              isDeleted: false,
              activityType: { notIn: ["STAGE_CHANGE", "SYSTEM", "CATALOG_LINK"] },
            },
            _count: { _all: true },
            _max: { createdAt: true },
          }),
          prisma.exportEntityActivity.groupBy({
            by: ["entityId", "activityType"],
            where: {
              entityId: { in: trackedIds },
              isDeleted: false,
              activityType: { in: ["EMAIL_SENT", "EMAIL_BOUNCED", "CATALOG_VIEWED"] },
            },
            _count: { _all: true },
            _max: { createdAt: true },
          }),
          prisma.exportEntityContact.findMany({
            where: {
              entityId: { in: trackedIds },
              employmentStatus: { not: "DEPARTED" },
            },
            select: {
              entityId: true,
              contactType: true,
              email: true,
              emailStatus: true,
            },
          }),
        ])
      : [[], [], []];

  const humanStatMap = new Map(
    humanInteractionRows.map((row) => [
      row.entityId,
      {
        count: row._count._all,
        latestAt: row._max.createdAt,
      },
    ])
  );

  const outreachStatMap = new Map<
    string,
    { sentCount: number; bounceCount: number; lastBounceAt: number; catalogViews: number }
  >();
  for (const row of outreachSignalRows) {
    const cur = outreachStatMap.get(row.entityId) ?? {
      sentCount: 0,
      bounceCount: 0,
      lastBounceAt: 0,
      catalogViews: 0,
    };
    if (row.activityType === "EMAIL_SENT") cur.sentCount = row._count._all;
    else if (row.activityType === "EMAIL_BOUNCED") {
      cur.bounceCount = row._count._all;
      cur.lastBounceAt = row._max.createdAt ? row._max.createdAt.getTime() : 0;
    } else if (row.activityType === "CATALOG_VIEWED") {
      cur.catalogViews = row._count._all;
    }
    outreachStatMap.set(row.entityId, cur);
  }

  const contactsByEntity = new Map<
    string,
    Array<{ contactType: string; email: string | null; emailStatus: string }>
  >();
  for (const c of contactSignalRows) {
    const arr = contactsByEntity.get(c.entityId) ?? [];
    arr.push(c);
    contactsByEntity.set(c.entityId, arr);
  }

  const cards: TrackingCardDto[] = trackedEntities.map((e) => {
    const humanStat = humanStatMap.get(e.id);
    const outreachStat = outreachStatMap.get(e.id);
    const entityContacts = contactsByEntity.get(e.id) ?? [];
    const contactDates = [
      e.lastEmailSentAt,
      e.lastReplyAt,
      humanStat?.latestAt ?? null,
    ].filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())));
    const latestContact =
      contactDates.length > 0
        ? new Date(Math.max(...contactDates.map((d) => d.getTime()))).toISOString()
        : null;

    const seq = computeOutreachSequenceState({
      lastEmailSentAt: e.lastEmailSentAt,
      lastReplyAt: e.lastReplyAt,
      nextFollowUpAt: e.nextFollowUpAt,
      trackingStage: e.trackingStage,
    });
    const lastSentMs = e.lastEmailSentAt ? e.lastEmailSentAt.getTime() : 0;
    const lastReplyMs = e.lastReplyAt ? e.lastReplyAt.getTime() : 0;
    const hasActiveBounce = Boolean(
      outreachStat &&
        outreachStat.bounceCount > 0 &&
        outreachStat.lastBounceAt >= lastReplyMs &&
        outreachStat.lastBounceAt >= lastSentMs - 60_000
    );
    const outboundTouchCount =
      seq.isAwaitingReply && outreachStat && outreachStat.sentCount > 0
        ? Math.min(5, outreachStat.sentCount)
        : seq.outboundTouchCount;

    return {
    id: e.id,
    countryCode: e.countryCode,
    companyName: e.canonicalName,
    trackingStage: normalizeTrackingStage(e.trackingStage),
    trackingOrder: e.trackingOrder,
    trackingOwnerId: e.trackingOwnerId,
    trackingOwner: e.trackingOwner
      ? {
          id: e.trackingOwner.id,
          name: e.trackingOwner.name || e.trackingOwner.email || "Staff",
          email: e.trackingOwner.email,
          image: e.trackingOwner.image,
        }
      : null,
    nextFollowUpAt: e.nextFollowUpAt ? e.nextFollowUpAt.toISOString() : null,
    homeworkChecklist: normalizeHomeworkChecklist(e.homeworkChecklistJson),
    trackingNotes: e.trackingNotes,
    lastActivityAt: e.lastActivityAt ? e.lastActivityAt.toISOString() : null,
    lastActivitySnippet: e.lastActivitySnippet,
    lastEmailSentAt: e.lastEmailSentAt ? e.lastEmailSentAt.toISOString() : null,
    lastReplyAt: e.lastReplyAt ? e.lastReplyAt.toISOString() : null,
    hasUnreadReply: doesCardNeedEmailReply({
      trackingStage: e.trackingStage,
      hasUnreadReply: e.hasUnreadReply,
      lastReplyAt: e.lastReplyAt ? e.lastReplyAt.toISOString() : null,
      lastEmailSentAt: e.lastEmailSentAt ? e.lastEmailSentAt.toISOString() : null,
    }),
    trackedAt: e.trackedAt ? e.trackedAt.toISOString() : null,
    activityCount: e._count.trackingActivities,
    interactionCount: humanStat?.count ?? 0,
    lastContactedAt: latestContact,
    outboundTouchCount,
    hasBouncedEmail: hasActiveBounce,
    catalogViewCount: outreachStat?.catalogViews ?? 0,
    isFollowUpDue: seq.isFollowUpDue,
    isRoleInboxOnly: isRoleInboxOnlyForContacts({
      generalEmail: e.generalEmail,
      contacts: entityContacts,
    }),
    recentActivities: e.trackingActivities.map(
      (a): TrackingActivityDto => ({
        id: a.id,
        entityId: a.entityId,
        activityType: (VALID_ACTIVITY_TYPES.has(a.activityType)
          ? a.activityType
          : "COMMENT") as TrackingActivityType,
        content: a.content,
        emailSubject: a.emailSubject,
        emailFrom: a.emailFrom,
        emailTo: a.emailTo,
        gmailThreadId: a.gmailThreadId,
        gmailMessageId: a.gmailMessageId,
        createdAt: a.createdAt.toISOString(),
        author: a.user
          ? {
              id: a.user.id,
              name: a.user.name || a.user.email || "Staff",
              image: a.user.image,
            }
          : null,
      })
    ),
    tags: e.trackingTags.map((et) => ({
      id: et.tag.id,
      name: et.tag.name,
      color: et.tag.color,
    })),
    fitScore: e.baseFitScore,
    source: pickPrimarySourceType(e.sources, e.verificationStatus),
    verificationStatus: e.verificationStatus,
    website: e.website,
    phone: e.phone,
    whatsappDigits: e.whatsappDigits,
    email: e.generalEmail,
    primaryHs6: e.primaryHs6,
    totalActiveFdaSkus: e.totalActiveFdaSkus,
    totalBlShipments24m: e.totalBlShipments24m,
    crmCompanyId: e.crmCompanyId,
    linkedOpportunityId: e.linkedOpportunityId,
    leadOrigin: normalizeLeadOrigin(e.leadOrigin),
    trackingGoal: normalizeTrackingGoal(e.trackingGoal),
    latitude: e.latitude,
    longitude: e.longitude,
    city: e.city,
    address: e.address,
    };
  });

  const targetByCountry = new Map<string, TrackingCountryTargetDto>();
  for (const t of rawTargets) {
    targetByCountry.set(t.countryCode.toUpperCase(), {
      countryCode: t.countryCode.toUpperCase(),
      year: t.year,
      outreachQuota: t.outreachQuota,
      distributorTarget: t.distributorTarget,
      revenueTargetThb: t.revenueTargetThb,
      notes: t.notes,
    });
  }

  const countrySummaries: Record<string, TrackingCountrySummaryDto> = {};
  const ensureCountry = (cc: string): TrackingCountrySummaryDto => {
    const code = cc.toUpperCase();
    if (!countrySummaries[code]) {
      countrySummaries[code] = {
        countryCode: code,
        trackedCount: 0,
        contactedCount: 0,
        repliedCount: 0,
        videoCallCount: 0,
        negotiatingCount: 0,
        wonCount: 0,
        unreadReplyCount: 0,
        stageCounts: createEmptyStageCounts(),
        target: targetByCountry.get(code) ?? null,
      };
    }
    return countrySummaries[code];
  };

  for (const [code] of targetByCountry) {
    ensureCountry(code);
  }

  let totalTracked = 0;
  let totalContacted = 0;
  let totalWonDistributors = 0;
  let totalUnreadReplies = 0;

  for (const c of cards) {
    if (c.trackingStage === "DROPPED") continue;
    const summary = ensureCountry(c.countryCode);
    summary.trackedCount++;
    totalTracked++;
    if (c.trackingStage in summary.stageCounts) {
      summary.stageCounts[c.trackingStage as ActiveTrackingStage]++;
    }
    if (isContactedStage(c.trackingStage)) {
      summary.contactedCount++;
      totalContacted++;
    }
    if (
      c.trackingStage === "REPLIED" ||
      c.trackingStage === "NEGOTIATE" ||
      c.trackingStage === "VISIT"
    ) {
      summary.repliedCount++;
    }
    if (c.trackingStage === "NEGOTIATE") summary.negotiatingCount++;
    if (c.trackingStage === "VISIT") summary.videoCallCount++;
    if (c.crmCompanyId) {
      summary.wonCount++;
      totalWonDistributors++;
    }
    if (c.hasUnreadReply) {
      summary.unreadReplyCount++;
      totalUnreadReplies++;
    }
  }

  let totalOutreachQuota = 0;
  let totalDistributorTarget = 0;
  let totalRevenueTargetThb = 0;
  let targetCountriesCount = 0;
  for (const t of rawTargets) {
    if (t.outreachQuota > 0 || t.distributorTarget > 0 || t.revenueTargetThb > 0) {
      targetCountriesCount++;
    }
    totalOutreachQuota += t.outreachQuota;
    totalDistributorTarget += t.distributorTarget;
    totalRevenueTargetThb += t.revenueTargetThb;
  }

  return {
    targetYear,
    cards,
    archivedCount,
    tags: rawTags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      usageCount: t._count.entities,
    })),
    owners,
    countrySummaries,
    crmExportedCountries,
    mocRankingsByHs,
    annualTotals: {
      totalTracked,
      totalContacted,
      totalOutreachQuota,
      totalWonDistributors,
      totalDistributorTarget,
      totalRevenueTargetThb,
      totalUnreadReplies,
      targetCountriesCount,
    },
    inboxUnrepliedCount,
    gmailStatus,
  };
}
