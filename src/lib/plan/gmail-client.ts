import "server-only";

import { randomUUID } from "node:crypto";
import { google } from "googleapis";
import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { buildOpenTrackingPixelHtml, isDeliveryBounceEmail } from "./core/outreach-playbook";
import { recordExportEmailBouncesBatch, type PendingBounceInput } from "./outreach-bounce-server";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { upsertEntityContact } from "./core/entity-resolver";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
  type GmailConnectionStatusDto,
  type GmailHistoryMessageDto,
  type GmailHistoryResponseDto,
} from "./core/tracking-types";
import {
  buildChunkedGmailSearchQueries,
  doesGmailMessageBelongToEntity,
  extractSameCompanyEmailParticipants,
  isAutomatedNoiseEmail,
  isInternalTeamEmail,
  mapWithConcurrency,
  parseEmailAddressList,
  resolveStageAfterInboundReply,
  resolveStageAfterOutboundEmail,
} from "./core/gmail-helpers";
import {
  buildRichRawMimeMessage,
  extractGmailInboundAttachments,
  type GmailOutgoingAttachment,
  type GmailRawMimePartLike,
} from "@/lib/gmail/gmail-mime-core";
import { syncSingleExportContactToCrmCompany } from "./crm-account-sync";
import {
  notifyExportGmailReply,
  runExportFollowUpDueWatchdog,
  triageInboundReplyWithAi,
  upsertReferredContactFromReply,
} from "./gmail-watchdog";

import {
  deserializeStoredGmailConfig,
  serializeEncryptedGmailConfig,
  type StoredGmailMailboxConfig,
} from "@/lib/gmail/gmail-token-codec";
import {
  createCachedGmailClientByKey,
  createSharedGmailOAuthClient,
  getCompanyGmailRedirectUri,
  getSharedGmailOAuthCredentials,
  loadAllCompanyMailboxSnapshot,
  requireUserGmailClientForSend,
} from "@/lib/gmail/user-gmail-account";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  isAllowedCompanyGmailEmail,
  resolveHybridReplySafetyHeaders,
  resolveSafeGmailThreadId,
  type GmailSenderMode,
} from "@/lib/gmail/user-gmail-core";
import { deduplicateEntityGmailMessages } from "@/lib/gmail/account-gmail-core";
import { loadSkippedGmailNoiseIds, rememberSkippedGmailNoiseIds } from "./gmail-noise-skip-store";

export const EXPORT_GMAIL_CONFIG_ID = "export_plan_gmail_oauth";
type StoredGmailConfig = StoredGmailMailboxConfig;
export const getGmailRedirectUri = getCompanyGmailRedirectUri;
const getGmailOAuthCredentials = getSharedGmailOAuthCredentials;
const createGmailOAuthClient = createSharedGmailOAuthClient;

async function readStoredGmailConfig(): Promise<StoredGmailConfig | null> {
  const row = await prisma.systemConfig.findUnique({
    where: { id: EXPORT_GMAIL_CONFIG_ID },
    select: { googleRefreshToken: true },
  });
  const decoded = deserializeStoredGmailConfig(row?.googleRefreshToken);
  if (!decoded) return null;
  if (decoded.needsMigration) {
    try {
      const encrypted = serializeEncryptedGmailConfig(decoded.config);
      await prisma.systemConfig.update({
        where: { id: EXPORT_GMAIL_CONFIG_ID },
        data: { googleRefreshToken: encrypted },
      });
    } catch (err) {
      console.warn(
        "[EXPORT-GMAIL] Deferred plaintext token migration:",
        err instanceof Error ? err.message : err
      );
    }
  }
  return decoded.config;
}

async function writeStoredGmailConfig(cfg: StoredGmailConfig): Promise<void> {
  const serialized = serializeEncryptedGmailConfig(cfg);
  await prisma.systemConfig.upsert({
    where: { id: EXPORT_GMAIL_CONFIG_ID },
    create: { id: EXPORT_GMAIL_CONFIG_ID, googleRefreshToken: serialized },
    update: { googleRefreshToken: serialized },
  });
}

export async function getGmailConnectionStatus(
  origin?: string
): Promise<GmailConnectionStatusDto> {
  const configured = Boolean(getGmailOAuthCredentials());
  const [stored, snapshot] = await Promise.all([
    readStoredGmailConfig(),
    loadAllCompanyMailboxSnapshot(),
  ]);
  const primaryActive = snapshot.active[0] ?? null;
  return {
    configured,
    connected: Boolean(primaryActive),
    emailAddress: primaryActive?.emailAddress ?? stored?.emailAddress ?? null,
    lastSyncedAt: stored?.lastSyncedAt ?? primaryActive?.lastSyncedAt ?? null,
    redirectUriHint: getGmailRedirectUri(origin),
  };
}

