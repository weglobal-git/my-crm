import {
  getDefaultGmailSignature,
  type GmailSignatureFields,
} from "./gmail-mime-core";
import { sanitizeGmailReturnTo } from "./account-gmail-core";

export const ALLOWED_COMPANY_GMAIL_DOMAIN = "carebeau-enjoy.com";
export const MY_GMAIL_NOT_CONNECTED_CODE = "MY_GMAIL_NOT_CONNECTED";

export interface MyGmailAccountStatusDTO {
  configured: boolean;
  allowedDomain: string;
  connected: boolean;
  keyMismatch: boolean;
  emailAddress: string | null;
  connectedAt: string | null;
  lastSyncedAt: string | null;
  signature: GmailSignatureFields | null;
  userLoginEmail: string | null;
  userDisplayName: string | null;
  connectHref: string;
}

/**
 * Strictly allows ONLY company `@carebeau-enjoy.com` Gmail addresses (Model C).
 * Rejects personal `@gmail.com`, subdomains, spoofing (`carebeau-enjoy.com.evil.com`),
 * or malformed strings.
 */
export function isAllowedCompanyGmailEmail(
  email: string | null | undefined
): boolean {
  if (!email || typeof email !== "string") return false;
  const clean = email.trim().toLowerCase();
  const parts = clean.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || /\s/.test(local)) return false;
  return domain === ALLOWED_COMPANY_GMAIL_DOMAIN;
}

export function buildMyGmailAuthHref(returnTo?: string | null): string {
  const safePath = sanitizeGmailReturnTo(returnTo || "/profile?tab=gmail");
  return `/api/plan/gmail/auth?mode=user&returnTo=${encodeURIComponent(safePath)}`;
}

/**
 * Prevents Gmail 404 errors when User B replies from `salesexport@` to an email thread
 * that originally arrived in User A's `export@` mailbox (Gmail `threadId`s are mailbox-scoped,
 * while RFC `In-Reply-To` + `References` still thread conversations cleanly across mailboxes).
 */
export function resolveSafeGmailThreadId(params: {
  threadId?: string | null;
  threadOwnerEmail?: string | null;
  senderEmail: string;
}): string | null {
  const tid = params.threadId?.trim() || "";
  if (!tid) return null;
  const owner = params.threadOwnerEmail?.trim().toLowerCase() || "";
  const sender = params.senderEmail.trim().toLowerCase();
  if (!owner || !sender) return null;
  return owner === sender ? tid : null;
}

/**
 * Builds a safe, user-specific SB Interlab Rich HTML Signature default:
 * - Preserves `export@carebeau-enjoy.com`'s exact existing signature layout
 * - For all other `@carebeau-enjoy.com` staff, fills THEIR own name & email
 *   so sales reps never accidentally sign another manager's name or phone number.
 */
export function buildDefaultSignatureForUser(params: {
  fullName?: string | null;
  emailAddress: string;
}): GmailSignatureFields {
  const cleanEmail = params.emailAddress.trim().toLowerCase();
  if (cleanEmail === "export@carebeau-enjoy.com") {
    return getDefaultGmailSignature(cleanEmail);
  }
  const base = getDefaultGmailSignature(cleanEmail);
  const displayName =
    params.fullName?.trim() ||
    cleanEmail.split("@")[0]?.replace(/[._-]+/g, " ") ||
    "Export Team";
  return {
    ...base,
    fullName: displayName,
    jobTitle: "Export Sales",
    mobile: "",
    email: cleanEmail,
  };
}

function asTrimmedString(value: unknown, fallback: string, maxLen = 160): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLen);
}

export function parseStoredUserSignature(
  raw: unknown,
  fallback: { fullName?: string | null; emailAddress: string }
): GmailSignatureFields {
  const defaults = buildDefaultSignatureForUser(fallback);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaults;
  }
  const rec = raw as Record<string, unknown>;
  return {
    enabled: typeof rec.enabled === "boolean" ? rec.enabled : defaults.enabled,
    greeting: asTrimmedString(rec.greeting, defaults.greeting, 80),
    fullName: asTrimmedString(rec.fullName, defaults.fullName, 120),
    jobTitle: asTrimmedString(rec.jobTitle, defaults.jobTitle, 120),
    mobile: asTrimmedString(rec.mobile, defaults.mobile, 100),
    email: asTrimmedString(rec.email, defaults.email, 120) || defaults.email,
    companyName: asTrimmedString(rec.companyName, defaults.companyName, 120),
    addressLine1: asTrimmedString(rec.addressLine1, defaults.addressLine1, 160),
    addressLine2: asTrimmedString(rec.addressLine2, defaults.addressLine2, 160),
    tel: asTrimmedString(rec.tel, defaults.tel, 80),
    websiteLabel: asTrimmedString(rec.websiteLabel, defaults.websiteLabel, 80),
    websiteUrl: asTrimmedString(rec.websiteUrl, defaults.websiteUrl, 160),
  };
}
