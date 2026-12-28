import "server-only";

import { google } from "googleapis";
import prisma from "@/lib/prisma";
import {
  EXPORT_GMAIL_CONFIG_ID,
  extractGmailBodyText,
  getGmailRedirectUri,
  type GmailMimePart,
} from "@/lib/plan/gmail-client";
import {
  doesGmailMessageBelongToEntity,
  isAutomatedNoiseEmail,
  isInternalTeamEmail,
  mapWithConcurrency,
  parseEmailAddressList,
} from "@/lib/plan/core/gmail-helpers";
import {
  buildRichRawMimeMessage,
  extractGmailInboundAttachments,
  type GmailOutgoingAttachment,
  type GmailRawMimePartLike,
} from "./gmail-mime-core";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
} from "@/lib/plan/core/tracking-types";
import {
  buildAccountGmailSearchQuery,
  collectAccountEmailTargets,
  encodeGmailOAuthState,
  groupAccountGmailThreads,
  mergeAndDeduplicateMailboxMessages,
  resolveCrossMailboxUnansweredTargets,
  type AccountGmailHistoryResponse,
  type AccountGmailMessageDTO,
  type AccountGmailStatusResponse,
  type GmailMailboxSlot,
} from "./account-gmail-core";

import {
  deserializeStoredGmailConfig,
  serializeEncryptedGmailConfig,
  type StoredGmailMailboxConfig,
} from "./gmail-token-codec";
import {
  createCachedGmailClientByKey,
  getSharedGmailOAuthCredentials,
  invalidateUserGmailCaches,
  loadAllCompanyMailboxSnapshot,
  requireUserGmailClientForSend,
  resolveGmailClientByEmailOrSlot,
} from "./user-gmail-account";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  isAllowedCompanyGmailEmail,
  resolveHybridReplySafetyHeaders,
  resolveSafeGmailThreadId,
  type GmailSenderMode,
} from "./user-gmail-core";

export const CRM_GMAIL_SECONDARY_CONFIG_ID = "crm_gmail_oauth_secondary";

const SLOT_CONFIG_ID: Record<GmailMailboxSlot, string> = {
  primary: EXPORT_GMAIL_CONFIG_ID,
  secondary: CRM_GMAIL_SECONDARY_CONFIG_ID,
};

const SLOT_LABEL: Record<GmailMailboxSlot, string> = {
  primary: "Primary Mailbox",
  secondary: "Secondary Mailbox",
};

const GMAIL_HISTORY_CACHE_TTL_MS = 30_000;
const GMAIL_HISTORY_CACHE_MAX_ENTRIES = 80;
const GMAIL_UNANSWERED_SENDERS_TTL_MS = 120_000;

const gmailHistoryCache = new Map<
  string,
  { expiresAt: number; data: AccountGmailHistoryResponse }
>();

let gmailUnansweredSendersCache:
  | {
      expiresAt: number;
      emails: Set<string>;
      domains: Set<string>;
      latestByEmail: Map<string, number>;
      latestByDomain: Map<string, number>;
    }
  | null = null;

export function invalidateAccountGmailCaches(companyId?: string) {
  gmailUnansweredSendersCache = null;
  if (companyId) {
    for (const key of gmailHistoryCache.keys()) {
      if (key.startsWith(`${companyId}:`)) {
        gmailHistoryCache.delete(key);
      }
    }
  } else {
    gmailHistoryCache.clear();
    invalidateUserGmailCaches();
  }
}

function createSlotOAuthClient(origin?: string) {
  const creds = getSharedGmailOAuthCredentials();
  if (!creds) {
    throw new Error(
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured."
    );
  }
  return new google.auth.OAuth2(
    creds.clientId,
    creds.clientSecret,
    getGmailRedirectUri(origin)
  );
}

async function migrateLegacyMailboxConfig(
  id: string,
  cfg: StoredGmailMailboxConfig
): Promise<void> {
  try {
    const encrypted = serializeEncryptedGmailConfig(cfg);
    await prisma.systemConfig.update({
      where: { id },
      data: { googleRefreshToken: encrypted },
    });
  } catch (err) {
    console.warn(
      `[ACCOUNT-GMAIL] Deferred plaintext token migration for ${id}:`,
      err instanceof Error ? err.message : err
    );
  }
}

