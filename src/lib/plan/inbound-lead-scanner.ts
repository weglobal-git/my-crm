import "server-only";

import type { ContactType } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { calculateGeminiTokenCost } from "@/lib/ai/usage-meter-core";
import {
  CRM_CACHE_TAGS,
  invalidateCrmExportPlanTags,
  invalidateCrmTags,
} from "@/lib/cache/crm-cache";
import { getResolvedExportApiSecrets } from "./config";
import { getCountryDisplayName } from "./constants";
import { resolveOrCreateEntity, upsertEntityContact } from "./core/entity-resolver";
import { mapWithConcurrency } from "./core/gmail-helpers";
import {
  buildCompactInboundLeadPrompt,
  computeInboundQueuePriority,
  CURRENT_CLASSIFIER_VERSION,
  CURRENT_PREFILTER_VERSION,
  extractAttachmentFilenames,
  extractSenderDisplayName,
  INBOUND_LEAD_TRIAGE_SCHEMA,
  INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
  isActionableReplyCategory,
  resolveCountryNameToIso2,
  shouldSkipInboundZeroToken,
  type InboundAiCategory,
  type InboundLeadAiResult,
  type InboundSourceType,
} from "./core/inbound-lead-triage";
import { loadInboundMutedMatchers } from "./inbound-muted-domains";
import { refreshInboundReplyStatuses } from "./inbound-reply-service";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
  normalizeTrackingGoal,
  type TrackingGoal,
} from "./core/tracking-types";
import { syncSingleExportContactToCrmCompany } from "./crm-account-sync";
import {
  extractGmailBodyText,
  getAuthenticatedGmailClient,
  type GmailMimePart,
} from "./gmail-client";
import { notifyNewInboundLead } from "./gmail-watchdog";

export interface InboundLeadScanOptions {
  trigger: "CRON" | "MANUAL";
  maxAiPerRun?: number;
  lookbackDays?: number;
}

export interface InboundLeadScanResult {
  runId: string | null;
  skippedReason?: string;
  emailsScanned: number;
  alreadyLoggedCount: number;
  skippedZeroToken: number;
  aiAnalyzedCount: number;
  deferredToNextRun: number;
  leadsCreated: number;
  retailFiltered: number;
  partnersFound: number;
  spamIgnored: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
}

const PREFILTER_REASON_TH: Record<string, string> = {
  INTERNAL_SB_TEAM: "ข้ามอัตโนมัติ (0 Token): อีเมลภายในทีม SB Interlab",
  INTERNAL_TEST_FORM: "ข้ามอัตโนมัติ (0 Token): แบบฟอร์มทดสอบภายในทีม SB",
  AUTOMATED_OR_NEWSLETTER: "ข้ามอัตโนมัติ (0 Token): จดหมายข่าว/อีเมลอัตโนมัติ (Newsletter/No-reply)",
  PLATFORM_OR_CARRIER_SYSTEM: "ข้ามอัตโนมัติ (0 Token): แจ้งเตือนจากระบบ/สายเรือ/ธนาคาร",
  ALREADY_TRACKED_ENTITY: "ข้ามอัตโนมัติ (0 Token): บริษัทนี้อยู่บนบอร์ด Tracking แล้ว (เข้า Reply Sync)",
  EXISTING_CRM_ACCOUNT: "ข้ามอัตโนมัติ (0 Token): มีชื่ออยู่ในฐานข้อมูลลูกค้า/คู่ค้า CRM เดิมแล้ว",
  OPERATIONAL_LOGISTICS_OR_INTERNAL: "ข้ามอัตโนมัติ (0 Token): อีเมลงานเอกสารขนส่ง/B/L/Operation ปกติ",
  MUTED_OPERATIONAL_OR_VENDOR: "ข้ามอัตโนมัติ (0 Token): โดเมนคู่ค้าเดิม/ผู้ขายบริการที่ปิดแจ้งเตือนไว้",
  MISSING_SENDER_EMAIL: "ข้ามอัตโนมัติ (0 Token): ไม่พบอีเมลผู้ส่งที่ถูกต้อง",
};

function getHeader(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  const hit = headers.find((h) => h.name?.toLowerCase() === target);
  return hit?.value ?? null;
}

function cleanDomainFromUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split(":")[0];
  return cleaned && cleaned.includes(".") ? cleaned : null;
}

