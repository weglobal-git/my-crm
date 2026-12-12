import "server-only";

import prisma from "@/lib/prisma";
import { resolveCountryFromDeal } from "@/lib/dashboard/sales-overview";
import { EXPORT_HS_OPTIONS, getCountryDisplayName } from "./constants";
import { pickPrimarySourceType } from "./plan-snapshot";
import {
  getDefaultTargetYear,
  isContactedStage,
  normalizeHomeworkChecklist,
  normalizeTrackingStage,
  TRACKING_ACTIVITY_TYPES,
  type ActiveTrackingStage,
  type ExportTrackingSnapshot,
  type TrackingActivityDto,
  type TrackingActivityType,
  type TrackingCardDto,
  type TrackingCountrySummaryDto,
  type TrackingCountryTargetDto,
  type TrackingCrmCountryDto,
  type TrackingMocCountryRankDto,
} from "./core/tracking-types";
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
    rawOwners,
    gmailStatus,
    crmWonDeals,
    latestMocPeriod,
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
      prisma.user.findMany({
        where: {
          isAiSystemUser: false,
          OR: [
            { role: "ADMIN" },
            { role: "MANAGEMENT" },
            { departments: { some: { name: { contains: "Export", mode: "insensitive" } } } },
          ],
        },
        select: { id: true, name: true, email: true, image: true },
        orderBy: { name: "asc" },
      }),
      getGmailConnectionStatus(),
      prisma.opportunity.findMany({
        where: {
          type: "SALES_DEAL",
          status: "WON",
          value: { gt: 0 },
        },
        select: {
          id: true,
          companyId: true,
          company: {
            select: {
              name: true,
              displayName: true,
              country: true,
              addresses: { select: { country: true }, take: 1 },
            },
          },
        },
      }),
      prisma.exportMocStat.findFirst({
        orderBy: [{ year: "desc" }, { month: "desc" }],
        select: { year: true, month: true },
      }),
    ]);

  // Fetch per-HS6 Thailand export rankings for the latest MOC period (0ms client switching)
  const hs6Codes = EXPORT_HS_OPTIONS.filter((h) => h.code !== "ALL").map(
    (h) => h.code
  );
  const mocRows = latestMocPeriod
    ? await prisma.exportMocStat.findMany({
        where: {
          year: latestMocPeriod.year,
          month: latestMocPeriod.month,
          hsCode: { in: hs6Codes },
        },
        select: {
          hsCode: true,
          countryCode: true,
          countryNameEn: true,
          accValueThb: true,
        },
      })
    : [];

  const mocByHsMap = new Map<
    string,
    Map<string, { countryName: string; thExportYtdThb: number }>
  >();
  mocByHsMap.set("ALL", new Map());
  for (const code of hs6Codes) mocByHsMap.set(code, new Map());

  for (const row of mocRows) {
    const cc = row.countryCode.toUpperCase();
    if (cc === "TH" || cc === "XX" || cc === "ZZ") continue;
    const val = Number(row.accValueThb || 0);
    if (val <= 0) continue;
    const displayName = getCountryDisplayName(cc) || row.countryNameEn || cc;

    const addToBucket = (bucketKey: string) => {
      const bucket = mocByHsMap.get(bucketKey);
      if (!bucket) return;
      const existing = bucket.get(cc);
      if (existing) {
        existing.thExportYtdThb += val;
      } else {
        bucket.set(cc, { countryName: displayName, thExportYtdThb: val });
      }
    };

    addToBucket("ALL");
    addToBucket(row.hsCode);
  }

  const mocRankingsByHs: Record<string, TrackingMocCountryRankDto[]> = {};
  for (const [hsKey, countryMap] of mocByHsMap.entries()) {
    mocRankingsByHs[hsKey] = Array.from(countryMap.entries())
      .map(([countryCode, info]) => ({
        countryCode,
        countryName: info.countryName,
        thExportYtdThb: info.thExportYtdThb,
      }))
      .sort((a, b) => b.thExportYtdThb - a.thExportYtdThb);
  }

  // Aggregate exact human interaction count & latest human contact timestamp per card (ignores STAGE_CHANGE / SYSTEM)
  const trackedIds = trackedEntities.map((e) => e.id);
  const humanInteractionRows =
    trackedIds.length > 0
      ? await prisma.exportEntityActivity.groupBy({
          by: ["entityId"],
          where: {
            entityId: { in: trackedIds },
            isDeleted: false,
            activityType: { notIn: ["STAGE_CHANGE", "SYSTEM"] },
          },
          _count: { _all: true },
          _max: { createdAt: true },
        })
      : [];
  const humanStatMap = new Map(
    humanInteractionRows.map((row) => [
      row.entityId,
      {
        count: row._count._all,
        latestAt: row._max.createdAt,
      },
    ])
  );

  const cards: TrackingCardDto[] = trackedEntities.map((e) => {
    const humanStat = humanStatMap.get(e.id);
    const contactDates = [
      e.lastEmailSentAt,
      e.lastReplyAt,
      humanStat?.latestAt ?? null,
    ].filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())));
    const latestContact =
      contactDates.length > 0
        ? new Date(Math.max(...contactDates.map((d) => d.getTime()))).toISOString()
        : null;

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
    hasUnreadReply: e.hasUnreadReply,
    trackedAt: e.trackedAt ? e.trackedAt.toISOString() : null,
    activityCount: e._count.trackingActivities,
    interactionCount: humanStat?.count ?? 0,
    lastContactedAt: latestContact,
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

  // Aggregate WON CRM sales countries with actual revenue (value > 0), using Dashboard's exact country resolver
  const crmCountryMap = new Map<
    string,
    { countryCode: string; countryName: string; dealCount: number; accounts: Set<string> }
  >();
  for (const deal of crmWonDeals) {
    const resolved = resolveCountryFromDeal({
      id: deal.id,
      topic: "",
      status: "WON",
      value: null,
      currency: null,
      goodsLoadingDate: null,
      companyId: deal.companyId,
      company: deal.company,
    });
    if (resolved.code === "TH") continue;
    const entry = crmCountryMap.get(resolved.code) || {
      countryCode: resolved.code,
      countryName: resolved.name,
      dealCount: 0,
      accounts: new Set<string>(),
    };
    entry.dealCount += 1;
    if (deal.companyId) {
      entry.accounts.add(deal.companyId);
    } else if (deal.company?.name) {
      entry.accounts.add(deal.company.name);
    }
    crmCountryMap.set(resolved.code, entry);
  }
  const crmExportedCountries: TrackingCrmCountryDto[] = Array.from(
    crmCountryMap.values()
  )
    .map((entry) => ({
      countryCode: entry.countryCode,
      countryName: entry.countryName,
      dealCount: entry.dealCount,
      accountCount: entry.accounts.size,
    }))
    .sort((a, b) => b.dealCount - a.dealCount || a.countryName.localeCompare(b.countryName));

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
    owners: rawOwners.map((u) => ({
      id: u.id,
      name: u.name || u.email || "Staff",
      email: u.email,
      image: u.image,
    })),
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
    gmailStatus,
  };
}