async function readMailboxConfig(
  slot: GmailMailboxSlot
): Promise<StoredGmailMailboxConfig | null> {
  const id = SLOT_CONFIG_ID[slot];
  const row = await prisma.systemConfig.findUnique({
    where: { id },
    select: { googleRefreshToken: true },
  });
  const decoded = deserializeStoredGmailConfig(row?.googleRefreshToken);
  if (!decoded) return null;
  if (decoded.needsMigration) {
    await migrateLegacyMailboxConfig(id, decoded.config);
  }
  return decoded.config;
}

async function writeMailboxConfig(
  slot: GmailMailboxSlot,
  cfg: StoredGmailMailboxConfig
): Promise<void> {
  const id = SLOT_CONFIG_ID[slot];
  const serialized = serializeEncryptedGmailConfig(cfg);
  await prisma.systemConfig.upsert({
    where: { id },
    create: { id, googleRefreshToken: serialized },
    update: { googleRefreshToken: serialized },
  });
  invalidateAccountGmailCaches();
}

export async function getAccountGmailStatus(origin?: string): Promise<AccountGmailStatusResponse> {
  const configured = Boolean(getSharedGmailOAuthCredentials());
  const { statuses } = await loadAllCompanyMailboxSnapshot();
  return {
    configured,
    hasAnyConnected: statuses.some((m) => m.connected),
    mailboxes: statuses,
    redirectUriHint: getGmailRedirectUri(origin),
  };
}

export function buildAccountGmailAuthUrl(params: {
  origin?: string;
  slot?: GmailMailboxSlot;
  returnTo?: string | null;
}): string {
  const slot: GmailMailboxSlot = params.slot === "secondary" ? "secondary" : "primary";
  const client = createSlotOAuthClient(params.origin);
  const state = encodeGmailOAuthState({
    mode: "shared",
    slot,
    returnTo: params.returnTo,
  });

  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "select_account consent",
    hd: ALLOWED_COMPANY_GMAIL_DOMAIN,
    state,
    scope: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });
}

export async function completeAccountGmailOAuthCallback(params: {
  code: string;
  origin: string;
  userId: string;
  slot: GmailMailboxSlot;
}): Promise<{ emailAddress: string; slot: GmailMailboxSlot }> {
  const client = createSlotOAuthClient(params.origin);
  const { tokens } = await client.getToken(params.code);
  const existing = await readMailboxConfig(params.slot);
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

  // Guard against accidentally binding the exact same address to both primary and secondary slots
  const otherSlot: GmailMailboxSlot = params.slot === "primary" ? "secondary" : "primary";
  const otherCfg = await readMailboxConfig(otherSlot);
  if (otherCfg && otherCfg.emailAddress.trim().toLowerCase() === emailAddress) {
    throw new Error(
      `${emailAddress} is already connected as the ${SLOT_LABEL[otherSlot]}. Please choose a different Gmail account.`
    );
  }

  await writeMailboxConfig(params.slot, {
    refreshToken,
    emailAddress,
    connectedByUserId: params.userId,
    connectedAt: new Date().toISOString(),
    lastSyncedAt: existing?.lastSyncedAt ?? null,
  });

  return { emailAddress, slot: params.slot };
}

export async function disconnectAccountGmailMailbox(
  slot: GmailMailboxSlot
): Promise<void> {
  await prisma.systemConfig
    .delete({ where: { id: SLOT_CONFIG_ID[slot] } })
    .catch(() => undefined);
  invalidateAccountGmailCaches();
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

/**
 * Downloads a raw binary attachment from any connected company `@carebeau-enjoy.com` mailbox.
 * Strictly read-only and authenticated by the calling API route.
 */
export async function fetchAccountGmailAttachmentBinary(params: {
  mailboxEmail?: string | null;
  mailboxSlot?: GmailMailboxSlot;
  messageId: string;
  attachmentId: string;
}): Promise<Buffer> {
  const { gmail } = await resolveGmailClientByEmailOrSlot({
    mailboxEmail: params.mailboxEmail,
    mailboxSlot: params.mailboxSlot,
  });
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId: params.messageId,
    id: params.attachmentId,
  });
  const data = res.data.data || "";
  if (!data) {
    throw new Error("Attachment payload is empty.");
  }
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64");
}