export function buildGmailAuthUrl(origin?: string): string {
  const client = createGmailOAuthClient(origin);
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    hd: ALLOWED_COMPANY_GMAIL_DOMAIN,
    scope: [
      "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });
}

export async function completeGmailOAuthCallback(
  code: string,
  origin: string,
  userId: string
): Promise<{ emailAddress: string }> {
  const client = createGmailOAuthClient(origin);
  const { tokens } = await client.getToken(code);
  const existing = await readStoredGmailConfig();
  const refreshToken = tokens.refresh_token || existing?.refreshToken;
  if (!refreshToken) {
    throw new Error(
      "Google did not return a refresh token. Revoke prior access and reconnect with consent."
    );
  }
  client.setCredentials({
    access_token: tokens.access_token,
    refresh_token: refreshToken,
  });

  const gmail = google.gmail({ version: "v1", auth: client });
  const profile = await gmail.users.getProfile({ userId: "me" });
  const emailAddress = profile.data.emailAddress?.trim().toLowerCase();
  if (!emailAddress) {
    throw new Error("Unable to read Gmail email address from connected account.");
  }
  if (!isAllowedCompanyGmailEmail(emailAddress)) {
    throw new Error(
      `Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} company emails are permitted (${emailAddress} is not allowed).`
    );
  }

  await writeStoredGmailConfig({
    refreshToken,
    emailAddress,
    connectedByUserId: userId,
    connectedAt: new Date().toISOString(),
    lastSyncedAt: existing?.lastSyncedAt ?? null,
  });

  return { emailAddress };
}

export async function getAuthenticatedGmailClient() {
  const stored = await readStoredGmailConfig();
  if (!stored) return null;
  const client = createGmailOAuthClient();
  client.setCredentials({ refresh_token: stored.refreshToken });
  const gmail = google.gmail({ version: "v1", auth: client });
  return {
    gmail,
    emailAddress: stored.emailAddress,
    connectedByUserId: stored.connectedByUserId ?? null,
  };
}

export async function disconnectGmailAccount(): Promise<void> {
  await prisma.systemConfig
    .delete({ where: { id: EXPORT_GMAIL_CONFIG_ID } })
    .catch(() => undefined);
}

export async function sendTrackedPitchEmail(params: {
  entityId: string;
  to: string;
  cc?: string | null;
  bcc?: string | null;
  subject: string;
  body: string;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
  userId: string;
  senderMode?: GmailSenderMode | null;
  followUpDays?: number;
  threadId?: string | null;
  threadOwnerEmail?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  quotedText?: string | null;
  enableOpenTracking?: boolean;
  isColdOutreach?: boolean;
  trackingOrigin?: string | null;
}): Promise<{
  activityId: string;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  fromEmail: string;
  nextStage: string;
  nextFollowUpAt: string | null;
}> {
  const myAccount = await requireUserGmailClientForSend(params.userId, params.senderMode);
  const myEmail = myAccount.emailAddress;
  const parsedTo = parseEmailAddressList(params.to);
  if (parsedTo.length === 0) throw new Error("Please provide a valid recipient email address.");
  const externalTo = parsedTo.filter((addr) => addr !== myEmail);
  if (externalTo.length === 0) throw new Error(`Cannot send email to your own connected Gmail address (${myEmail}).`);
  const toSet = new Set(externalTo);
  const baseCc = parseEmailAddressList(params.cc).filter((addr) => addr !== myEmail && !toSet.has(addr));
  const baseBcc = parseEmailAddressList(params.bcc).filter((addr) => addr !== myEmail && !toSet.has(addr));
  const hybridHeaders = resolveHybridReplySafetyHeaders({
    senderMode: myAccount.senderMode, senderEmail: myEmail, teamInboxEmail: myAccount.teamInboxEmail,
    existingTo: externalTo, existingCc: baseCc, existingBcc: baseBcc, suppressTeamCc: Boolean(params.isColdOutreach),
  });
  const externalCc = hybridHeaders.cc;
  const ccSet = new Set(externalCc);
  const externalBcc = hybridHeaders.bcc.filter((addr) => !ccSet.has(addr));
  const openTrackId = params.enableOpenTracking ? `trk_${randomUUID().replace(/-/g, "").slice(0, 20)}` : null;

  const raw = buildRichRawMimeMessage({
    from: myEmail,
    to: externalTo.join(", "),
    cc: externalCc.length > 0 ? externalCc.join(", ") : null,
    bcc: externalBcc.length > 0 ? externalBcc.join(", ") : null,
    replyTo: hybridHeaders.replyTo,
    subject: params.subject.trim(),
    body: params.body.trim(),
    quotedText: params.quotedText?.trim() || null,
    signatureHtml: params.signatureHtml ?? null,
    signatureText: params.signatureText ?? null,
    attachments: params.attachments ?? null,
    inReplyTo: params.inReplyTo?.trim() || null,
    references: params.references?.trim() || null,
    trackingPixelHtml: openTrackId && params.trackingOrigin ? buildOpenTrackingPixelHtml(params.trackingOrigin, openTrackId) : null,
  });

  const safeThreadId = resolveSafeGmailThreadId({
    threadId: params.threadId,
    threadOwnerEmail: params.threadOwnerEmail,
    senderEmail: myEmail,
  });

  const sentRes = await myAccount.gmail.users.messages.send({
    userId: "me",
    requestBody: {
      raw,
      ...(safeThreadId ? { threadId: safeThreadId } : {}),
    },
  });

  const gmailMessageId = sentRes.data.id || null;
  const gmailThreadId = sentRes.data.threadId || null;
  const now = new Date();
  const followUpDays = params.followUpDays ?? 5;
  const autoFollowUp =
    followUpDays > 0 ? new Date(now.getTime() + followUpDays * 24 * 60 * 60 * 1000) : null;

  const entity = await prisma.exportEntity.findUnique({
    where: { id: params.entityId },
    select: { trackingStage: true, nextFollowUpAt: true, trackingOwnerId: true },
  });
  if (!entity) {
    throw new Error("Tracked company not found");
  }

  const nextStage = resolveStageAfterOutboundEmail(entity.trackingStage);
  const nextFollowUpDate = autoFollowUp ?? entity.nextFollowUpAt;
  const snippet = `Email sent: ${params.subject.trim()}`.slice(0, 140);
  const openTrackMeta = openTrackId ? ({ kind: "EMAIL_OPEN_TRACKING", enabled: true, sentAt: now.toISOString(), openCount: 0, firstOpenedAt: null, lastOpenedAt: null } as Prisma.InputJsonValue) : undefined;

  const activity = await prisma.$transaction(async (tx) => {
    const created = await tx.exportEntityActivity.create({
      data: {
        ...(openTrackId ? { id: openTrackId } : {}),
        entityId: params.entityId,
        userId: params.userId,
        activityType: "EMAIL_SENT",
        content: params.body.trim(),
        emailSubject: params.subject.trim(),
        emailFrom: myEmail,
        emailTo: externalTo.join(", "),
        gmailThreadId,
        gmailMessageId,
        ...(openTrackMeta ? { attachmentsJson: openTrackMeta } : {}),
      },
      select: { id: true },
    });

    if (entity.trackingStage !== nextStage) {
      await tx.exportEntityActivity.create({
        data: {
          entityId: params.entityId,
          userId: params.userId,
          activityType: "STAGE_CHANGE",
          content:
            entity.trackingStage === "REPLIED"
              ? `Auto-moved to Sent Email after replying to ${externalTo.join(", ")}`
              : `Stage moved automatically to Sent Email after sending email to ${externalTo.join(", ")}`,
        },
      });
    }

    await tx.exportEntity.update({
      where: { id: params.entityId },
      data: {
        trackingStage: nextStage,
        trackedAt: entity.trackingStage ? undefined : now,
        trackingOwnerId: entity.trackingOwnerId || params.userId,
        hasUnreadReply: false,
        lastEmailSentAt: now,
        lastActivityAt: now,
        lastActivitySnippet: snippet,
        nextFollowUpAt: nextFollowUpDate,
      },
    });

    return created;
  });

  return {
    activityId: activity.id,
    gmailMessageId,
    gmailThreadId,
    fromEmail: myEmail,
    nextStage,
    nextFollowUpAt: nextFollowUpDate ? nextFollowUpDate.toISOString() : null,
  };
}

async function autoCaptureSameCompanyContacts(params: {
  entityId: string;
  countryCode: string;
  companyDomain: string | null;
  crmCompanyId: string | null;
  myEmail: string;
  messages: Array<{
    from?: string | null;
    to?: string | null;
    cc?: string | null;
    replyTo?: string | null;
  }>;
}): Promise<number> {
  if (params.messages.length === 0) return 0;
  const seen = new Set<string>();
  const candidates: Array<{
    email: string;
    fullName: string | null;
    contactType: "PERSON" | "ROLE_INBOX";
  }> = [];

  for (const m of params.messages) {
    const found = extractSameCompanyEmailParticipants({
      from: m.from,
      to: m.to,
      cc: m.cc,
      replyTo: m.replyTo,
      myEmail: params.myEmail,
      companyDomain: params.companyDomain,
    });
    for (const p of found) {
      if (seen.has(p.email)) continue;
      seen.add(p.email);
      candidates.push(p);
    }
  }
  if (candidates.length === 0) return 0;

  let createdCount = 0;
  for (const p of candidates) {
    try {
      const res = await upsertEntityContact(
        prisma,
        params.entityId,
        {
          contactType: p.contactType,
          fullName: p.fullName,
          email: p.email,
          emailStatus: "VERIFIED",
          sourceProvider: "GMAIL_AUTO_CAPTURE",
          confidence: 92,
          verifiedAt: new Date(),
        },
        "T5_VERIFIED_CONTACT_API",
        {
          entityRootDomain: params.companyDomain,
          countryCode: params.countryCode,
        }
      );
      if (res.action === "CREATED") {
        createdCount++;
      }
      if (params.crmCompanyId && (res.action === "CREATED" || res.action === "UPDATED")) {
        await syncSingleExportContactToCrmCompany(prisma, {
          crmCompanyId: params.crmCompanyId,
          exportContactId: res.contactId,
          fullName: p.fullName,
          email: p.email,
          jobTitle: p.contactType === "ROLE_INBOX" ? "Company Inbox" : null,
        });
      }
    } catch {
      // Never block Gmail history or reply sync on a single contact upsert edge case
    }
  }

  if (createdCount > 0) {
    invalidateCrmExportPlanTags();
  }
  return createdCount;
}

function getHeader(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  const hit = headers.find((h) => h.name?.toLowerCase() === target);
  return hit?.value ?? null;
}

export interface GmailReplySyncResult {
  connectedEmail: string;
  checkedThreads: number;
  checkedInboxMessages: number;
  newRepliesCount: number;
  skippedNoiseCount: number;
  autoMovedToRepliedCount: number;
  notificationsSentCount: number;
  followUpAlertsSentCount: number;
  matchedEntityIds: string[];
  skippedCooldown: boolean;
  syncedAt: string;
}

export interface GmailReplySyncOptions {
  minIntervalMs?: number;
  force?: boolean;
  enableAiTriage?: boolean;
  checkFollowUpDue?: boolean;
}

/**
 * Checks Gmail for inbound replies to tracked companies:
 * 1) Polls every tracked gmailThreadId directly via threads.get (exact match)
 * 2) Scans recent inbox messages (newer_than:14d) matching exact tracked emails or corporate rootDomain
 * 3) Filters RFC 3834 / OOO / mailer-daemon noise + runs AI intent triage + sends Bell alerts
 * Idempotent via unique (entityId, gmailMessageId) and server-side cooldown guard.
 */
export async function syncGmailRepliesForTrackedEntities(
  options: GmailReplySyncOptions = {}
): Promise<GmailReplySyncResult> {
  const stored = await readStoredGmailConfig();
  if (!stored) {
    throw new Error("Gmail account is not connected.");
  }

  const {
    minIntervalMs = 0,
    force = false,
    enableAiTriage = true,
    checkFollowUpDue = false,
  } = options;

  if (!force && minIntervalMs > 0 && stored.lastSyncedAt) {
    const elapsed = Date.now() - Date.parse(stored.lastSyncedAt);
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < minIntervalMs) {
      return {
        connectedEmail: stored.emailAddress,
        checkedThreads: 0,
        checkedInboxMessages: 0,
        newRepliesCount: 0,
        skippedNoiseCount: 0,
        autoMovedToRepliedCount: 0,
        notificationsSentCount: 0,
        followUpAlertsSentCount: 0,
        matchedEntityIds: [],
        skippedCooldown: true,
        syncedAt: stored.lastSyncedAt,
      };
    }
  }

  const client = createGmailOAuthClient();
  client.setCredentials({ refresh_token: stored.refreshToken });
  const gmail = google.gmail({ version: "v1", auth: client });
  const myEmail = stored.emailAddress.toLowerCase();

  const trackedEntities = await prisma.exportEntity.findMany({
    where: {
      status: "ACTIVE",
      trackingStage: { not: null, notIn: ["DROPPED"] },
    },
    select: {
      id: true,
      canonicalName: true,
      countryCode: true,
      crmCompanyId: true,
      trackingStage: true,
      trackingOwnerId: true,
      generalEmail: true,
      rootDomain: true,
      website: true,
      lastEmailSentAt: true,
      lastReplyAt: true,
      contacts: { select: { email: true } },
      trackingActivities: {
        where: { isDeleted: false, gmailThreadId: { not: null } },
        select: { gmailThreadId: true, gmailMessageId: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });

  if (trackedEntities.length === 0) {
    const syncedAt = new Date().toISOString();
    await writeStoredGmailConfig({ ...stored, lastSyncedAt: syncedAt });
    return {
      connectedEmail: stored.emailAddress,
      checkedThreads: 0,
      checkedInboxMessages: 0,
      newRepliesCount: 0,
      skippedNoiseCount: 0,
      autoMovedToRepliedCount: 0,
      notificationsSentCount: 0,
      followUpAlertsSentCount: 0,
      matchedEntityIds: [],
      skippedCooldown: false,
      syncedAt,
    };
  }

  const entityById = new Map(trackedEntities.map((e) => [e.id, e]));
  const entityByEmail = new Map<string, string>();
  const entityByDomain = new Map<string, string>();
  const threadToEntityId = new Map<string, string>();

  const myCorpDomain = extractCorporateDomainFromEmail(myEmail);

  for (const e of trackedEntities) {
    const gen = extractEmailAddress(e.generalEmail);
    if (gen && !isInternalTeamEmail(gen, myEmail)) entityByEmail.set(gen, e.id);
    for (const c of e.contacts) {
      const ce = extractEmailAddress(c.email);
      if (ce && !isInternalTeamEmail(ce, myEmail)) entityByEmail.set(ce, e.id);
    }
    const domainCandidate =
      e.rootDomain?.toLowerCase().trim() ||
      cleanWebsiteToDomain(e.website) ||
      extractCorporateDomainFromEmail(e.generalEmail);
    if (
      domainCandidate &&
      domainCandidate !== myCorpDomain &&
      !entityByDomain.has(domainCandidate)
    ) {
      entityByDomain.set(domainCandidate, e.id);
    }
    for (const act of e.trackingActivities) {
      if (act.gmailThreadId) {
        threadToEntityId.set(act.gmailThreadId, e.id);
      }
    }
  }

  const [existingMsgRows, skippedNoiseIds] = await Promise.all([
    prisma.exportEntityActivity.findMany({ where: { entityId: { in: trackedEntities.map((e) => e.id) }, gmailMessageId: { not: null } }, select: { entityId: true, gmailMessageId: true } }),
    loadSkippedGmailNoiseIds(),
  ]);
  const knownMessageKeys = new Set(existingMsgRows.map((r) => `${r.entityId}:${r.gmailMessageId}`));
  const knownGlobalMsgIds = new Set([...existingMsgRows.map((r) => r.gmailMessageId).filter((id): id is string => Boolean(id)), ...skippedNoiseIds]);

  const pendingReplies: Array<{
    entityId: string;
    gmailMessageId: string;
    gmailThreadId: string | null;
    emailFrom: string;
    emailTo: string | null;
    rawFrom: string | null;
    rawTo: string | null;
    rawCc: string | null;
    rawReplyTo: string | null;
    emailSubject: string | null;
    snippet: string;
    occurredAt: Date;
  }> = [];

  const pendingSentUpdates: Array<{
    entityId: string;
    gmailMessageId: string;
    gmailThreadId: string | null;
    recipient: string | null;
    rawTo: string | null;
    rawCc: string | null;
    subject: string;
    snippet: string;
    occurredAt: Date;
  }> = [];

  const pendingBounces: PendingBounceInput[] = [];
  let skippedNoiseCount = 0;

  const enqueueIfNew = (
    entityId: string,
    msg: {
      id?: string | null;
      threadId?: string | null;
      snippet?: string | null;
      internalDate?: string | null;
      payload?: { headers?: Array<{ name?: string | null; value?: string | null }> };
    }
  ) => {
    const msgId = msg.id?.trim();
    if (!msgId) return;
    const key = `${entityId}:${msgId}`;
    if (knownMessageKeys.has(key) || skippedNoiseIds.has(msgId)) return;

    const headers = msg.payload?.headers;
    const fromRaw = getHeader(headers, "From");
    const fromEmail = extractEmailAddress(fromRaw);
    if (!fromEmail || isInternalTeamEmail(fromEmail, myEmail)) return;

    const subject = getHeader(headers, "Subject");
    if (isDeliveryBounceEmail({ from: fromRaw, subject, snippet: msg.snippet })) {
      const entity = entityById.get(entityId);
      knownMessageKeys.add(key);
      if (entity) {
        const occurredAt = msg.internalDate ? new Date(Number(msg.internalDate)) : new Date();
        pendingBounces.push({ entityId, companyName: entity.canonicalName, trackingOwnerId: entity.trackingOwnerId, gmailMessageId: msgId, gmailThreadId: msg.threadId || null, emailFrom: fromEmail, emailSubject: subject, snippet: (msg.snippet || subject || "Delivery failed").trim(), occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt, myEmail, connectedByUserId: stored.connectedByUserId });
      }
      return;
    }
    if (isAutomatedNoiseEmail({ from: fromRaw, subject, autoSubmitted: getHeader(headers, "Auto-Submitted"), precedence: getHeader(headers, "Precedence"), listUnsubscribe: getHeader(headers, "List-Unsubscribe") })) {
      knownMessageKeys.add(key);
      skippedNoiseCount++;
      return;
    }

    const toRaw = getHeader(headers, "To");
    const ccRaw = getHeader(headers, "Cc");
    const replyToRaw = getHeader(headers, "Reply-To");
    const toEmail = extractEmailAddress(toRaw);
    const snippet = (msg.snippet || subject || "Customer replied via email").trim();
    const occurredAt = msg.internalDate
      ? new Date(Number(msg.internalDate))
      : new Date();

    knownMessageKeys.add(key);
    knownGlobalMsgIds.add(msgId);
    pendingReplies.push({
      entityId,
      gmailMessageId: msgId,
      gmailThreadId: msg.threadId || null,
      emailFrom: fromEmail,
      emailTo: toEmail,
      rawFrom: fromRaw,
      rawTo: toRaw,
      rawCc: ccRaw,
      rawReplyTo: replyToRaw,
      emailSubject: subject,
      snippet,
      occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
    });
  };

  const syncMetadataHeaders = [
    "From",
    "To",
    "Cc",
    "Reply-To",
    "Subject",
    "Date",
    "Auto-Submitted",
    "Precedence",
    "List-Unsubscribe",
  ];

  const threadEntries = Array.from(threadToEntityId.entries()).slice(0, 40);
  const inboxQueries = buildChunkedGmailSearchQueries({
    prefix: "in:inbox newer_than:14d -from:me",
    operator: "from",
    domains: entityByDomain.keys(),
    emails: entityByEmail.keys(),
  });
  const sentQueries = buildChunkedGmailSearchQueries({
    prefix: "in:sent newer_than:30d",
    operator: "to",
    domains: entityByDomain.keys(),
    emails: entityByEmail.keys(),
  });

  let checkedInboxMessages = 0;

  // Run Pass 1 (Tracked Threads), Pass 2 (Targeted Inbox), and Pass 2b (Targeted Sent)
  // concurrently with bounded parallel batches — cuts runtime from ~25s down to ~1-2s!
  await Promise.all([
    // Pass 1: Direct thread check in parallel batches of 10
    mapWithConcurrency(threadEntries, 10, async ([threadId, entityId]) => {
      try {
        const threadRes = await gmail.users.threads.get({
          userId: "me",
          id: threadId,
          format: "metadata",
          metadataHeaders: syncMetadataHeaders,
        });
        for (const msg of threadRes.data.messages || []) {
          enqueueIfNew(entityId, msg);
        }
      } catch {
        // Thread deleted or inaccessible; skip safely
      }
    }),

    // Pass 2: Targeted Inbox search (only tracked domains/emails) + skip already-saved msgIds
    (async () => {
      if (inboxQueries.length === 0) return;
      const listResults = await mapWithConcurrency(inboxQueries, 5, async (q) => {
        try {
          const res = await gmail.users.messages.list({
            userId: "me",
            q,
            maxResults: 30,
          });
          return (res.data.messages || [])
            .map((m) => m.id)
            .filter((id): id is string => Boolean(id));
        } catch {
          return [] as string[];
        }
      });

      const candidateInboxIds = Array.from(new Set(listResults.flat()));
      checkedInboxMessages = candidateInboxIds.length;
      const unseenInboxIds = candidateInboxIds.filter(
        (id) => !knownGlobalMsgIds.has(id)
      );

      await mapWithConcurrency(unseenInboxIds, 10, async (msgId) => {
        try {
          const msgRes = await gmail.users.messages.get({
            userId: "me",
            id: msgId,
            format: "metadata",
            metadataHeaders: syncMetadataHeaders,
          });
          const fromEmail = extractEmailAddress(
            getHeader(msgRes.data.payload?.headers, "From")
          );
          if (!fromEmail || isInternalTeamEmail(fromEmail, myEmail)) return;

          let matchedEntityId = entityByEmail.get(fromEmail) ?? null;
          if (!matchedEntityId) {
            const domain = extractCorporateDomainFromEmail(fromEmail);
            if (domain) {
              matchedEntityId = entityByDomain.get(domain) ?? null;
            }
          }
          if (matchedEntityId) {
            enqueueIfNew(matchedEntityId, msgRes.data);
          }
        } catch {
          // Ignore single message fetch failure
        }
      });
    })(),

    // Pass 2b: Targeted Sent search (syncs Gmail web/mobile outbound emails silently)
    (async () => {
      if (sentQueries.length === 0) return;
      const listResults = await mapWithConcurrency(sentQueries, 5, async (q) => {
        try {
          const res = await gmail.users.messages.list({
            userId: "me",
            q,
            maxResults: 30,
          });
          return (res.data.messages || [])
            .map((m) => m.id)
            .filter((id): id is string => Boolean(id));
        } catch {
          return [] as string[];
        }
      });

      const unseenSentIds = Array.from(new Set(listResults.flat())).filter(
        (id) => !knownGlobalMsgIds.has(id)
      );

      await mapWithConcurrency(unseenSentIds, 10, async (msgId) => {
        try {
          const msgRes = await gmail.users.messages.get({
            userId: "me",
            id: msgId,
            format: "metadata",
            metadataHeaders: ["From", "To", "Cc", "Subject", "Date"],
          });
          const headers = msgRes.data.payload?.headers;
          const rawTo = getHeader(headers, "To");
          const rawCc = getHeader(headers, "Cc");
          const recipients = [
            ...parseEmailAddressList(rawTo),
            ...parseEmailAddressList(rawCc),
          ].filter((addr) => !isInternalTeamEmail(addr, myEmail));

          let matchedEntityId: string | null = null;
          let matchedRecipient: string | null = null;
          for (const rec of recipients) {
            const byEmail = entityByEmail.get(rec);
            if (byEmail) {
              matchedEntityId = byEmail;
              matchedRecipient = rec;
              break;
            }
            const domain = extractCorporateDomainFromEmail(rec);
            if (domain && entityByDomain.has(domain)) {
              matchedEntityId = entityByDomain.get(domain) ?? null;
              matchedRecipient = rec;
              break;
            }
          }
          if (!matchedEntityId) return;

          const key = `${matchedEntityId}:${msgId}`;
          if (knownMessageKeys.has(key)) return;
          knownMessageKeys.add(key);
          knownGlobalMsgIds.add(msgId);

          const subject = getHeader(headers, "Subject") || "(No subject)";
          const snippet = (msgRes.data.snippet || subject).trim();
          const occurredAt = msgRes.data.internalDate
            ? new Date(Number(msgRes.data.internalDate))
            : new Date();
          pendingSentUpdates.push({
            entityId: matchedEntityId,
            gmailMessageId: msgId,
            gmailThreadId: msgRes.data.threadId || null,
            recipient: matchedRecipient,
            rawTo,
            rawCc,
            subject,
            snippet,
            occurredAt: Number.isNaN(occurredAt.getTime())
              ? new Date()
              : occurredAt,
          });
        } catch {
          // Ignore single message fetch failure
        }
      });
    })(),
  ]);

  // Persist any newly discovered Gmail web/mobile Sent emails (chronological)
  // Also ping-pongs Replied -> Sent Email & clears hasUnreadReply if sent AFTER latest customer reply
  pendingSentUpdates.sort(
    (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()
  );
  const latestPendingReplyByEntity = new Map<string, number>();
  for (const r of pendingReplies) {
    const ms = r.occurredAt.getTime();
    const prev = latestPendingReplyByEntity.get(r.entityId) ?? 0;
    if (ms > prev) latestPendingReplyByEntity.set(r.entityId, ms);
  }

  for (const sent of pendingSentUpdates) {
    const entity = entityById.get(sent.entityId);
    const sentMs = sent.occurredAt.getTime();
    const latestInboundMs = Math.max(
      entity?.lastReplyAt ? entity.lastReplyAt.getTime() : 0,
      latestPendingReplyByEntity.get(sent.entityId) ?? 0
    );
    const isNewerThanInbound = sentMs > latestInboundMs;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.exportEntityActivity.create({
          data: {
            entityId: sent.entityId,
            userId: stored.connectedByUserId || null,
            activityType: "EMAIL_SENT",
            content: sent.snippet,
            emailSubject: sent.subject,
            emailFrom: myEmail,
            emailTo: sent.recipient,
            gmailThreadId: sent.gmailThreadId,
            gmailMessageId: sent.gmailMessageId,
            createdAt: sent.occurredAt,
          },
        });

        if (entity) {
          const updateData: {
            lastEmailSentAt?: Date;
            trackingStage?: string;
            hasUnreadReply?: boolean;
          } = {};

          if (
            !entity.lastEmailSentAt ||
            sentMs > entity.lastEmailSentAt.getTime()
          ) {
            updateData.lastEmailSentAt = sent.occurredAt;
            entity.lastEmailSentAt = sent.occurredAt;
          }

          if (isNewerThanInbound) {
            const nextStage = resolveStageAfterOutboundEmail(entity.trackingStage);
            if (nextStage !== entity.trackingStage) {
              updateData.trackingStage = nextStage;
              entity.trackingStage = nextStage;
              await tx.exportEntityActivity.create({
                data: {
                  entityId: sent.entityId,
                  userId: stored.connectedByUserId || null,
                  activityType: "STAGE_CHANGE",
                  content: `Auto-moved to Sent Email after replying via Gmail to ${sent.recipient || "prospect"}`,
                },
              });
            }
            updateData.hasUnreadReply = false;
          }

          if (Object.keys(updateData).length > 0) {
            await tx.exportEntity.update({
              where: { id: sent.entityId },
              data: updateData,
            });
          }
        }
      });
      if (entity) {
        const companyDom =
          entity.rootDomain?.toLowerCase().trim() ||
          cleanWebsiteToDomain(entity.website) ||
          extractCorporateDomainFromEmail(entity.generalEmail);
        await autoCaptureSameCompanyContacts({
          entityId: sent.entityId,
          countryCode: entity.countryCode,
          companyDomain: companyDom && companyDom !== myCorpDomain ? companyDom : null,
          crmCompanyId: entity.crmCompanyId,
          myEmail,
          messages: [{ to: sent.rawTo, cc: sent.rawCc }],
        });
      }
    } catch {
      // Unique constraint race -> safely skip
    }
  }

  let newRepliesCount = 0;
  let autoMovedToRepliedCount = 0;
  let notificationsSentCount = 0;
  const matchedSet = new Set<string>();

  if (pendingBounces.length > 0) await recordExportEmailBouncesBatch(pendingBounces);

  // Run AI triage concurrently across any newly received replies (up to 5 in parallel)
  const triagedReplies = await mapWithConcurrency(pendingReplies, 5, async (reply) => {
    const entity = entityById.get(reply.entityId);
    if (!entity) return null;
    const triage = enableAiTriage
      ? await triageInboundReplyWithAi({
          companyName: entity.canonicalName,
          countryCode: entity.countryCode,
          fromEmail: reply.emailFrom,
          subject: reply.emailSubject,
          snippet: reply.snippet,
        })
      : {
          intent: "QUESTION_INFO" as const,
          urgency: "MEDIUM" as const,
          summaryTh: "",
          referredContactName: null,
          referredContactTitle: null,
          referredContactEmail: null,
          usedAi: false,
        };
    return { reply, entity, triage };
  });

  const newlySkippedNoiseIds: string[] = [];
  for (const item of triagedReplies) {
    if (!item) continue;
    const { reply, entity, triage } = item;

    // AI backup OOO/noise filter: persist skipped gmailMessageId so 15m cron never re-triages it
    if (triage.intent === "OUT_OF_OFFICE_NOISE") {
      skippedNoiseCount++;
      newlySkippedNoiseIds.push(reply.gmailMessageId);
      continue;
    }

    if (triage.intent === "REFERRED_CONTACT" && triage.referredContactEmail) {
      await upsertReferredContactFromReply({
        entityId: reply.entityId,
        myEmail,
        fullName: triage.referredContactName,
        jobTitle: triage.referredContactTitle,
        email: triage.referredContactEmail,
      });
    }

    const replyCompanyDomain =
      entity.rootDomain?.toLowerCase().trim() ||
      cleanWebsiteToDomain(entity.website) ||
      extractCorporateDomainFromEmail(entity.generalEmail);
    await autoCaptureSameCompanyContacts({
      entityId: reply.entityId,
      countryCode: entity.countryCode,
      companyDomain:
        replyCompanyDomain && replyCompanyDomain !== myCorpDomain
          ? replyCompanyDomain
          : null,
      crmCompanyId: entity.crmCompanyId,
      myEmail,
      messages: [
        {
          from: reply.rawFrom,
          to: reply.rawTo,
          cc: reply.rawCc,
          replyTo: reply.rawReplyTo,
        },
      ],
    });

    const intentBadge =
      triage.intent === "HOT_INTEREST"
        ? "[Hot Interest] "
        : triage.intent === "REFERRED_CONTACT"
          ? "[Referred Contact] "
          : triage.intent === "NOT_INTERESTED"
            ? "[Declined] "
            : "";
    const activityContent = triage.summaryTh
      ? `${intentBadge}${triage.summaryTh}\n\n${reply.snippet}`
      : reply.snippet;
    const cardSnippet = `Reply (${reply.emailFrom}): ${triage.summaryTh || reply.snippet}`.slice(
      0,
      140
    );

    const latestOutboundMs = entity.lastEmailSentAt
      ? entity.lastEmailSentAt.getTime()
      : 0;
    const isReplyNewerThanOurSent = reply.occurredAt.getTime() > latestOutboundMs;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.exportEntityActivity.create({
          data: {
            entityId: reply.entityId,
            userId: null,
            activityType: "EMAIL_REPLY",
            content: activityContent,
            emailSubject: reply.emailSubject,
            emailFrom: reply.emailFrom,
            emailTo: reply.emailTo || myEmail,
            gmailThreadId: reply.gmailThreadId,
            gmailMessageId: reply.gmailMessageId,
            createdAt: reply.occurredAt,
          },
        });

        const nextStage = isReplyNewerThanOurSent
          ? resolveStageAfterInboundReply(entity.trackingStage)
          : entity.trackingStage || "PITCH_SENT";
        const shouldAdvance = isReplyNewerThanOurSent && nextStage !== entity.trackingStage;

        if (shouldAdvance) {
          await tx.exportEntityActivity.create({
            data: {
              entityId: reply.entityId,
              userId: null,
              activityType: "STAGE_CHANGE",
              content: `Auto-moved to Qualified after receiving reply from ${reply.emailFrom}`,
            },
          });
          entity.trackingStage = nextStage;
          autoMovedToRepliedCount++;
        }

        const existingReplyMs = entity.lastReplyAt ? entity.lastReplyAt.getTime() : 0;
        const nextLastReplyAt =
          reply.occurredAt.getTime() > existingReplyMs ? reply.occurredAt : entity.lastReplyAt;

        await tx.exportEntity.update({
          where: { id: reply.entityId },
          data: {
            ...(shouldAdvance ? { trackingStage: nextStage } : {}),
            ...(isReplyNewerThanOurSent
              ? {
                  hasUnreadReply: true,
                  lastActivityAt: reply.occurredAt,
                  lastActivitySnippet: cardSnippet,
                }
              : {}),
            lastReplyAt: nextLastReplyAt,
          },
        });
      });

      newRepliesCount++;
      matchedSet.add(reply.entityId);

      // Only send urgent Bell Notification when prospect replied AFTER our last outbound email
      if (isReplyNewerThanOurSent) {
        notificationsSentCount += await notifyExportGmailReply({
          entityId: reply.entityId,
          companyName: entity.canonicalName,
          fromEmail: reply.emailFrom,
          gmailMessageId: reply.gmailMessageId,
          snippet: reply.snippet,
          triage,
          trackingOwnerId: entity.trackingOwnerId,
          connectedByUserId: stored.connectedByUserId,
        });
      }
    } catch {
      // Unique constraint race on gmailMessageId -> safely skipped
    }
  }

  const syncedAt = new Date().toISOString();
  const [dueRes] = await Promise.all([
    checkFollowUpDue ? runExportFollowUpDueWatchdog(stored.connectedByUserId) : Promise.resolve({ dueChecked: 0, followUpAlertsSent: 0 }),
    writeStoredGmailConfig({ ...stored, lastSyncedAt: syncedAt }),
    rememberSkippedGmailNoiseIds(newlySkippedNoiseIds),
  ]);
  const followUpAlertsSentCount = dueRes.followUpAlertsSent;

  return {
    connectedEmail: stored.emailAddress,
    checkedThreads: threadEntries.length,
    checkedInboxMessages,
    newRepliesCount,
    skippedNoiseCount,
    autoMovedToRepliedCount,
    notificationsSentCount,
    followUpAlertsSentCount,
    matchedEntityIds: Array.from(matchedSet),
    skippedCooldown: false,
    syncedAt,
  };
}

