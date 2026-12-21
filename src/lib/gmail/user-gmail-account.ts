import "server-only";

import { google } from "googleapis";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  decryptGmailRefreshToken,
  encryptGmailRefreshToken,
  inspectStoredGmailConfig,
} from "./gmail-token-codec";
import {
  encodeGmailOAuthState,
  type AccountGmailMailboxStatus,
  type GmailMailboxSlot,
} from "./account-gmail-core";
import type { GmailSignatureFields } from "./gmail-mime-core";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  MY_GMAIL_NOT_CONNECTED_CODE,
  buildDefaultSignatureForUser,
  buildMyGmailAuthHref,
  isAllowedCompanyGmailEmail,
  parseStoredUserSignature,
  type MyGmailAccountStatusDTO,
} from "./user-gmail-core";

const SHARED_PRIMARY_CONFIG_ID = "export_plan_gmail_oauth";
const SHARED_SECONDARY_CONFIG_ID = "crm_gmail_oauth_secondary";
const ACTIVE_MAILBOXES_CACHE_TTL_MS = 30_000;

export interface ActiveCompanyMailboxEntry {
  /** Stable cache/display key (e.g. `user:<userId>` or `shared:primary`) */
  key: string;
  slot: GmailMailboxSlot;
  emailAddress: string;
  refreshToken: string;
  source: "user" | "shared";
  userId?: string | null;
  ownerName?: string | null;
  connectedAt?: string | null;
  lastSyncedAt?: string | null;
}

interface MailboxLoadSnapshot {
  active: ActiveCompanyMailboxEntry[];
  statuses: AccountGmailMailboxStatus[];
}

const userGmailAccessTokenCache = new Map<
  string,
  { accessToken: string; expiryDate: number }
>();

let activeCompanyMailboxesCache: {
  expiresAt: number;
  snapshot: MailboxLoadSnapshot;
} | null = null;

export function invalidateUserGmailCaches(): void {
  activeCompanyMailboxesCache = null;
  userGmailAccessTokenCache.clear();
}

export function getSharedGmailOAuthCredentials(): {
  clientId: string;
  clientSecret: string;
} | null {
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

export function getCompanyGmailRedirectUri(origin?: string): string {
  const base =
    origin ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3003";
  return `${base.replace(/\/$/, "")}/api/plan/gmail/callback`;
}

export function createSharedGmailOAuthClient(origin?: string) {
  const creds = getSharedGmailOAuthCredentials();
  if (!creds) {
    throw new Error(
      "Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured."
    );
  }
  return new google.auth.OAuth2(
    creds.clientId,
    creds.clientSecret,
    getCompanyGmailRedirectUri(origin)
  );
}

export function createCachedGmailClientByKey(
  cacheKey: string,
  refreshToken: string
) {
  const client = createSharedGmailOAuthClient();
  const tokenKey = `${cacheKey}:${refreshToken.slice(0, 24)}`;
  const cached = userGmailAccessTokenCache.get(tokenKey);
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
      userGmailAccessTokenCache.set(tokenKey, {
        accessToken: tokens.access_token,
        expiryDate: tokens.expiry_date || Date.now() + 50 * 60 * 1000,
      });
    }
  });
  return google.gmail({ version: "v1", auth: client });
}

export function buildUserGmailAuthUrl(params: {
  origin?: string;
  returnTo?: string | null;
  loginHintEmail?: string | null;
}): string {
  const client = createSharedGmailOAuthClient(params.origin);
  const state = encodeGmailOAuthState({
    mode: "user",
    slot: "primary",
    returnTo: params.returnTo || "/profile?tab=gmail",
  });
  const loginHint = isAllowedCompanyGmailEmail(params.loginHintEmail)
    ? params.loginHintEmail!.trim().toLowerCase()
    : undefined;

  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "select_account consent",
    hd: ALLOWED_COMPANY_GMAIL_DOMAIN,
    ...(loginHint ? { login_hint: loginHint } : {}),
    state,
    scope: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.compose",
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });
}