/**
 * Fetches live Account-level Gmail history across ALL connected `@carebeau-enjoy.com` mailboxes
 * (per-user + legacy shared, deduplicated by emailAddress) in parallel, scoped strictly to
 * this Account's contacts & saved emails.
 */
export async function fetchAccountGmailHistory(params: {
  companyId: string;
  dealId?: string | null;
  keyword?: string | null;
  maxPerMailbox?: number;
  forceRefresh?: boolean;
}): Promise<AccountGmailHistoryResponse> {
  const cacheKey = `${params.companyId}:${params.dealId || ""}:${(params.keyword || "").trim().toLowerCase()}`;
  const now = Date.now();
  if (!params.forceRefresh) {
    const cached = gmailHistoryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const configured = Boolean(getSharedGmailOAuthCredentials());
  const { active: activeMailboxes, statuses: mailboxes } =
    await loadAllCompanyMailboxSnapshot();

  if (activeMailboxes.length === 0) {
    return {
      configured,
      hasAnyConnected: false,
      mailboxes,
      matchedAddresses: [],
      matchedDomains: [],
      threads: [],
      totalMessages: 0,
      queryApplied: null,
    };
  }

  // Strict Account-only single source of truth:
  // Match Gmail threads EXCLUSIVELY from emails saved on the Account tab (Company Profile + People).
  const company = await prisma.company.findUnique({
    where: { id: params.companyId },
    select: {
      id: true,
      email: true,
      emails: true,
      contacts: {
        where: { isActive: true },
        select: { email: true, emails: true },
      },
    },
  });

  if (!company) {
    return {
      configured,
      hasAnyConnected: true,
      mailboxes,
      matchedAddresses: [],
      matchedDomains: [],
      threads: [],
      totalMessages: 0,
      queryApplied: null,
    };
  }

  const accountContactEmails: Array<string | null> = [];
  for (const c of company.contacts) {
    if (c.email) accountContactEmails.push(c.email);
    for (const e of c.emails) {
      if (e) accountContactEmails.push(e);
    }
  }

  const targets = collectAccountEmailTargets({
    companyEmail: company.email,
    companyEmails: company.emails,
    contactEmails: accountContactEmails,
    boundChannelEmails: [],
    exportEntityDomains: [],
    exportEntityWebsites: [],
    internalEmails: activeMailboxes.map((m) => m.emailAddress),
  });

  const gmailQuery = buildAccountGmailSearchQuery({
    externalEmails: targets.externalEmails,
    corporateDomains: targets.corporateDomains,
    keyword: params.keyword,
  });

  if (!gmailQuery) {
    return {
      configured,
      hasAnyConnected: true,
      mailboxes,
      matchedAddresses: targets.externalEmails,
      matchedDomains: targets.corporateDomains,
      threads: [],
      totalMessages: 0,
      queryApplied: null,
    };
  }

  const allowedExternalSet = new Set(targets.externalEmails);
  const maxThreads = Math.max(1, Math.min(params.maxPerMailbox ?? 25, 30));

  const perMailboxResults = await Promise.all(
    activeMailboxes.map(async (mb): Promise<AccountGmailMessageDTO[]> => {
      try {
        const gmail = createCachedGmailClientByKey(mb.key, mb.refreshToken);
        const mailboxEmail = mb.emailAddress;
        const slot = mb.slot;

        // Fetch whole threads via threads.list + threads.get (fewer HTTP calls than 20x messages.get
        // and never truncates multi-message conversations mid-thread).
        const listRes = await gmail.users.threads.list({
          userId: "me",
          q: gmailQuery,
          maxResults: maxThreads,
        });
        const threadIds = (listRes.data.threads || [])
          .map((t) => t.id)
          .filter((id): id is string => Boolean(id));

        if (threadIds.length === 0) return [];

        const threadResponses = await mapWithConcurrency(threadIds, 10, async (threadId) => {
          try {
            const res = await gmail.users.threads.get({
              userId: "me",
              id: threadId,
              format: "full",
            });
            return res.data.messages || [];
          } catch {
            return [];
          }
        });

        const parsedDtos: AccountGmailMessageDTO[] = [];
        for (const threadMessages of threadResponses) {
          // Keep full history during AI keyword search (up to 50 msgs) & up to 25 msgs in UI so 19-msg threads aren't truncated
          const recentMsgs = threadMessages.slice(params.keyword ? -50 : -25);
          for (const msg of recentMsgs) {
            const msgId = msg.id;
            if (!msgId) continue;
            const headers = msg.payload?.headers;
            const fromRaw = getHeader(headers, "From") || "";
            const toRaw = getHeader(headers, "To") || "";
            const ccRaw = getHeader(headers, "Cc");
            const replyToRaw = getHeader(headers, "Reply-To");
            const subject = getHeader(headers, "Subject") || "(No subject)";
            const messageIdHeader = getHeader(headers, "Message-ID");
            const referencesHeader = getHeader(headers, "References");
            const autoSubmitted = getHeader(headers, "Auto-Submitted");
            const precedence = getHeader(headers, "Precedence");
            const listUnsubscribe = getHeader(headers, "List-Unsubscribe");
            const fromEmail = extractEmailAddress(fromRaw);

            const direction: "SENT" | "RECEIVED" =
              isInternalTeamEmail(fromEmail, mailboxEmail, targets.internalDomains) ||
              (msg.labelIds || []).includes("SENT")
                ? "SENT"
                : "RECEIVED";

            const isAutomatedNoise =
              direction === "RECEIVED" &&
              isAutomatedNoiseEmail({
                from: fromRaw,
                subject,
                autoSubmitted,
                precedence,
                listUnsubscribe,
              });

            const dateMs = msg.internalDate ? Number(msg.internalDate) : Date.now();
            const dateIso = Number.isFinite(dateMs)
              ? new Date(dateMs).toISOString()
              : new Date().toISOString();

            const snippet = (msg.snippet || "").trim();
            const payload = msg.payload as GmailMimePart | undefined;
            const extractedBody = extractGmailBodyText(payload);
            const attachments = extractGmailInboundAttachments(
              msg.payload as GmailRawMimePartLike | undefined
            );
            const attachmentNames = attachments.map((a) => a.fileName);

            const dto: AccountGmailMessageDTO = {
              id: msgId,
              threadId: msg.threadId || null,
              mailboxSlot: slot,
              mailboxEmail,
              direction,
              from: fromRaw || fromEmail || "",
              to: toRaw || "",
              cc: ccRaw || null,
              replyTo: replyToRaw || null,
              subject,
              date: dateIso,
              snippet,
              bodyText: (extractedBody || snippet).slice(0, 4500),
              messageIdHeader,
              referencesHeader,
              isAutomatedNoise,
              attachmentNames,
              attachments,
            };

            const belongsToAnyDomain =
              targets.corporateDomains.length > 0
                ? targets.corporateDomains.some((dom) =>
                    doesGmailMessageBelongToEntity({
                      from: dto.from,
                      to: dto.to,
                      cc: dto.cc,
                      replyTo: dto.replyTo,
                      myEmail: mailboxEmail,
                      companyDomain: dom,
                      allowedExternalEmails: allowedExternalSet,
                      extraInternalDomains: targets.internalDomains,
                    })
                  )
                : doesGmailMessageBelongToEntity({
                    from: dto.from,
                    to: dto.to,
                    cc: dto.cc,
                    replyTo: dto.replyTo,
                    myEmail: mailboxEmail,
                    companyDomain: null,
                    allowedExternalEmails: allowedExternalSet,
                    extraInternalDomains: targets.internalDomains,
                  });

            if (belongsToAnyDomain) {
              parsedDtos.push(dto);
            }
          }
        }

        return parsedDtos;
      } catch {
        return [];
      }
    })
  );

  const merged = mergeAndDeduplicateMailboxMessages(perMailboxResults.flat());
  const threads = groupAccountGmailThreads(merged);

  const response: AccountGmailHistoryResponse = {
    configured,
    hasAnyConnected: true,
    mailboxes,
    matchedAddresses: targets.externalEmails,
    matchedDomains: targets.corporateDomains,
    threads,
    totalMessages: merged.length,
    queryApplied: gmailQuery,
  };

  if (gmailHistoryCache.size >= GMAIL_HISTORY_CACHE_MAX_ENTRIES) {
    const oldestKey = gmailHistoryCache.keys().next().value;
    if (oldestKey) gmailHistoryCache.delete(oldestKey);
  }
  gmailHistoryCache.set(cacheKey, {
    expiresAt: Date.now() + GMAIL_HISTORY_CACHE_TTL_MS,
    data: response,
  });

  return response;
}

export interface PreparedAccountGmailCompose {
  gmail: ReturnType<typeof createCachedGmailClientByKey>;
  raw: string;
  fromEmail: string;
  mailboxSlot: GmailMailboxSlot;
  externalTo: string[];
  cleanSubject: string;
  cleanBody: string;
  threadId: string | null;
}

/**
 * Shared recipient safety & RFC 2822 MIME builder used by both Send and Draft creation.
 * STRICT OPTION 1 (Model C): Always authenticates through `senderUserId`'s OWN connected
 * `@carebeau-enjoy.com` Gmail account — never falls back to another person's mailbox.
 */
export async function prepareAccountGmailCompose(params: {
  senderUserId: string;
  senderMode?: GmailSenderMode | null;
  mailboxSlot?: GmailMailboxSlot;
  threadOwnerEmail?: string | null;
  to: string;
  cc?: string | null;
  bcc?: string | null;
  subject: string;
  body: string;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  quotedText?: string | null;
}): Promise<PreparedAccountGmailCompose> {
  const myAccount = await requireUserGmailClientForSend(
    params.senderUserId,
    params.senderMode
  );
  const { active } = await loadAllCompanyMailboxSnapshot();
  const connectedEmails = new Set(active.map((m) => m.emailAddress));
  const myEmail = myAccount.emailAddress;
  connectedEmails.add(myEmail);

  const parsedTo = parseEmailAddressList(params.to);
  if (parsedTo.length === 0) throw new Error("Please enter a valid recipient email address.");
  const externalTo = parsedTo.filter((addr) => addr !== myEmail);
  if (externalTo.length === 0) throw new Error(`Cannot send email to your own connected address (${myEmail}).`);

  const toSet = new Set(externalTo);
  const baseCc = parseEmailAddressList(params.cc).filter((addr) => addr !== myEmail && !toSet.has(addr));
  const hybridHeaders = resolveHybridReplySafetyHeaders({
    senderMode: myAccount.senderMode,
    senderEmail: myEmail,
    teamInboxEmail: myAccount.teamInboxEmail,
    existingTo: externalTo,
    existingCc: baseCc,
  });
  const cleanCc = hybridHeaders.cc;
  const ccSet = new Set(cleanCc);
  const cleanBcc = parseEmailAddressList(params.bcc).filter(
    (addr) => addr !== myEmail && !toSet.has(addr) && !ccSet.has(addr)
  );
  if (![...externalTo, ...cleanCc, ...cleanBcc].some((addr) => !connectedEmails.has(addr))) {
    throw new Error("Recipient must include at least one external customer email address.");
  }

  const cleanSubject = params.subject.trim();
  const cleanBody = params.body.trim();
  if (!cleanSubject) throw new Error("Email subject is required.");
  if (!cleanBody) throw new Error("Email message body is required.");

  const raw = buildRichRawMimeMessage({
    from: myEmail,
    to: externalTo.join(", "),
    cc: cleanCc.length > 0 ? cleanCc.join(", ") : null,
    bcc: cleanBcc.length > 0 ? cleanBcc.join(", ") : null,
    replyTo: hybridHeaders.replyTo,
    subject: cleanSubject,
    body: cleanBody,
    quotedText: params.quotedText?.trim() || null,
    signatureHtml: params.signatureHtml ?? null,
    signatureText: params.signatureText ?? null,
    attachments: params.attachments ?? null,
    inReplyTo: params.inReplyTo?.trim() || null,
    references: params.references?.trim() || null,
  });

  const safeThreadId = resolveSafeGmailThreadId({
    threadId: params.threadId,
    threadOwnerEmail: params.threadOwnerEmail,
    senderEmail: myEmail,
  });

  return {
    gmail: myAccount.gmail,
    raw,
    fromEmail: myEmail,
    mailboxSlot: myEmail === "export@carebeau-enjoy.com" ? "primary" : "secondary",
    externalTo,
    cleanSubject,
    cleanBody,
    threadId: safeThreadId,
  };
}

/** Sends a real outbound email via the logged-in user's own @carebeau-enjoy.com Gmail. */
export async function sendAccountGmailMessage(params: {
  senderUserId: string;
  senderMode?: GmailSenderMode | null;
  mailboxSlot?: GmailMailboxSlot;
  threadOwnerEmail?: string | null;
  to: string;
  cc?: string | null;
  bcc?: string | null;
  subject: string;
  body: string;
  signatureHtml?: string | null;
  signatureText?: string | null;
  attachments?: GmailOutgoingAttachment[] | null;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  quotedText?: string | null;
}): Promise<{
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  fromEmail: string;
  mailboxSlot: GmailMailboxSlot;
  sentTo: string[];
}> {
  const prepared = await prepareAccountGmailCompose(params);
  const sentRes = await prepared.gmail.users.messages.send({
    userId: "me",
    requestBody: { raw: prepared.raw, ...(prepared.threadId ? { threadId: prepared.threadId } : {}) },
  });
  gmailHistoryCache.clear();
  gmailUnansweredSendersCache = null;
  return {
    gmailMessageId: sentRes.data.id || null,
    gmailThreadId: sentRes.data.threadId || null,
    fromEmail: prepared.fromEmail,
    mailboxSlot: prepared.mailboxSlot,
    sentTo: prepared.externalTo,
  };
}

export async function getConnectedGmailClientEntries(): Promise<
  Array<{
    slot: GmailMailboxSlot;
    emailAddress: string;
    gmail: ReturnType<typeof createCachedGmailClientByKey>;
  }>
> {
  const { active } = await loadAllCompanyMailboxSnapshot();
  return active.map((mb) => ({
    slot: mb.slot,
    emailAddress: mb.emailAddress,
    gmail: createCachedGmailClientByKey(mb.key, mb.refreshToken),
  }));
}

/**
 * Lightweight 2-minute-cached check across ALL connected `@carebeau-enjoy.com` mailboxes returning:
 * 1) `alertCompanyIds`: companies with unanswered inbound Gmail threads (bouncing Gmail icon)
 * 2) `latestGmailMsByCompanyId`: newest human email timestamp (inbound OR outbound) per company
 *    for zero-extra-call Kanban purple AI Activity Sync star parity.
 */
export async function fetchPipelineBoardGmailSignals(
  companyIds: string[]
): Promise<{
  alertCompanyIds: string[];
  latestGmailMsByCompanyId: Record<string, number>;
}> {
  const cleanIds = Array.from(
    new Set(companyIds.map((id) => id.trim()).filter(Boolean))
  ).slice(0, 200);
  if (cleanIds.length === 0) return { alertCompanyIds: [], latestGmailMsByCompanyId: {} };

  const { active: activeMailboxes } = await loadAllCompanyMailboxSnapshot();
  if (activeMailboxes.length === 0) return { alertCompanyIds: [], latestGmailMsByCompanyId: {} };

  const connectedEmails = activeMailboxes.map((m) => m.emailAddress);
  const internalDomains = Array.from(
    new Set(
      connectedEmails
        .map((e) => extractCorporateDomainFromEmail(e))
        .filter((d): d is string => Boolean(d))
    )
  );

  const now = Date.now();
  let unansweredEmails: Set<string>;
  let unansweredDomains: Set<string>;
  let latestByEmail: Map<string, number>;
  let latestByDomain: Map<string, number>;

  if (gmailUnansweredSendersCache && gmailUnansweredSendersCache.expiresAt > now) {
    unansweredEmails = gmailUnansweredSendersCache.emails;
    unansweredDomains = gmailUnansweredSendersCache.domains;
    latestByEmail = gmailUnansweredSendersCache.latestByEmail;
    latestByDomain = gmailUnansweredSendersCache.latestByDomain;
  } else {
    const latestInboundByEmail = new Map<string, number>();
    const latestInboundByDomain = new Map<string, number>();
    const latestOutboundByEmail = new Map<string, number>();
    const latestOutboundByDomain = new Map<string, number>();

    const recordParticipantTimestamp = (
      targetEmails: Map<string, number>,
      targetDomains: Map<string, number>,
      participants: string[],
      mailboxEmail: string,
      tsMs: number
    ) => {
      for (const addr of participants) {
        if (isInternalTeamEmail(addr, mailboxEmail, internalDomains)) continue;
        if (tsMs > (targetEmails.get(addr) ?? 0)) targetEmails.set(addr, tsMs);
        const corpDom = extractCorporateDomainFromEmail(addr);
        if (corpDom && tsMs > (targetDomains.get(corpDom) ?? 0)) {
          targetDomains.set(corpDom, tsMs);
        }
      }
    };

    await Promise.all(
      activeMailboxes.map(async (mb) => {
        try {
          const gmail = createCachedGmailClientByKey(mb.key, mb.refreshToken);
          const listRes = await gmail.users.threads.list({
            userId: "me",
            q: "(in:inbox OR in:sent) newer_than:14d -category:promotions -category:social",
            maxResults: 100,
          });
          const threadIds = (listRes.data.threads || [])
            .map((t) => t.id)
            .filter((id): id is string => Boolean(id));
          if (threadIds.length === 0) return;

          const mailboxEmail = mb.emailAddress;

          await mapWithConcurrency(threadIds, 12, async (tid) => {
            try {
              const threadRes = await gmail.users.threads.get({
                userId: "me",
                id: tid,
                format: "metadata",
                metadataHeaders: [
                  "From",
                  "To",
                  "Cc",
                  "Reply-To",
                  "Subject",
                  "Auto-Submitted",
                  "Precedence",
                  "List-Unsubscribe",
                ],
              });
              const msgs = threadRes.data.messages || [];
              // Inspect from newest to oldest to find the latest human message
              for (let i = msgs.length - 1; i >= 0; i -= 1) {
                const msg = msgs[i];
                const headers = msg.payload?.headers;
                const fromRaw = getHeader(headers, "From") || "";
                const toRaw = getHeader(headers, "To") || "";
                const ccRaw = getHeader(headers, "Cc") || "";
                const replyToRaw = getHeader(headers, "Reply-To") || "";
                const subject = getHeader(headers, "Subject") || "";
                const fromEmail = extractEmailAddress(fromRaw);
                const msgDateMs = Number(msg.internalDate) || Date.now();
                const participantEmails = [
                  ...parseEmailAddressList(fromRaw),
                  ...parseEmailAddressList(replyToRaw),
                  ...parseEmailAddressList(toRaw),
                  ...parseEmailAddressList(ccRaw),
                ];

                const isSent =
                  isInternalTeamEmail(fromEmail, mailboxEmail, internalDomains) ||
                  (msg.labelIds || []).includes("SENT");
                if (isSent) {
                  // Record team reply timestamp so auto-forwarded copies in another mailbox
                  // (e.g. export@ -> salesexport@) do not keep a stale unread alert active.
                  recordParticipantTimestamp(
                    latestOutboundByEmail,
                    latestOutboundByDomain,
                    participantEmails,
                    mailboxEmail,
                    msgDateMs
                  );
                  return;
                }

                const isNoise = isAutomatedNoiseEmail({
                  from: fromRaw,
                  subject,
                  autoSubmitted: getHeader(headers, "Auto-Submitted"),
                  precedence: getHeader(headers, "Precedence"),
                  listUnsubscribe: getHeader(headers, "List-Unsubscribe"),
                });
                if (isNoise) continue;

                recordParticipantTimestamp(
                  latestInboundByEmail,
                  latestInboundByDomain,
                  participantEmails,
                  mailboxEmail,
                  msgDateMs
                );
                return;
              }
            } catch {
              // ignore individual thread fetch errors
            }
          });
        } catch {
          // non-fatal if mailbox token temporarily fails
        }
      })
    );

    const resolved = resolveCrossMailboxUnansweredTargets({
      latestInboundByEmail,
      latestInboundByDomain,
      latestOutboundByEmail,
      latestOutboundByDomain,
    });
    unansweredEmails = resolved.emails;
    unansweredDomains = resolved.domains;
    latestByEmail = new Map(latestInboundByEmail);
    for (const [k, ts] of latestOutboundByEmail) {
      if (ts > (latestByEmail.get(k) ?? 0)) latestByEmail.set(k, ts);
    }
    latestByDomain = new Map(latestInboundByDomain);
    for (const [k, ts] of latestOutboundByDomain) {
      if (ts > (latestByDomain.get(k) ?? 0)) latestByDomain.set(k, ts);
    }

    gmailUnansweredSendersCache = {
      expiresAt: now + GMAIL_UNANSWERED_SENDERS_TTL_MS,
      emails: unansweredEmails,
      domains: unansweredDomains,
      latestByEmail,
      latestByDomain,
    };
  }

  if (
    unansweredEmails.size === 0 &&
    unansweredDomains.size === 0 &&
    latestByEmail.size === 0 &&
    latestByDomain.size === 0
  ) {
    return { alertCompanyIds: [], latestGmailMsByCompanyId: {} };
  }

  const companies = await prisma.company.findMany({
    where: { id: { in: cleanIds } },
    select: {
      id: true,
      email: true,
      emails: true,
      contacts: {
        where: { isActive: true },
        select: { email: true, emails: true },
      },
    },
  });

  const matchedCompanyIds: string[] = [];
  const latestGmailMsByCompanyId: Record<string, number> = {};
  for (const company of companies) {
    const contactEmails: Array<string | null> = [];
    for (const c of company.contacts) {
      if (c.email) contactEmails.push(c.email);
      for (const e of c.emails) {
        if (e) contactEmails.push(e);
      }
    }
    const targets = collectAccountEmailTargets({
      companyEmail: company.email,
      companyEmails: company.emails,
      contactEmails,
      boundChannelEmails: [],
      exportEntityDomains: [],
      exportEntityWebsites: [],
      internalEmails: connectedEmails,
    });
    const hasMatch =
      targets.externalEmails.some((e) => unansweredEmails.has(e)) ||
      targets.corporateDomains.some((d) => unansweredDomains.has(d));
    if (hasMatch) matchedCompanyIds.push(company.id);

    let maxTs = 0;
    for (const e of targets.externalEmails) {
      const ts = latestByEmail.get(e) ?? 0;
      if (ts > maxTs) maxTs = ts;
    }
    for (const d of targets.corporateDomains) {
      const ts = latestByDomain.get(d) ?? 0;
      if (ts > maxTs) maxTs = ts;
    }
    if (maxTs > 0) latestGmailMsByCompanyId[company.id] = maxTs;
  }

  return { alertCompanyIds: matchedCompanyIds, latestGmailMsByCompanyId };
}

export async function fetchPipelineBoardGmailAlertCompanyIds(
  companyIds: string[]
): Promise<string[]> {
  const { alertCompanyIds } = await fetchPipelineBoardGmailSignals(companyIds);
  return alertCompanyIds;
}