function deriveFallbackCompanyName(params: {
  companyName?: string | null;
  senderName?: string | null;
  email?: string | null;
}): string {
  if (params.companyName?.trim()) return params.companyName.trim().slice(0, 140);
  const corpDomain = extractCorporateDomainFromEmail(params.email);
  if (corpDomain) {
    const stem = corpDomain.split(".")[0] || corpDomain;
    return stem
      .split(/[-_]+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join(" ");
  }
  if (params.senderName?.trim()) return params.senderName.trim().slice(0, 140);
  if (params.email?.trim()) return params.email.split("@")[0];
  return "Inbound Export Prospect";
}

/**
 * Promotes an inbound lead (from automatic B2B classification OR manual 1-click button
 * in the Screening Report) into an ExportEntity placed in the `Leads` Kanban column.
 */
async function createOrAttachLeadEntity(params: {
  sourceType: InboundSourceType;
  companyName: string;
  countryCode: string;
  senderName: string | null;
  fromEmail: string | null;
  phone: string | null;
  subject: string;
  snippet: string;
  gmailMessageId: string;
  gmailThreadId: string | null;
  emailDate: Date;
  trackingGoal: TrackingGoal;
  aiScore: number;
  reasonTh: string;
  ownerId?: string | null;
}): Promise<{ entityId: string; createdNew: boolean }> {
  const iso2 = /^[A-Z]{2}$/.test(params.countryCode.toUpperCase())
    ? params.countryCode.toUpperCase()
    : "ZZ";
  const corpDomain = extractCorporateDomainFromEmail(params.fromEmail);
  const website = corpDomain ? `https://${corpDomain}` : null;

  const resolved = await resolveOrCreateEntity(prisma, {
    countryCode: iso2,
    canonicalName: params.companyName,
    sourceTier: "T5_VERIFIED_CONTACT_API",
    sourceLabel: params.sourceType === "WEBFLOW_FORM" ? "WEBFLOW_FORM" : "INBOUND_GMAIL",
    generalEmail: params.fromEmail,
    phone: params.phone,
    website,
    rootDomain: corpDomain,
    entityRole:
      params.trackingGoal === "SERVICE_PARTNER"
        ? "LOGISTICS_OR_FORWARDER"
        : params.trackingGoal === "OEM_ODM"
          ? "BRAND_OWNER_OEM"
          : "DISTRIBUTOR_IMPORTER",
    obmFit: params.trackingGoal !== "SERVICE_PARTNER",
    oemFit: params.trackingGoal === "OEM_ODM",
    qualificationSummaryTh: params.reasonTh,
    source: {
      sourceType: params.sourceType === "WEBFLOW_FORM" ? "WEBFLOW_FORM" : "INBOUND_GMAIL",
      sourceRecordKey: `gmail:${params.gmailMessageId}`,
      rawEntityName: params.companyName,
      confidenceScore: Math.max(55, Math.min(95, params.aiScore || 75)),
      sourceSnapshotJson: {
        subject: params.subject.slice(0, 180),
        fromEmail: params.fromEmail,
        senderName: params.senderName,
        aiScore: params.aiScore,
        reasonTh: params.reasonTh,
      },
    },
  });

  if (params.fromEmail || params.senderName || params.phone) {
    await upsertEntityContact(
      prisma,
      resolved.entityId,
      {
        contactType: params.senderName ? "PERSON" : "ROLE_INBOX",
        fullName: params.senderName,
        email: params.fromEmail,
        phone: params.phone,
        emailStatus: params.fromEmail ? "VERIFIED" : "UNVERIFIED",
        sourceProvider:
          params.sourceType === "WEBFLOW_FORM" ? "WEBFLOW_FORM" : "GMAIL_AUTO_CAPTURE",
        confidence: 92,
        verifiedAt: new Date(),
      },
      "T5_VERIFIED_CONTACT_API",
      { entityRootDomain: corpDomain, countryCode: iso2 }
    ).catch(() => undefined);
  }

  const existingEntity = await prisma.exportEntity.findUnique({
    where: { id: resolved.entityId },
    select: {
      trackingStage: true,
      trackingOwnerId: true,
      trackedAt: true,
      lastReplyAt: true,
      baseFitScore: true,
    },
  });

  const now = new Date();
  const nextReplyAt =
    existingEntity?.lastReplyAt && existingEntity.lastReplyAt > params.emailDate
      ? existingEntity.lastReplyAt
      : params.emailDate;

  await prisma.exportEntity.update({
    where: { id: resolved.entityId },
    data: {
      trackingStage: existingEntity?.trackingStage || "PITCH_SENT",
      leadOrigin: params.sourceType,
      trackingGoal: params.trackingGoal,
      trackingOwnerId: existingEntity?.trackingOwnerId || params.ownerId || null,
      trackedAt: existingEntity?.trackedAt || now,
      hasUnreadReply: true,
      lastReplyAt: nextReplyAt,
      lastActivityAt: now,
      lastActivitySnippet: `${params.sourceType === "WEBFLOW_FORM" ? "Webflow Form" : "Inbound"}: ${params.reasonTh}`.slice(
        0,
        140
      ),
      baseFitScore: Math.max(existingEntity?.baseFitScore || 0, params.aiScore || 0),
    },
  });

  // Log initial inbound message idempotently
  await prisma.exportEntityActivity
    .upsert({
      where: {
        entityId_gmailMessageId: {
          entityId: resolved.entityId,
          gmailMessageId: params.gmailMessageId,
        },
      },
      create: {
        entityId: resolved.entityId,
        userId: null,
        activityType: "EMAIL_REPLY",
        content: `[${params.sourceType === "WEBFLOW_FORM" ? "Webflow Contact Form" : "Inbound Lead"} · Score ${params.aiScore}]\n${params.reasonTh}\n\n${params.snippet}`.slice(
          0,
          1400
        ),
        emailSubject: params.subject.slice(0, 200),
        emailFrom: params.fromEmail || "inbound",
        gmailThreadId: params.gmailThreadId,
        gmailMessageId: params.gmailMessageId,
        createdAt: params.emailDate,
      },
      update: {},
    })
    .catch(() => undefined);

  return { entityId: resolved.entityId, createdNew: resolved.action === "CREATED" };
}

/**
 * Stores a small-order retail or non-immediate inbound contact directly into
 * CRM Future Pool (Company status = UNQUALIFIED, Contact isActive = false)
 * so /contact stays cleanly organized while preserving the contact database.
 */
async function saveInboundContactToFuturePool(params: {
  companyName: string;
  countryCode: string | null;
  senderName: string | null;
  fromEmail: string | null;
  phone: string | null;
  reasonTh: string;
  accountType?: ContactType;
}): Promise<string | null> {
  const cleanEmail = extractEmailAddress(params.fromEmail);
  if (!cleanEmail && !params.phone) return null;

  const targetType: ContactType = params.accountType ?? "CUSTOMER";
  const countryName = params.countryCode
    ? getCountryDisplayName(params.countryCode)
    : "International";

  let existingCompany = cleanEmail
    ? await prisma.company.findFirst({
        where: {
          OR: [
            { email: { equals: cleanEmail, mode: "insensitive" } },
            { contacts: { some: { email: { equals: cleanEmail, mode: "insensitive" } } } },
          ],
        },
        select: { id: true },
      })
    : null;

  if (!existingCompany) {
    existingCompany = await prisma.company.findFirst({
      where: { name: { equals: params.companyName, mode: "insensitive" } },
      select: { id: true },
    });
  }

  let companyId: string;
  if (existingCompany) {
    companyId = existingCompany.id;
  } else {
    const created = await prisma.company.create({
      data: {
        name: params.companyName,
        email: cleanEmail,
        emails: cleanEmail ? [cleanEmail] : [],
        phone: params.phone,
        phones: params.phone ? [params.phone] : [],
        country: countryName,
        type: targetType,
        status: "UNQUALIFIED",
        notes: `[Export Radar · Future Pool] ${params.reasonTh}`.slice(0, 500),
      },
      select: { id: true },
    });
    companyId = created.id;
  }

  await syncSingleExportContactToCrmCompany(prisma, {
    crmCompanyId: companyId,
    fullName: params.senderName || params.companyName,
    email: cleanEmail,
    phone: params.phone,
    accountMode: "FUTURE_POOL",
    accountType: targetType,
  });

  invalidateCrmTags([CRM_CACHE_TAGS.contactFacets]);
  return companyId;
}

/**
 * Main Inbound Gmail + Webflow Contact Form AI Screening Engine.
 * Invoked every 15m by /api/cron/export-gmail-watchdog AND on-demand from the Report modal.
 */
export async function runInboundGmailLeadScan(
  options: InboundLeadScanOptions
): Promise<InboundLeadScanResult> {
  const startedAt = Date.now();
  const maxAiPerRun = Math.max(1, Math.min(20, options.maxAiPerRun ?? 5));
  const lookbackDays = Math.max(1, Math.min(30, options.lookbackDays ?? 7));

  const auth = await getAuthenticatedGmailClient();
  if (!auth) {
    return {
      runId: null,
      skippedReason: "GMAIL_NOT_CONNECTED",
      emailsScanned: 0,
      alreadyLoggedCount: 0,
      skippedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredToNextRun: 0,
      leadsCreated: 0,
      retailFiltered: 0,
      partnersFound: 0,
      spamIgnored: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    };
  }

  const { gmail, emailAddress: myEmail, connectedByUserId } = auth;

  // 1. Dual-Watermark Forward Cursor: use Gmail history.list (O(delta)) when CRON has a saved historyId
  const syncState = await prisma.exportInboxSyncState
    .findUnique({ where: { id: "export_gmail_sync" } })
    .catch(() => null);

  let latestHistoryId: string | null = null;
  let candidateIds: string[] = [];
  let usedHistoryCursor = false;

  if (options.trigger === "CRON" && syncState?.lastHistoryId) {
    try {
      const hRes = await gmail.users.history.list({
        userId: "me",
        startHistoryId: syncState.lastHistoryId,
        historyTypes: ["messageAdded"],
        labelId: "INBOX",
        maxResults: 60,
      });
      latestHistoryId = hRes.data.historyId || syncState.lastHistoryId;
      const addedSet = new Set<string>();
      for (const h of hRes.data.history || []) {
        for (const ma of h.messagesAdded || []) {
          const mid = ma.message?.id;
          const labels = ma.message?.labelIds || [];
          if (mid && !labels.includes("SENT")) addedSet.add(mid);
        }
      }
      candidateIds = Array.from(addedSet);
      usedHistoryCursor = true;
    } catch {
      // History ID expired (404) or transient error -> safely fall back to lookback query
      usedHistoryCursor = false;
    }
  }

  if (!usedHistoryCursor) {
    const [listRes, profRes] = await Promise.all([
      gmail.users.messages.list({
        userId: "me",
        q: `in:inbox newer_than:${lookbackDays}d -from:me`,
        maxResults: 45,
      }),
      gmail.users.getProfile({ userId: "me" }).catch(() => null),
    ]);
    latestHistoryId = profRes?.data?.historyId || syncState?.lastHistoryId || null;
    candidateIds = (listRes.data.messages || [])
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id));
  }

  if (latestHistoryId) {
    await prisma.exportInboxSyncState
      .upsert({
        where: { id: "export_gmail_sync" },
        create: {
          id: "export_gmail_sync",
          lastHistoryId: latestHistoryId,
          lastForwardSyncAt: new Date(),
        },
        update: {
          lastHistoryId: latestHistoryId,
          lastForwardSyncAt: new Date(),
        },
      })
      .catch(() => undefined);
  }

  if (candidateIds.length === 0) {
    await refreshInboundReplyStatuses({ limit: 15 }).catch(() => undefined);
    const run = await prisma.exportInboundScanRun.create({
      data: {
        trigger: options.trigger,
        emailsScanned: 0,
        latencyMs: Date.now() - startedAt,
        notes: usedHistoryCursor
          ? `Delta sync (historyId ${latestHistoryId}): 0 new messages`
          : "No new inbox messages in lookback window",
      },
      select: { id: true },
    });
    return {
      runId: run.id,
      emailsScanned: 0,
      alreadyLoggedCount: 0,
      skippedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredToNextRun: 0,
      leadsCreated: 0,
      retailFiltered: 0,
      partnersFound: 0,
      spamIgnored: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 2. Filter out already-logged gmailMessageIds BEFORE fetching full messages
  const alreadyRows = await prisma.exportInboundEmailLog.findMany({
    where: { gmailMessageId: { in: candidateIds } },
    select: { gmailMessageId: true },
  });
  const alreadySet = new Set(alreadyRows.map((r) => r.gmailMessageId));
  const unseenIds = candidateIds.filter((id) => !alreadySet.has(id)).slice(0, 25);

  if (unseenIds.length === 0) {
    const run = await prisma.exportInboundScanRun.create({
      data: {
        trigger: options.trigger,
        emailsScanned: 0,
        latencyMs: Date.now() - startedAt,
        notes: `All ${candidateIds.length} recent inbox messages already screened`,
      },
      select: { id: true },
    });
    return {
      runId: run.id,
      emailsScanned: 0,
      alreadyLoggedCount: candidateIds.length,
      skippedZeroToken: 0,
      aiAnalyzedCount: 0,
      deferredToNextRun: 0,
      leadsCreated: 0,
      retailFiltered: 0,
      partnersFound: 0,
      spamIgnored: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    };
  }

  // 3. Load tracked entities + QUALIFIED CRM accounts (never drop Future Pool UNQUALIFIED contacts) + muted matchers + Gemini key
  const [trackedEntities, crmCompanies, crmContacts, mutedMatchers, secrets] =
    await Promise.all([
      prisma.exportEntity.findMany({
        where: { status: "ACTIVE", trackingStage: { not: null } },
        select: {
          generalEmail: true,
          rootDomain: true,
          website: true,
          contacts: { select: { email: true } },
        },
      }),
      prisma.company.findMany({
        where: { status: "QUALIFIED" },
        select: { email: true, emails: true },
      }),
      prisma.contact.findMany({
        where: { isActive: true, company: { status: "QUALIFIED" } },
        select: { email: true, emails: true },
      }),
      loadInboundMutedMatchers(),
      getResolvedExportApiSecrets(),
    ]);

  const trackedEmails = new Set<string>();
  const trackedDomains = new Set<string>();
  for (const e of trackedEntities) {
    const ge = extractEmailAddress(e.generalEmail);
    if (ge) trackedEmails.add(ge);
    for (const c of e.contacts) {
      const ce = extractEmailAddress(c.email);
      if (ce) trackedEmails.add(ce);
    }
    const dom =
      e.rootDomain?.toLowerCase().trim() ||
      cleanDomainFromUrl(e.website) ||
      extractCorporateDomainFromEmail(e.generalEmail);
    if (dom) trackedDomains.add(dom);
  }

  const existingCrmEmails = new Set<string>();
  const existingCrmDomains = new Set<string>();
  for (const c of crmCompanies) {
    for (const raw of [c.email, ...c.emails]) {
      const em = extractEmailAddress(raw);
      if (em) {
        existingCrmEmails.add(em);
        const cd = extractCorporateDomainFromEmail(em);
        if (cd) existingCrmDomains.add(cd);
      }
    }
  }
  for (const ct of crmContacts) {
    for (const raw of [ct.email, ...ct.emails]) {
      const em = extractEmailAddress(raw);
      if (em) {
        existingCrmEmails.add(em);
        const cd = extractCorporateDomainFromEmail(em);
        if (cd) existingCrmDomains.add(cd);
      }
    }
  }

  const geminiKey =
    secrets.geminiApiKey ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "";

  // 4. Create the Scan Run record upfront so all email logs link directly to it
  const scanRun = await prisma.exportInboundScanRun.create({
    data: { trigger: options.trigger },
    select: { id: true },
  });

  // 5. Fetch unseen Gmail messages with bounded concurrency (5)
  const fetchedMessages = await mapWithConcurrency(unseenIds, 5, async (msgId) => {
    try {
      const res = await gmail.users.messages.get({
        userId: "me",
        id: msgId,
        format: "full",
      });
      const headers = res.data.payload?.headers;
      const fromRaw = getHeader(headers, "From") || "";
      const subject = getHeader(headers, "Subject") || "(No subject)";
      const messageIdHeader = getHeader(headers, "Message-ID");
      const referencesHeader = getHeader(headers, "References");
      const autoSubmitted = getHeader(headers, "Auto-Submitted");
      const precedence = getHeader(headers, "Precedence");
      const listUnsubscribe = getHeader(headers, "List-Unsubscribe");
      const snippet = (res.data.snippet || "").trim();
      const bodyText =
        extractGmailBodyText(res.data.payload as GmailMimePart | undefined) || snippet;
      const attachmentNames = extractAttachmentFilenames(res.data.payload);
      const dateMs = res.data.internalDate ? Number(res.data.internalDate) : Date.now();
      return {
        id: msgId,
        threadId: res.data.threadId || null,
        messageIdHeader,
        referencesHeader,
        fromRaw,
        subject,
        autoSubmitted,
        precedence,
        listUnsubscribe,
        snippet,
        bodyText,
        attachmentNames,
        emailDate: Number.isFinite(dateMs) ? new Date(dateMs) : new Date(),
      };
    } catch {
      return null;
    }
  });

  const validMessages = fetchedMessages.filter(
    (m): m is NonNullable<typeof m> => Boolean(m)
  );

  let emailsScanned = 0;
  let skippedZeroToken = 0;
  let aiAnalyzedCount = 0;
  let deferredToNextRun = 0;
  let leadsCreated = 0;
  let retailFiltered = 0;
  let partnersFound = 0;
  let spamIgnored = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;

  const adapter = geminiKey.trim() ? aiGateway.getAdapter("GOOGLE_GEMINI") : null;

  // Phase A: Zero-Token Pre-Filter across all fetched messages first
  const aiQueue: Array<{
    msg: (typeof validMessages)[number];
    pre: ReturnType<typeof shouldSkipInboundZeroToken>;
    priority: number;
  }> = [];

  for (const msg of validMessages) {
    emailsScanned++;

    const pre = shouldSkipInboundZeroToken({
      fromRaw: msg.fromRaw,
      subject: msg.subject,
      bodyText: msg.bodyText,
      myEmail,
      autoSubmitted: msg.autoSubmitted,
      precedence: msg.precedence,
      listUnsubscribe: msg.listUnsubscribe,
      trackedEmails,
      trackedDomains,
      existingCrmEmails,
      existingCrmDomains,
      mutedEmails: mutedMatchers.mutedEmails,
      mutedDomains: mutedMatchers.mutedDomains,
    });

    // Layer 1: Zero-Token Pre-Filter Hit -> log once at 0 tokens so we never re-fetch
    if (pre.skip) {
      skippedZeroToken++;
      await prisma.exportInboundEmailLog
        .create({
          data: {
            runId: scanRun.id,
            gmailMessageId: msg.id,
            gmailThreadId: msg.threadId,
            gmailMessageIdHeader: msg.messageIdHeader,
            gmailReferencesHeader: msg.referencesHeader,
            sourceType: pre.sourceType,
            fromEmail: pre.effectiveEmail || msg.fromRaw.slice(0, 120),
            senderName: extractSenderDisplayName(msg.fromRaw),
            subject: msg.subject.slice(0, 220),
            snippet: msg.snippet.slice(0, 400),
            aiCategory: "SKIPPED_PREFILTER",
            aiScore: 0,
            aiReasonTh:
              PREFILTER_REASON_TH[pre.reason || ""] ||
              `ข้ามอัตโนมัติ (0 Token): ${pre.reason || "PREFILTER"}`,
            tokensUsed: 0,
            modelUsed: "zero-token-prefilter",
            replyStatus: "NOT_NEEDED",
            prefilterRuleVersion: CURRENT_PREFILTER_VERSION,
            classifierVersion: CURRENT_CLASSIFIER_VERSION,
            emailDate: msg.emailDate,
          },
        })
        .catch(() => undefined);
      continue;
    }

    aiQueue.push({
      msg,
      pre,
      priority: computeInboundQueuePriority({
        isWebflow: pre.isWebflow,
        subject: msg.subject,
        snippet: msg.snippet,
        effectiveDomain: pre.effectiveDomain,
      }),
    });
  }

  // Phase B: Priority sort so Webflow Forms & genuine buyer inquiries NEVER starve behind low-signal mail
  aiQueue.sort(
    (a, b) =>
      b.priority - a.priority || b.msg.emailDate.getTime() - a.msg.emailDate.getTime()
  );

  for (const { msg, pre } of aiQueue) {
    // Respect per-run AI cap (defer overflow cleanly to the next 15m run)
    if (aiAnalyzedCount >= maxAiPerRun || !adapter) {
      deferredToNextRun++;
      continue;
    }

    // Layer 2: Ultra-Low-Token Gemini Classification (v3 with Directional Test + Attachments)
    const compactPrompt = buildCompactInboundLeadPrompt({
      sourceType: pre.sourceType,
      fromRaw: msg.fromRaw,
      subject: msg.subject,
      bodyText: msg.bodyText,
      parsedWebflow: pre.parsedWebflow,
      attachmentNames: msg.attachmentNames,
    });

    let modelUsed = "gemini-3.1-flash-lite";
    let aiData: InboundLeadAiResult | null = null;
    let msgInputTokens = 0;
    let msgOutputTokens = 0;
    let msgTotalTokens = 0;

    try {
      const res = await adapter.generateStructured<InboundLeadAiResult>({
        providerKey: "GOOGLE_GEMINI", usageFeature: "radar_inbound_triage",
        modelId: modelUsed,
        secretKey: geminiKey.trim(),
        systemInstruction: INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
        prompt: compactPrompt,
        schema: INBOUND_LEAD_TRIAGE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 320,
        timeoutMs: 12_000,
      });
      aiData = res.data;
      msgInputTokens = res.usage.inputTokens || 0;
      msgOutputTokens = res.usage.outputTokens || 0;
      msgTotalTokens = res.usage.totalTokens || msgInputTokens + msgOutputTokens;
    } catch {
      try {
        modelUsed = "gemini-2.5-flash";
        const res = await adapter.generateStructured<InboundLeadAiResult>({
          providerKey: "GOOGLE_GEMINI", usageFeature: "radar_inbound_triage",
          modelId: modelUsed,
          secretKey: geminiKey.trim(),
          systemInstruction: INBOUND_LEAD_TRIAGE_SYSTEM_INSTRUCTION,
          prompt: compactPrompt,
          schema: INBOUND_LEAD_TRIAGE_SCHEMA,
          temperature: 0.1,
          maxOutputTokens: 320,
          timeoutMs: 15_000,
        });
        aiData = res.data;
        msgInputTokens = res.usage.inputTokens || 0;
        msgOutputTokens = res.usage.outputTokens || 0;
        msgTotalTokens = res.usage.totalTokens || msgInputTokens + msgOutputTokens;
      } catch (err) {
        console.warn(
          "[INBOUND-LEAD-SCANNER] Gemini triage failed for message",
          msg.id,
          err instanceof Error ? err.message : err
        );
        continue;
      }
    }

    aiAnalyzedCount++;
    inputTokens += msgInputTokens;
    outputTokens += msgOutputTokens;
    totalTokens += msgTotalTokens;

    const wf = pre.parsedWebflow;
    const category: InboundAiCategory =
      aiData.category === "B2B_BUYER_LEAD" ||
      aiData.category === "PARTNER_SERVICE" ||
      aiData.category === "RETAIL_SMALL_ORDER" ||
      aiData.category === "OPERATIONAL_EXISTING" ||
      aiData.category === "SPAM_VENDOR"
        ? aiData.category
        : "SPAM_VENDOR";
    const aiScore = Math.max(0, Math.min(100, Math.round(Number(aiData.score) || 0)));
    const trackingGoal = normalizeTrackingGoal(aiData.trackingGoal);
    const senderName =
      wf?.fullName ||
      aiData.senderName?.trim() ||
      extractSenderDisplayName(msg.fromRaw) ||
      null;
    const companyName =
      wf?.companyName ||
      (aiData.companyName?.trim() ? aiData.companyName.trim() : null) ||
      (pre.effectiveDomain
        ? deriveFallbackCompanyName({ email: pre.effectiveEmail })
        : null);
    const countryCode =
      wf?.countryCode ||
      resolveCountryNameToIso2(aiData.countryCode) ||
      null;
    const reasonTh =
      (aiData.reasonTh || "").trim().slice(0, 220) ||
      "คัดกรองโดย AI Inbound Watchdog";

    let linkedEntityId: string | null = null;
    let crmCompanyId: string | null = null;

    if (category === "B2B_BUYER_LEAD" && aiScore >= 50) {
      const displayCompany = deriveFallbackCompanyName({
        companyName,
        senderName,
        email: pre.effectiveEmail,
      });
      const leadRes = await createOrAttachLeadEntity({
        sourceType: pre.sourceType,
        companyName: displayCompany,
        countryCode: countryCode || "ZZ",
        senderName,
        fromEmail: pre.effectiveEmail,
        phone: wf?.phone || null,
        subject: msg.subject,
        snippet: (wf?.message || msg.snippet || msg.bodyText).slice(0, 900),
        gmailMessageId: msg.id,
        gmailThreadId: msg.threadId,
        emailDate: msg.emailDate,
        trackingGoal,
        aiScore,
        reasonTh,
        ownerId: connectedByUserId,
      });
      linkedEntityId = leadRes.entityId;
      leadsCreated++;
      if (pre.effectiveEmail) trackedEmails.add(pre.effectiveEmail);
      if (pre.effectiveDomain) trackedDomains.add(pre.effectiveDomain);

      await notifyNewInboundLead({
        entityId: leadRes.entityId,
        companyName: displayCompany,
        countryCode: countryCode || "ZZ",
        sourceType: pre.sourceType,
        fromEmail: pre.effectiveEmail || msg.fromRaw,
        gmailMessageId: msg.id,
        reasonTh,
        aiScore,
        connectedByUserId,
      });
    } else if (category === "RETAIL_SMALL_ORDER") {
      retailFiltered++;
      const poolName = deriveFallbackCompanyName({
        companyName,
        senderName,
        email: pre.effectiveEmail,
      });
      crmCompanyId = await saveInboundContactToFuturePool({
        companyName: poolName,
        countryCode,
        senderName,
        fromEmail: pre.effectiveEmail,
        phone: wf?.phone || null,
        reasonTh,
        accountType: "CUSTOMER",
      });
    } else if (category === "PARTNER_SERVICE") {
      partnersFound++;
    } else {
      spamIgnored++;
    }

    await prisma.exportInboundEmailLog
      .create({
        data: {
          runId: scanRun.id,
          gmailMessageId: msg.id,
          gmailThreadId: msg.threadId,
          gmailMessageIdHeader: msg.messageIdHeader,
          gmailReferencesHeader: msg.referencesHeader,
          sourceType: pre.sourceType,
          fromEmail: pre.effectiveEmail || msg.fromRaw.slice(0, 120),
          senderName,
          companyName,
          countryCode,
          phone: wf?.phone || null,
          topic: wf?.topic || aiData.interestedProducts?.slice(0, 120) || null,
          subject: msg.subject.slice(0, 220),
          snippet: (wf?.message || msg.snippet || msg.bodyText).slice(0, 600),
          aiCategory: category,
          aiScore,
          aiReasonTh: reasonTh,
          tokensUsed: msgTotalTokens,
          modelUsed,
          linkedEntityId,
          crmCompanyId,
          replyStatus: isActionableReplyCategory(category, pre.sourceType)
            ? "UNREPLIED"
            : "NOT_NEEDED",
          prefilterRuleVersion: CURRENT_PREFILTER_VERSION,
          classifierVersion: CURRENT_CLASSIFIER_VERSION,
          emailDate: msg.emailDate,
        },
      })
      .catch(() => undefined);
  }

  const estimatedCostUsd = calculateGeminiTokenCost({ model: "gemini-3.1-flash-lite", inputTokens, outputTokens }).costUsd;
  const latencyMs = Date.now() - startedAt;

  await prisma.exportInboundScanRun.update({
    where: { id: scanRun.id },
    data: {
      emailsScanned,
      skippedZeroToken,
      aiAnalyzedCount,
      leadsCreated,
      retailFiltered,
      partnersFound,
      spamIgnored,
      inputTokens,
      outputTokens,
      totalTokens,
      estimatedCostUsd,
      latencyMs,
      notes:
        deferredToNextRun > 0
          ? `${deferredToNextRun} message(s) deferred to next 15m run (budget cap ${maxAiPerRun}/run)`
          : null,
    },
  });

  if (leadsCreated > 0 || retailFiltered > 0 || partnersFound > 0) {
    await refreshInboundReplyStatuses({ limit: 15 }).catch(() => undefined);
  }
  if (leadsCreated > 0) {
    invalidateCrmExportPlanTags();
  }

  return {
    runId: scanRun.id,
    emailsScanned,
    alreadyLoggedCount: alreadySet.size,
    skippedZeroToken,
    aiAnalyzedCount,
    deferredToNextRun,
    leadsCreated,
    retailFiltered,
    partnersFound,
    spamIgnored,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    latencyMs,
  };
}

/**
 * 1-click recovery action from the Inbound Screening Report:
 * promotes ANY screened email (e.g. a Partner or False Negative) directly onto the Leads Kanban column.
 */
export async function promoteInboundEmailLogToLeads(
  logId: string,
  actorUserId: string
): Promise<{ entityId: string; companyName: string }> {
  const log = await prisma.exportInboundEmailLog.findUnique({
    where: { id: logId },
  });
  if (!log) throw new Error("Inbound email log not found");

  const companyName = deriveFallbackCompanyName({
    companyName: log.companyName,
    senderName: log.senderName,
    email: log.fromEmail,
  });

  const trackingGoal: TrackingGoal =
    log.aiCategory === "PARTNER_SERVICE"
      ? "SERVICE_PARTNER"
      : "OBM_DISTRIBUTOR";

  const res = await createOrAttachLeadEntity({
    sourceType:
      log.sourceType === "WEBFLOW_FORM" ? "WEBFLOW_FORM" : "INBOUND_GMAIL",
    companyName,
    countryCode: log.countryCode || "ZZ",
    senderName: log.senderName,
    fromEmail: extractEmailAddress(log.fromEmail),
    phone: log.phone,
    subject: log.subject,
    snippet: log.snippet,
    gmailMessageId: log.gmailMessageId,
    gmailThreadId: log.gmailThreadId,
    emailDate: log.emailDate || log.createdAt,
    trackingGoal,
    aiScore: Math.max(log.aiScore, 65),
    reasonTh: log.aiReasonTh,
    ownerId: actorUserId,
  });

  await prisma.exportInboundEmailLog.update({
    where: { id: log.id },
    data: { linkedEntityId: res.entityId },
  });

  invalidateCrmExportPlanTags();
  return { entityId: res.entityId, companyName };
}

/**
 * 1-click action from the Inbound Screening Report:
 * saves a screened email sender into the CRM Future Pool (OFF / Inactive).
 */
export async function saveInboundEmailLogToFuturePool(
  logId: string
): Promise<{ crmCompanyId: string | null }> {
  const log = await prisma.exportInboundEmailLog.findUnique({
    where: { id: logId },
  });
  if (!log) throw new Error("Inbound email log not found");

  const companyName = deriveFallbackCompanyName({
    companyName: log.companyName,
    senderName: log.senderName,
    email: log.fromEmail,
  });
  const accountType: ContactType =
    log.aiCategory === "PARTNER_SERVICE" ? "PARTNER" : "CUSTOMER";

  const crmCompanyId = await saveInboundContactToFuturePool({
    companyName,
    countryCode: log.countryCode,
    senderName: log.senderName,
    fromEmail: log.fromEmail,
    phone: log.phone,
    reasonTh: log.aiReasonTh,
    accountType,
  });

  if (crmCompanyId) {
    await prisma.exportInboundEmailLog.update({
      where: { id: log.id },
      data: { crmCompanyId },
    });
  }

  return { crmCompanyId };
}
