import "server-only";

import { google } from "googleapis";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  decryptGmailRefreshToken,
  encryptGmailRefreshToken,
} from "./gmail-token-codec";
import { encodeGmailOAuthState } from "./account-gmail-core";
import type { GmailSignatureFields } from "./gmail-mime-core";
import {
  createCachedGmailClientByKey,
  createSharedGmailOAuthClient,
  getSharedGmailOAuthCredentials,
  invalidateUserGmailCaches,
  loadAllCompanyMailboxSnapshot,
} from "./company-gmail-pool";
import {
  ALLOWED_COMPANY_GMAIL_DOMAIN,
  MY_GMAIL_NOT_CONNECTED_CODE,
  TEAM_EXPORT_GMAIL_EMAIL,
  buildDefaultSignatureForUser,
  buildMyGmailAuthHref,
  canUserUseCompanyGmail,
  isAllowedCompanyGmailEmail,
  normalizeGmailSenderMode,
  parseStoredUserSignature,
  type GmailSenderMode,
  type GmailSenderOptionDTO,
  type MyGmailAccountStatusDTO,
} from "./user-gmail-core";

export {
  createCachedGmailClientByKey,
  createSharedGmailOAuthClient,
  getCompanyGmailRedirectUri,
  getSharedGmailOAuthCredentials,
  invalidateUserGmailCaches,
  loadAllCompanyMailboxSnapshot,
  resolveGmailClientByEmailOrSlot,
  type ActiveCompanyMailboxEntry,
} from "./company-gmail-pool";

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
  const [user, row, snapshot] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, gmailSignatureJson: true },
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
    loadAllCompanyMailboxSnapshot(),
  ]);

  const connectHref = buildMyGmailAuthHref(returnTo);
  const teamEntry =
    snapshot.active.find((m) => m.emailAddress === TEAM_EXPORT_GMAIL_EMAIL) ?? null;
  const teamInboxConnected = Boolean(teamEntry);
  const teamInboxEmail = teamEntry?.emailAddress ?? TEAM_EXPORT_GMAIL_EMAIL;

  const decrypted = row ? decryptGmailRefreshToken(row.encryptedRefreshToken) : null;
  const keyMismatch = Boolean(row && !decrypted);
  const personalConnected = Boolean(
    row && decrypted && isAllowedCompanyGmailEmail(row.emailAddress)
  );
  const personalEmail = row?.emailAddress?.trim().toLowerCase() ?? null;

  const isCompanyMember = canUserUseCompanyGmail({
    userLoginEmail: user?.email ?? null,
    connectedPersonalEmail: personalConnected ? personalEmail : null,
  });

  const senderOptions: GmailSenderOptionDTO[] = [];
  if (isCompanyMember && teamInboxConnected) {
    senderOptions.push({
      mode: "team",
      emailAddress: teamInboxEmail,
      label: `${teamInboxEmail.split("@")[0]}@ (Team)`,
      routesRepliesToTeam: false,
    });
  }
  if (
    isCompanyMember &&
    personalConnected &&
    personalEmail &&
    personalEmail !== teamInboxEmail
  ) {
    senderOptions.push({
      mode: "personal",
      emailAddress: personalEmail,
      label: `${personalEmail.split("@")[0]}@ (Personal)`,
      routesRepliesToTeam: teamInboxConnected,
    });
  } else if (
    isCompanyMember &&
    personalConnected &&
    personalEmail &&
    !teamInboxConnected
  ) {
    senderOptions.push({
      mode: "personal",
      emailAddress: personalEmail,
      label: `${personalEmail.split("@")[0]}@`,
      routesRepliesToTeam: false,
    });
  }

  const canSend = senderOptions.length > 0;
  const defaultSenderMode: GmailSenderMode = senderOptions[0]?.mode ?? "team";
  const rawSig = user?.gmailSignatureJson ?? row?.signatureJson ?? null;
  const fallbackSigEmail = personalEmail || user?.email || teamInboxEmail;
  const signature = isCompanyMember
    ? parseStoredUserSignature(rawSig, {
        fullName: user?.name,
        emailAddress: fallbackSigEmail,
        contactEmail: teamInboxEmail,
      })
    : null;

  return {
    configured,
    allowedDomain: ALLOWED_COMPANY_GMAIL_DOMAIN,
    isCompanyMember,
    canSend,
    teamInboxEmail: teamInboxConnected ? teamInboxEmail : null,
    teamInboxConnected,
    connected: personalConnected,
    keyMismatch,
    emailAddress: personalEmail,
    defaultSenderMode,
    senderOptions,
    connectedAt: row ? row.connectedAt.toISOString() : null,
    lastSyncedAt: row?.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    signature,
    userLoginEmail: user?.email ?? null,
    userDisplayName: user?.name ?? null,
    connectHref,
  };
}