export async function completeUserGmailOAuthCallback(params: {
  code: string;
  origin: string;
  userId: string;
}): Promise<{ emailAddress: string }> {
  const client = createSharedGmailOAuthClient(params.origin);
  const { tokens } = await client.getToken(params.code);

  const existingRow = await prisma.userGmailAccount.findUnique({
    where: { userId: params.userId },
    select: { encryptedRefreshToken: true, signatureJson: true },
  });
  const existingRefresh = decryptGmailRefreshToken(
    existingRow?.encryptedRefreshToken
  );
  const refreshToken = tokens.refresh_token || existingRefresh;
  if (!refreshToken) {
    throw new Error(
      "Google did not return a refresh token. Please revoke prior access and reconnect with consent."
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
    throw new Error("Unable to read Gmail address from Google account.");
  }

  if (!isAllowedCompanyGmailEmail(emailAddress)) {
    throw new Error(
      `Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} company emails are permitted (${emailAddress} is not allowed).`
    );
  }

  const claimedByOther = await prisma.userGmailAccount.findUnique({
    where: { emailAddress },
    select: { userId: true },
  });
  if (claimedByOther && claimedByOther.userId !== params.userId) {
    throw new Error(
      `${emailAddress} is already connected to another CRM user.`
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { name: true },
  });

  const encryptedRefreshToken = encryptGmailRefreshToken(refreshToken);
  const signatureData = existingRow?.signatureJson
    ? (existingRow.signatureJson as Prisma.InputJsonValue)
    : (buildDefaultSignatureForUser({
        fullName: user?.name,
        emailAddress,
      }) as unknown as Prisma.InputJsonValue);

  await prisma.userGmailAccount.upsert({
    where: { userId: params.userId },
    create: {
      userId: params.userId,
      emailAddress,
      encryptedRefreshToken,
      signatureJson: signatureData,
      connectedAt: new Date(),
    },
    update: {
      emailAddress,
      encryptedRefreshToken,
      connectedAt: new Date(),
      ...(existingRow?.signatureJson ? {} : { signatureJson: signatureData }),
    },
  });

  invalidateUserGmailCaches();
  return { emailAddress };
}

export async function getMyGmailAccountStatus(
  userId: string,
  returnTo?: string | null
): Promise<MyGmailAccountStatusDTO> {
  const configured = Boolean(getSharedGmailOAuthCredentials());
  const [user, row] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true },
    }),
    prisma.userGmailAccount.findUnique({
      where: { userId },
      select: {
        emailAddress: true,
        encryptedRefreshToken: true,
        signatureJson: true,
        connectedAt: true,
        lastSyncedAt: true,
      },
    }),
  ]);

  const connectHref = buildMyGmailAuthHref(returnTo);

  if (!row) {
    return {
      configured,
      allowedDomain: ALLOWED_COMPANY_GMAIL_DOMAIN,
      connected: false,
      keyMismatch: false,
      emailAddress: null,
      connectedAt: null,
      lastSyncedAt: null,
      signature: null,
      userLoginEmail: user?.email ?? null,
      userDisplayName: user?.name ?? null,
      connectHref,
    };
  }

  const decrypted = decryptGmailRefreshToken(row.encryptedRefreshToken);
  const keyMismatch = !decrypted;
  const isDomainValid = isAllowedCompanyGmailEmail(row.emailAddress);
  const connected = Boolean(decrypted && isDomainValid);

  return {
    configured,
    allowedDomain: ALLOWED_COMPANY_GMAIL_DOMAIN,
    connected,
    keyMismatch,
    emailAddress: row.emailAddress,
    connectedAt: row.connectedAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    signature: parseStoredUserSignature(row.signatureJson, {
      fullName: user?.name,
      emailAddress: row.emailAddress,
    }),
    userLoginEmail: user?.email ?? null,
    userDisplayName: user?.name ?? null,
    connectHref,
  };
}

