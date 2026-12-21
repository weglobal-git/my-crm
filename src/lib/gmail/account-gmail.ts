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
  type AccountGmailHistoryResponse,
  type AccountGmailMailboxStatus,
  type AccountGmailMessageDTO,
  type AccountGmailStatusResponse,
  type GmailMailboxSlot,
} from "./account-gmail-core";

import {
  deserializeStoredGmailConfig,
  inspectStoredGmailConfig,
  serializeEncryptedGmailConfig,
  type StoredGmailMailboxConfig,
} from "./gmail-token-codec";

export const CRM_GMAIL_SECONDARY_CONFIG_ID = "crm_gmail_oauth_secondary";

const SLOT_CONFIG_ID: Record<GmailMailboxSlot, string> = {
  primary: EXPORT_GMAIL_CONFIG_ID,
  secondary: CRM_GMAIL_SECONDARY_CONFIG_ID,
};

const SLOT_LABEL: Record<GmailMailboxSlot, string> = {
  primary: "Primary Mailbox",
  secondary: "Secondary Mailbox",
};

function getGmailOAuthCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId =
    process.env.GOOGLE_GMAIL_CLIENT_ID ||
    process.env.GOOGLE_CLIENT_ID ||
    process.env.GOOGLE_DRIVE_CLIENT_ID ||
    "";
  const clientSecret =
    process.env.GOOGLE_GMAIL_CLIENT_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GOOGLE_DRIVE_CLIENT_SECRET ||
    "";
  if (!clientId.trim() || !clientSecret.trim()) return null;
  return { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
}

// Short-lived in-memory caches for Gmail OAuth access tokens & thread history.
// Eliminates redundant ~300-400ms OAuth refresh roundtrips and repeated Gmail API fetches
// when users switch tabs or reopen the same deal card within 30 seconds.
const GMAIL_HISTORY_CACHE_TTL_MS = 30_000;
const GMAIL_HISTORY_CACHE_MAX_ENTRIES = 80;
const GMAIL_MAILBOX_CFG_CACHE_TTL_MS = 30_000;
const GMAIL_UNANSWERED_SENDERS_TTL_MS = 120_000;

const gmailAccessTokenCache = new Map<
  string,
  { accessToken: string; expiryDate: number }
>();
const gmailHistoryCache = new Map<
  string,
  { expiresAt: number; data: AccountGmailHistoryResponse }
>();
interface LoadedMailboxRow {
  slot: GmailMailboxSlot;
  cfg: StoredGmailMailboxConfig | null;
  keyMismatch?: boolean;
  storedEmail?: string | null;
}

let gmailMailboxConfigsCache: { expiresAt: number; rows: LoadedMailboxRow[] } | null = null;
let gmailUnansweredSendersCache:
  | {
      expiresAt: number;
      emails: Set<string>;
      domains: Set<string>;
    }
  | null = null;

export function invalidateAccountGmailCaches(companyId?: string) {
  gmailMailboxConfigsCache = null;
  gmailUnansweredSendersCache = null;
  if (companyId) {
    for (const key of gmailHistoryCache.keys()) {
      if (key.startsWith(`${companyId}:`)) {
        gmailHistoryCache.delete(key);
      }
    }
  } else {
    gmailHistoryCache.clear();
    gmailAccessTokenCache.clear();
  }
}