export interface GmailMimePart {
  mimeType?: string | null;
  body?: { data?: string | null } | null;
  parts?: GmailMimePart[] | null;
}

function decodeBase64UrlUtf8(raw: string | null | undefined): string {
  if (!raw) return "";
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").toString("utf8");
  } catch {
    return "";
  }
}

function stripHtmlToReadableText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractGmailBodyText(payload: GmailMimePart | undefined | null): string {
  if (!payload) return "";

  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];

  const walk = (part: GmailMimePart) => {
    const mime = (part.mimeType || "").toLowerCase();
    if (mime === "text/plain" && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) plainChunks.push(decoded);
    } else if (mime === "text/html" && part.body?.data) {
      const decoded = decodeBase64UrlUtf8(part.body.data).trim();
      if (decoded) htmlChunks.push(decoded);
    }
    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(payload);

  if (plainChunks.length > 0) {
    return plainChunks.join("\n\n").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  if (htmlChunks.length > 0) {
    return stripHtmlToReadableText(htmlChunks.join("\n\n"));
  }
  if (payload.body?.data) {
    const raw = decodeBase64UrlUtf8(payload.body.data).trim();
    return /<[a-z][\s\S]*>/i.test(raw) ? stripHtmlToReadableText(raw) : raw;
  }
  return "";
}