export async function updateMyGmailSignature(
  userId: string,
  rawSignature: unknown
): Promise<GmailSignatureFields> {
  const row = await prisma.userGmailAccount.findUnique({
    where: { userId },
    select: {
      id: true,
      emailAddress: true,
      user: { select: { name: true } },
    },
  });
  if (!row) {
    throw new Error(
      `Connect your @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail before editing your signature.`
    );
  }
  const normalized = parseStoredUserSignature(rawSignature, {
    fullName: row.user?.name,
    emailAddress: row.emailAddress,
  });
  await prisma.userGmailAccount.update({
    where: { userId },
    data: {
      signatureJson: normalized as unknown as Prisma.InputJsonValue,
    },
  });
  return normalized;
}

export async function disconnectMyGmailAccount(userId: string): Promise<void> {
  await prisma.userGmailAccount
    .delete({ where: { userId } })
    .catch(() => undefined);
  invalidateUserGmailCaches();
}

/**
 * STRICT OPTION 1 GATE:
 * Every outbound Gmail Send / Save Draft across Pipeline, Contact, Radar, AI Mode,
 * and AI Manager MUST pass through this function.
 * Rejects immediately if the logged-in user has not connected their own @carebeau-enjoy.com Gmail.
 */
export async function requireUserGmailClientForSend(userId: string): Promise<{
  gmail: ReturnType<typeof createCachedGmailClientByKey>;
  emailAddress: string;
  userId: string;
  signature: GmailSignatureFields;
}> {
  const row = await prisma.userGmailAccount.findUnique({
    where: { userId },
    select: {
      emailAddress: true,
      encryptedRefreshToken: true,
      signatureJson: true,
      user: { select: { name: true } },
    },
  });

  if (!row) {
    throw new Error(
      `[${MY_GMAIL_NOT_CONNECTED_CODE}] Connect your @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail in Profile → My Gmail before sending emails.`
    );
  }

  const emailAddress = row.emailAddress.trim().toLowerCase();
  if (!isAllowedCompanyGmailEmail(emailAddress)) {
    throw new Error(
      `[${MY_GMAIL_NOT_CONNECTED_CODE}] Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} company Gmail accounts are allowed to send emails.`
    );
  }

  const refreshToken = decryptGmailRefreshToken(row.encryptedRefreshToken);
  if (!refreshToken) {
    throw new Error(
      `[${MY_GMAIL_NOT_CONNECTED_CODE}] Your Gmail connection needs to be reconnected in Profile → My Gmail.`
    );
  }

  return {
    gmail: createCachedGmailClientByKey(`user:${userId}`, refreshToken),
    emailAddress,
    userId,
    signature: parseStoredUserSignature(row.signatureJson, {
      fullName: row.user?.name,
      emailAddress,
    }),
  };
}

/**
 * SHARED VISIBILITY AGGREGATOR (Model C):
 * Loads ALL connected `@carebeau-enjoy.com` mailboxes across the team
 * (per-user `UserGmailAccount` rows + legacy shared `SystemConfig` slots),
 * deduplicated by lowercase emailAddress so no mailbox is ever queried twice.
 */