function createSlotOAuthClient(origin?: string) {
  const creds = getGmailOAuthCredentials();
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

function createCachedSlotGmailClient(slot: GmailMailboxSlot, refreshToken: string) {
  const client = createSlotOAuthClient();
  const tokenKey = `${slot}:${refreshToken.slice(0, 24)}`;
  const cached = gmailAccessTokenCache.get(tokenKey);
  const now = Date.now();
  if (cached && cached.expiryDate > now + 60_000) {
    client.setCredentials({
      refresh_token: refreshToken,
      access_token: cached.accessToken,
      expiry_date: cached.expiryDate,
    });
  } else {
    client.setCredentials({ refresh_token: refreshToken });
  }
  client.on("tokens", (tokens) => {
    if (tokens.access_token) {
      gmailAccessTokenCache.set(tokenKey, {
        accessToken: tokens.access_token,
        expiryDate: tokens.expiry_date || Date.now() + 50 * 60 * 1000,
      });
    }
  });
  return google.gmail({ version: "v1", auth: client });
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

async function loadAllMailboxConfigs(): Promise<LoadedMailboxRow[]> {
  const now = Date.now();
  if (gmailMailboxConfigsCache && gmailMailboxConfigsCache.expiresAt > now) {
    return gmailMailboxConfigsCache.rows;
  }
  const rows = await prisma.systemConfig.findMany({
    where: { id: { in: [SLOT_CONFIG_ID.primary, SLOT_CONFIG_ID.secondary] } },
    select: { id: true, googleRefreshToken: true },
  });
  const migrations: Promise<void>[] = [];
  const parseRow = (slot: GmailMailboxSlot): LoadedMailboxRow => {
    const id = SLOT_CONFIG_ID[slot];
    const found = rows.find((r) => r.id === id);
    const inspected = inspectStoredGmailConfig(found?.googleRefreshToken);
    if (inspected.status === "OK" && inspected.config) {
      if (inspected.needsMigration) migrations.push(migrateLegacyMailboxConfig(id, inspected.config));
      return { slot, cfg: inspected.config };
    }
    return {
      slot,
      cfg: null,
      keyMismatch: inspected.status === "KEY_MISMATCH",
      storedEmail: inspected.emailAddress,
    };
  };
  const result: LoadedMailboxRow[] = [parseRow("primary"), parseRow("secondary")];
  if (migrations.length > 0) await Promise.all(migrations);
  gmailMailboxConfigsCache = { expiresAt: now + GMAIL_MAILBOX_CFG_CACHE_TTL_MS, rows: result };
  return result;
}

function toMailboxStatus(row: LoadedMailboxRow, configured: boolean): AccountGmailMailboxStatus {
  const { slot, cfg, keyMismatch, storedEmail } = row;
  return {
    slot,
    label: SLOT_LABEL[slot],
    configured,
    connected: Boolean(cfg?.refreshToken && cfg?.emailAddress),
    keyMismatch: Boolean(keyMismatch),
    emailAddress: cfg?.emailAddress ?? (keyMismatch ? storedEmail ?? null : null),
    connectedAt: cfg?.connectedAt ?? null,
    lastSyncedAt: cfg?.lastSyncedAt ?? null,
  };
}

export async function getAccountGmailStatus(origin?: string): Promise<AccountGmailStatusResponse> {
  const configured = Boolean(getGmailOAuthCredentials());
  const all = await loadAllMailboxConfigs();
  const mailboxes = all.map((entry) => toMailboxStatus(entry, configured));
  return {
    configured,
    hasAnyConnected: mailboxes.some((m) => m.connected),
    mailboxes,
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
    slot,
    returnTo: params.returnTo,
  });

  return client.generateAuthUrl({
    access_type: "offline",
    // Always show account chooser + consent so connecting the secondary mailbox
    // never silently re-authorizes the primary mailbox.
    prompt: "select_account consent",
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
 * Downloads a raw binary attachment from a connected shared Gmail mailbox.
 * Strictly read-only and authenticated by the calling API route.
 */
export async function fetchAccountGmailAttachmentBinary(params: {
  mailboxSlot: GmailMailboxSlot;
  messageId: string;
  attachmentId: string;
}): Promise<Buffer> {
  const stored = await readMailboxConfig(params.mailboxSlot);
  if (!stored) {
    throw new Error(`${SLOT_LABEL[params.mailboxSlot]} is not connected.`);
  }
  const gmail = createCachedSlotGmailClient(params.mailboxSlot, stored.refreshToken);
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
 * Fetches live Account-level Gmail history across ALL connected shared mailboxes
 * (Primary + Secondary) in parallel, scoped strictly to this Account's contacts,
 * emails, corporate domains, and bound EMAIL channels.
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

  const configured = Boolean(getGmailOAuthCredentials());
  const allSlots = await loadAllMailboxConfigs();
  const mailboxes = allSlots.map((entry) => toMailboxStatus(entry, configured));
  const activeMailboxes = allSlots.filter(
    (entry): entry is LoadedMailboxRow & { cfg: StoredGmailMailboxConfig } =>
      Boolean(entry.cfg?.refreshToken && entry.cfg?.emailAddress)
  );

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
    internalEmails: activeMailboxes.map((m) => m.cfg.emailAddress),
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
  const maxThreads = Math.max(1, Math.min(Math.ceil((params.maxPerMailbox ?? 20) / 2), 10));

  const perMailboxResults = await Promise.all(
    activeMailboxes.map(async ({ slot, cfg }): Promise<AccountGmailMessageDTO[]> => {
      try {
        const gmail = createCachedSlotGmailClient(slot, cfg.refreshToken);
        const mailboxEmail = cfg.emailAddress.trim().toLowerCase();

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

        const threadResponses = await mapWithConcurrency(threadIds, 6, async (threadId) => {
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
          // Cap very long threads to the latest 12 messages per thread to keep payloads lean
          const recentMsgs = threadMessages.slice(-12);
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
  gmail: ReturnType<typeof createCachedSlotGmailClient>;
  raw: string;
  fromEmail: string;
  mailboxSlot: GmailMailboxSlot;
  externalTo: string[];
  cleanSubject: string;
  cleanBody: string;
  threadId: string | null;
}

/** Shared recipient safety & RFC 2822 MIME builder used by both Send and Draft creation. */
export async function prepareAccountGmailCompose(params: {
  mailboxSlot: GmailMailboxSlot;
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
  const stored = await readMailboxConfig(params.mailboxSlot);
  if (!stored) throw new Error(`${SLOT_LABEL[params.mailboxSlot]} is not connected. Connect Gmail first.`);

  const allSlots = await loadAllMailboxConfigs();
  const connectedEmails = new Set(
    allSlots.map((s) => s.cfg?.emailAddress?.trim().toLowerCase()).filter((e): e is string => Boolean(e))
  );
  const myEmail = stored.emailAddress.trim().toLowerCase();
  const parsedTo = parseEmailAddressList(params.to);
  if (parsedTo.length === 0) throw new Error("Please enter a valid recipient email address.");
  const externalTo = parsedTo.filter((addr) => addr !== myEmail);
  if (externalTo.length === 0) throw new Error(`Cannot send email to your own connected address (${myEmail}).`);

  const toSet = new Set(externalTo);
  const cleanCc = parseEmailAddressList(params.cc).filter((addr) => addr !== myEmail && !toSet.has(addr));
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

  const gmail = createCachedSlotGmailClient(params.mailboxSlot, stored.refreshToken);
  const raw = buildRichRawMimeMessage({
    from: stored.emailAddress,
    to: externalTo.join(", "),
    cc: cleanCc.length > 0 ? cleanCc.join(", ") : null,
    bcc: cleanBcc.length > 0 ? cleanBcc.join(", ") : null,
    subject: cleanSubject,
    body: cleanBody,
    quotedText: params.quotedText?.trim() || null,
    signatureHtml: params.signatureHtml ?? null,
    signatureText: params.signatureText ?? null,
    attachments: params.attachments ?? null,
    inReplyTo: params.inReplyTo?.trim() || null,
    references: params.references?.trim() || null,
  });

  return {
    gmail,
    raw,
    fromEmail: stored.emailAddress,
    mailboxSlot: params.mailboxSlot,
    externalTo,
    cleanSubject,
    cleanBody,
    threadId: params.threadId?.trim() || null,
  };
}

/** Sends a real outbound email via Gmail. Strictly requires explicit human action; never auto-invoked. */
export async function sendAccountGmailMessage(params: {
  mailboxSlot: GmailMailboxSlot;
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
    gmail: ReturnType<typeof createCachedSlotGmailClient>;
  }>
> {
  const allSlots = await loadAllMailboxConfigs();
  return allSlots
    .filter(
      (entry): entry is { slot: GmailMailboxSlot; cfg: StoredGmailMailboxConfig } =>
        Boolean(entry.cfg?.refreshToken && entry.cfg?.emailAddress)
    )
    .map(({ slot, cfg }) => ({
      slot,
      emailAddress: cfg.emailAddress.trim().toLowerCase(),
      gmail: createCachedSlotGmailClient(slot, cfg.refreshToken),
    }));
}

/**
 * Lightweight 2-minute-cached check for unanswered inbound Gmail threads across
 * connected shared mailboxes. Returns the list of Pipeline `companyId`s whose
 * saved Account/Contact emails or corporate domains currently have a customer email
 * awaiting staff reply. Designed for async non-blocking board alert badges.
 */
export async function fetchPipelineBoardGmailAlertCompanyIds(
  companyIds: string[]
): Promise<string[]> {
  const cleanIds = Array.from(
    new Set(companyIds.map((id) => id.trim()).filter(Boolean))
  ).slice(0, 200);
  if (cleanIds.length === 0) return [];

  const allSlots = await loadAllMailboxConfigs();
  const activeMailboxes = allSlots.filter(
    (entry): entry is { slot: GmailMailboxSlot; cfg: StoredGmailMailboxConfig } =>
      Boolean(entry.cfg?.refreshToken && entry.cfg?.emailAddress)
  );
  if (activeMailboxes.length === 0) return [];

  const connectedEmails = activeMailboxes.map((m) => m.cfg.emailAddress.trim().toLowerCase());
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

  if (gmailUnansweredSendersCache && gmailUnansweredSendersCache.expiresAt > now) {
    unansweredEmails = gmailUnansweredSendersCache.emails;
    unansweredDomains = gmailUnansweredSendersCache.domains;
  } else {
    unansweredEmails = new Set<string>();
    unansweredDomains = new Set<string>();

    await Promise.all(
      activeMailboxes.map(async ({ slot, cfg }) => {
        try {
          const gmail = createCachedSlotGmailClient(slot, cfg.refreshToken);
          const listRes = await gmail.users.threads.list({
            userId: "me",
            q: "in:inbox newer_than:21d -category:promotions -category:social",
            maxResults: 35,
          });
          const threadIds = (listRes.data.threads || [])
            .map((t) => t.id)
            .filter((id): id is string => Boolean(id));
          if (threadIds.length === 0) return;

          const mailboxEmail = cfg.emailAddress.trim().toLowerCase();

          await mapWithConcurrency(threadIds, 8, async (tid) => {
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

                const isSent =
                  isInternalTeamEmail(fromEmail, mailboxEmail, internalDomains) ||
                  (msg.labelIds || []).includes("SENT");
                if (isSent) {
                  // Staff already replied most recently -> thread does not need reply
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

                // Latest human message is an external customer email awaiting reply
                const participantEmails = [
                  ...parseEmailAddressList(fromRaw),
                  ...parseEmailAddressList(replyToRaw),
                  ...parseEmailAddressList(toRaw),
                  ...parseEmailAddressList(ccRaw),
                ];
                for (const addr of participantEmails) {
                  if (isInternalTeamEmail(addr, mailboxEmail, internalDomains)) continue;
                  unansweredEmails.add(addr);
                  const corpDom = extractCorporateDomainFromEmail(addr);
                  if (corpDom) unansweredDomains.add(corpDom);
                }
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

    gmailUnansweredSendersCache = {
      expiresAt: now + GMAIL_UNANSWERED_SENDERS_TTL_MS,
      emails: unansweredEmails,
      domains: unansweredDomains,
    };
  }

  if (unansweredEmails.size === 0 && unansweredDomains.size === 0) return [];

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
  }

  return matchedCompanyIds;
}