function cleanWebsiteToDomain(website: string | null | undefined): string | null {
  if (!website) return null;
  try {
    const u = new URL(website.startsWith("http") ? website : `https://${website}`);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase().trim();
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
}

/**
 * Fetches full chronological Gmail email history (both Sent & Received) between the
 * connected Export Gmail account and a specific tracked importer entity.
 * Matches known contact emails, corporate domain, and tracked Gmail thread IDs.
 */
export async function fetchEntityGmailHistory(
  entityId: string
): Promise<GmailHistoryResponseDto> {
  const { active: activeMailboxes } = await loadAllCompanyMailboxSnapshot();
  if (activeMailboxes.length === 0) {
    return {
      connected: false,
      connectedEmail: null,
      connectedMailboxes: [],
      matchedAddresses: [],
      matchedDomain: null,
      messages: [],
    };
  }
  const primaryEmail = activeMailboxes[0].emailAddress;
  const connectedMailboxes = activeMailboxes.map((m) => m.emailAddress);

  const entity = await prisma.exportEntity.findUnique({
    where: { id: entityId },
    select: {
      id: true,
      countryCode: true,
      crmCompanyId: true,
      generalEmail: true,
      rootDomain: true,
      website: true,
      contacts: { select: { email: true } },
      trackingActivities: {
        where: { isDeleted: false },
        select: { activityType: true, gmailThreadId: true, emailTo: true, emailFrom: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      },
    },
  });

  if (!entity) {
    return {
      connected: true,
      connectedEmail: primaryEmail,
      connectedMailboxes,
      matchedAddresses: [],
      matchedDomain: null,
      messages: [],
    };
  }

  const myEmail = primaryEmail;
  const myCorpDomain = extractCorporateDomainFromEmail(myEmail);
  const internalDomains = Array.from(
    new Set(
      connectedMailboxes
        .map((e) => extractCorporateDomainFromEmail(e))
        .filter((d): d is string => Boolean(d))
    )
  );
  const addressSet = new Set<string>();
  const addAddr = (raw: string | null | undefined) => {
    for (const clean of parseEmailAddressList(raw)) {
      if (clean && !isInternalTeamEmail(clean, myEmail, internalDomains)) {
        addressSet.add(clean);
      }
    }
  };

  addAddr(entity.generalEmail);
  for (const c of entity.contacts) addAddr(c.email);
  for (const a of entity.trackingActivities) {
    if (a.activityType === "EMAIL_SENT") {
      addAddr(a.emailTo);
    } else if (a.activityType === "EMAIL_REPLY") {
      addAddr(a.emailFrom);
    }
  }

  let matchedDomain =
    entity.rootDomain?.toLowerCase().trim() ||
    cleanWebsiteToDomain(entity.website) ||
    null;
  if (matchedDomain && myCorpDomain && matchedDomain === myCorpDomain) {
    matchedDomain = null;
  }
  if (!matchedDomain) {
    for (const addr of addressSet) {
      const corp = extractCorporateDomainFromEmail(addr);
      if (corp && corp !== myCorpDomain) {
        matchedDomain = corp;
        break;
      }
    }
  }

  const threadIds = Array.from(
    new Set(
      entity.trackingActivities
        .map((a) => a.gmailThreadId?.trim())
        .filter((id): id is string => Boolean(id))
    )
  ).slice(0, 10);

  const queryTerms: string[] = [];
  if (matchedDomain) {
    queryTerms.push(
      `from:@${matchedDomain}`,
      `to:@${matchedDomain}`,
      `cc:@${matchedDomain}`
    );
  }
  for (const addr of Array.from(addressSet).slice(0, 6)) {
    const dom = addr.split("@")[1]?.toLowerCase() || "";
    if (matchedDomain && (dom === matchedDomain || dom.endsWith(`.${matchedDomain}`))) {
      continue;
    }
    queryTerms.push(`from:${addr}`, `to:${addr}`);
  }

  const perMailboxLists = await Promise.all(
    activeMailboxes.map(async (mb): Promise<GmailHistoryMessageDto[]> => {
      try {
        const gmail = createCachedGmailClientByKey(mb.key, mb.refreshToken);
        const mbEmail = mb.emailAddress;
        const messageIdSet = new Set<string>();

        if (queryTerms.length > 0) {
          try {
            const listRes = await gmail.users.messages.list({
              userId: "me",
              q: queryTerms.join(" OR "),
              maxResults: 20,
            });
            for (const m of listRes.data.messages || []) {
              if (m.id) messageIdSet.add(m.id);
            }
          } catch {
            // Fall back safely to thread IDs below
          }
        }

        for (const tid of threadIds) {
          try {
            const tRes = await gmail.users.threads.get({
              userId: "me",
              id: tid,
              format: "minimal",
            });
            for (const m of tRes.data.messages || []) {
              if (m.id) messageIdSet.add(m.id);
            }
          } catch {
            // Ignore thread belonging to another mailbox
          }
        }

        const targetIds = Array.from(messageIdSet).slice(0, 20);
        const fetched = await mapWithConcurrency(
          targetIds,
          6,
          async (msgId): Promise<GmailHistoryMessageDto | null> => {
            try {
              const res = await gmail.users.messages.get({
                userId: "me",
                id: msgId,
                format: "full",
              });
              const headers = res.data.payload?.headers;
              const fromRaw = getHeader(headers, "From") || "";
              const toRaw = getHeader(headers, "To") || "";
              const ccRaw = getHeader(headers, "Cc");
              const replyToRaw = getHeader(headers, "Reply-To");
              const subject = getHeader(headers, "Subject") || "(No subject)";
              const messageIdHeader = getHeader(headers, "Message-ID");
              const referencesHeader = getHeader(headers, "References");
              const fromEmail = extractEmailAddress(fromRaw);
              const direction: "SENT" | "RECEIVED" =
                isInternalTeamEmail(fromEmail, mbEmail, internalDomains) ||
                (res.data.labelIds || []).includes("SENT")
                  ? "SENT"
                  : "RECEIVED";
              const isAutomatedNoise =
                direction === "RECEIVED" &&
                isAutomatedNoiseEmail({
                  from: fromRaw,
                  subject,
                  autoSubmitted: getHeader(headers, "Auto-Submitted"),
                  precedence: getHeader(headers, "Precedence"),
                  listUnsubscribe: getHeader(headers, "List-Unsubscribe"),
                });
              const dateMs = res.data.internalDate ? Number(res.data.internalDate) : Date.now();
              const snippet = (res.data.snippet || "").trim();
              const extractedBody = extractGmailBodyText(
                res.data.payload as GmailMimePart | undefined
              );
              const attachments = extractGmailInboundAttachments(
                res.data.payload as GmailRawMimePartLike | undefined
              );
              return {
                id: msgId,
                threadId: res.data.threadId || null,
                mailboxEmail: mbEmail,
                direction,
                from: fromRaw || fromEmail || "",
                to: toRaw || "",
                cc: ccRaw || null,
                replyTo: replyToRaw || null,
                subject,
                date: Number.isFinite(dateMs)
                  ? new Date(dateMs).toISOString()
                  : new Date().toISOString(),
                snippet,
                bodyText: (extractedBody || snippet).slice(0, 6000),
                messageIdHeader,
                referencesHeader,
                isAutomatedNoise,
                attachmentNames: attachments.map((a) => a.fileName),
                attachments,
              };
            } catch {
              return null;
            }
          }
        );
        return fetched.filter((m): m is GmailHistoryMessageDto => Boolean(m));
      } catch {
        return [];
      }
    })
  );

  const matchedMessages = perMailboxLists.flat().filter((m) =>
    doesGmailMessageBelongToEntity({
      from: m.from,
      to: m.to,
      cc: m.cc,
      replyTo: m.replyTo,
      myEmail: m.mailboxEmail || myEmail,
      companyDomain: matchedDomain,
      allowedExternalEmails: addressSet,
      extraInternalDomains: internalDomains,
    })
  );
  const messages = deduplicateEntityGmailMessages(matchedMessages);

  // Auto-capture any newly CC'd / replied same-company colleagues (e.g. cindy@nirvasian.com, mouad@nirvasian.com)
  await autoCaptureSameCompanyContacts({
    entityId: entity.id,
    countryCode: entity.countryCode,
    companyDomain: matchedDomain,
    crmCompanyId: entity.crmCompanyId,
    myEmail,
    messages: messages.map((m) => ({
      from: m.from,
      to: m.to,
      cc: m.cc,
      replyTo: m.replyTo,
    })),
  });

  // Return all discovered same-company external emails so UI displays the clean participant set
  const verifiedAddresses = new Set(addressSet);
  for (const m of messages) {
    for (const p of extractSameCompanyEmailParticipants({
      from: m.from,
      to: m.to,
      cc: m.cc,
      replyTo: m.replyTo,
      myEmail,
      companyDomain: matchedDomain,
    })) {
      verifiedAddresses.add(p.email);
    }
  }

  return {
    connected: true,
    connectedEmail: primaryEmail,
    connectedMailboxes,
    matchedAddresses: Array.from(verifiedAddresses),
    matchedDomain,
    messages,
  };
}