export async function loadAllCompanyMailboxSnapshot(): Promise<MailboxLoadSnapshot> {
  const now = Date.now();
  if (activeCompanyMailboxesCache && activeCompanyMailboxesCache.expiresAt > now) {
    return activeCompanyMailboxesCache.snapshot;
  }

  const configured = Boolean(getSharedGmailOAuthCredentials());
  const [userRows, sharedRows] = await Promise.all([
    prisma.userGmailAccount.findMany({
      orderBy: { connectedAt: "asc" },
      select: {
        userId: true,
        emailAddress: true,
        encryptedRefreshToken: true,
        connectedAt: true,
        lastSyncedAt: true,
        user: { select: { name: true } },
      },
    }),
    prisma.systemConfig.findMany({
      where: {
        id: { in: [SHARED_PRIMARY_CONFIG_ID, SHARED_SECONDARY_CONFIG_ID] },
      },
      select: { id: true, googleRefreshToken: true },
    }),
  ]);

  const seenEmails = new Set<string>();
  const active: ActiveCompanyMailboxEntry[] = [];
  const statuses: AccountGmailMailboxStatus[] = [];

  for (const row of userRows) {
    const email = row.emailAddress.trim().toLowerCase();
    if (!isAllowedCompanyGmailEmail(email)) continue;
    const refreshToken = decryptGmailRefreshToken(row.encryptedRefreshToken);
    const keyMismatch = !refreshToken;
    const slot: GmailMailboxSlot =
      email === "export@carebeau-enjoy.com" ? "primary" : "secondary";

    statuses.push({
      slot,
      label: row.user?.name ? `${row.user.name} (${email})` : email,
      configured,
      connected: Boolean(refreshToken),
      keyMismatch,
      emailAddress: email,
      connectedAt: row.connectedAt.toISOString(),
      lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
      source: "user",
      ownerName: row.user?.name ?? null,
    });

    if (refreshToken && !seenEmails.has(email)) {
      seenEmails.add(email);
      active.push({
        key: `user:${row.userId}`,
        slot,
        emailAddress: email,
        refreshToken,
        source: "user",
        userId: row.userId,
        ownerName: row.user?.name ?? null,
        connectedAt: row.connectedAt.toISOString(),
        lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
      });
    }
  }

  const sharedDefs: Array<{ slot: GmailMailboxSlot; id: string; label: string }> = [
    { slot: "primary", id: SHARED_PRIMARY_CONFIG_ID, label: "Company Inbox (Primary)" },
    { slot: "secondary", id: SHARED_SECONDARY_CONFIG_ID, label: "Company Inbox (Secondary)" },
  ];

  for (const def of sharedDefs) {
    const found = sharedRows.find((r) => r.id === def.id);
    const inspected = inspectStoredGmailConfig(found?.googleRefreshToken);
    const email = inspected.emailAddress?.trim().toLowerCase() || null;

    if (email && seenEmails.has(email)) {
      // Already represented by a personal UserGmailAccount — do not duplicate!
      continue;
    }
    if (email && !isAllowedCompanyGmailEmail(email)) {
      continue;
    }

    if (inspected.status === "OK" && inspected.config && email) {
      seenEmails.add(email);
      active.push({
        key: `shared:${def.slot}`,
        slot: def.slot,
        emailAddress: email,
        refreshToken: inspected.config.refreshToken,
        source: "shared",
        connectedAt: inspected.config.connectedAt ?? null,
        lastSyncedAt: inspected.config.lastSyncedAt ?? null,
      });
      statuses.push({
        slot: def.slot,
        label: def.label,
        configured,
        connected: true,
        keyMismatch: false,
        emailAddress: email,
        connectedAt: inspected.config.connectedAt ?? null,
        lastSyncedAt: inspected.config.lastSyncedAt ?? null,
        source: "shared",
      });
    } else if (inspected.status === "KEY_MISMATCH") {
      statuses.push({
        slot: def.slot,
        label: def.label,
        configured,
        connected: false,
        keyMismatch: true,
        emailAddress: email,
        connectedAt: null,
        lastSyncedAt: null,
        source: "shared",
      });
    }
  }

  const snapshot: MailboxLoadSnapshot = { active, statuses };
  activeCompanyMailboxesCache = {
    expiresAt: now + ACTIVE_MAILBOXES_CACHE_TTL_MS,
    snapshot,
  };
  return snapshot;
}

export async function resolveGmailClientByEmailOrSlot(params: {
  mailboxEmail?: string | null;
  mailboxSlot?: GmailMailboxSlot;
}): Promise<{
  gmail: ReturnType<typeof createCachedGmailClientByKey>;
  emailAddress: string;
}> {
  const { active } = await loadAllCompanyMailboxSnapshot();
  const targetEmail = params.mailboxEmail?.trim().toLowerCase() || "";
  const matched =
    (targetEmail
      ? active.find((m) => m.emailAddress === targetEmail)
      : undefined) ||
    (params.mailboxSlot
      ? active.find((m) => m.slot === params.mailboxSlot)
      : undefined) ||
    active[0];

  if (!matched) {
    throw new Error("No connected @carebeau-enjoy.com Gmail mailbox available.");
  }

  return {
    gmail: createCachedGmailClientByKey(matched.key, matched.refreshToken),
    emailAddress: matched.emailAddress,
  };
}