export async function updateMyGmailSignature(
  userId: string,
  rawSignature: unknown
): Promise<GmailSignatureFields> {
  const [user, row] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    }),
    prisma.userGmailAccount.findUnique({
      where: { userId },
      select: { id: true, emailAddress: true },
    }),
  ]);
  if (
    !user ||
    !canUserUseCompanyGmail({
      userLoginEmail: user.email,
      connectedPersonalEmail: row?.emailAddress ?? null,
    })
  ) {
    throw new Error(
      `Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} team members can save a company email signature.`
    );
  }
  const normalized = parseStoredUserSignature(rawSignature, {
    fullName: user.name,
    emailAddress: row?.emailAddress || user.email || TEAM_EXPORT_GMAIL_EMAIL,
    contactEmail: TEAM_EXPORT_GMAIL_EMAIL,
  });
  const jsonVal = normalized as unknown as Prisma.InputJsonValue;
  await Promise.all([
    prisma.user.update({
      where: { id: userId },
      data: { gmailSignatureJson: jsonVal },
    }),
    row
      ? prisma.userGmailAccount.update({
          where: { userId },
          data: { signatureJson: jsonVal },
        })
      : Promise.resolve(),
  ]);
  return normalized;
}

export async function disconnectMyGmailAccount(userId: string): Promise<void> {
  await prisma.userGmailAccount
    .delete({ where: { userId } })
    .catch(() => undefined);
  invalidateUserGmailCaches();
}

/**
 * HYBRID TEAM INBOX GATE:
 * - Strictly requires `@carebeau-enjoy.com` membership (via CRM email or connected personal mailbox).
 * - Defaults to `senderMode: "team"` (`export@carebeau-enjoy.com`) so customer replies always
 *   return to the department inbox while attaching the actor's personal DB signature.
 * - Supports `senderMode: "personal"` for reps who connected their own `@carebeau-enjoy.com`
 *   mailbox (paired with automatic `Reply-To` & `Cc: export@` safety headers).
 */
export async function requireUserGmailClientForSend(
  userId: string,
  requestedMode?: GmailSenderMode | null
): Promise<{
  gmail: ReturnType<typeof createCachedGmailClientByKey>;
  emailAddress: string;
  senderMode: GmailSenderMode;
  teamInboxEmail: string | null;
  userId: string;
  signature: GmailSignatureFields;
}> {
  const [user, row, snapshot] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true, gmailSignatureJson: true },
    }),
    prisma.userGmailAccount.findUnique({
      where: { userId },
      select: {
        emailAddress: true,
        encryptedRefreshToken: true,
        signatureJson: true,
      },
    }),
    loadAllCompanyMailboxSnapshot(),
  ]);

  const personalToken = row ? decryptGmailRefreshToken(row.encryptedRefreshToken) : null;
  const personalEmail =
    row && personalToken && isAllowedCompanyGmailEmail(row.emailAddress)
      ? row.emailAddress.trim().toLowerCase()
      : null;

  if (
    !canUserUseCompanyGmail({
      userLoginEmail: user?.email ?? null,
      connectedPersonalEmail: personalEmail,
    })
  ) {
    throw new Error(
      `[${MY_GMAIL_NOT_CONNECTED_CODE}] Only @${ALLOWED_COMPANY_GMAIL_DOMAIN} team accounts can send emails. Connect a @${ALLOWED_COMPANY_GMAIL_DOMAIN} Gmail in Profile → My Gmail.`
    );
  }

  const teamEntry =
    snapshot.active.find((m) => m.emailAddress === TEAM_EXPORT_GMAIL_EMAIL) ?? null;
  const mode = normalizeGmailSenderMode(requestedMode);
  const rawSig = user?.gmailSignatureJson ?? row?.signatureJson ?? null;

  if (mode === "personal" && personalEmail && personalToken) {
    return {
      gmail: createCachedGmailClientByKey(`user:${userId}`, personalToken),
      emailAddress: personalEmail,
      senderMode: personalEmail === TEAM_EXPORT_GMAIL_EMAIL ? "team" : "personal",
      teamInboxEmail: teamEntry?.emailAddress ?? TEAM_EXPORT_GMAIL_EMAIL,
      userId,
      signature: parseStoredUserSignature(rawSig, {
        fullName: user?.name,
        emailAddress: personalEmail,
        contactEmail: TEAM_EXPORT_GMAIL_EMAIL,
      }),
    };
  }

  if (teamEntry) {
    return {
      gmail: createCachedGmailClientByKey(teamEntry.key, teamEntry.refreshToken),
      emailAddress: teamEntry.emailAddress,
      senderMode: "team",
      teamInboxEmail: teamEntry.emailAddress,
      userId,
      signature: parseStoredUserSignature(rawSig, {
        fullName: user?.name,
        emailAddress: personalEmail || user?.email || teamEntry.emailAddress,
        contactEmail: teamEntry.emailAddress,
      }),
    };
  }

  if (personalEmail && personalToken) {
    return {
      gmail: createCachedGmailClientByKey(`user:${userId}`, personalToken),
      emailAddress: personalEmail,
      senderMode: "personal",
      teamInboxEmail: null,
      userId,
      signature: parseStoredUserSignature(rawSig, {
        fullName: user?.name,
        emailAddress: personalEmail,
        contactEmail: personalEmail,
      }),
    };
  }

  throw new Error(
    `[${MY_GMAIL_NOT_CONNECTED_CODE}] ${TEAM_EXPORT_GMAIL_EMAIL} is not connected yet. Connect it in Profile → My Gmail.`
  );
}
