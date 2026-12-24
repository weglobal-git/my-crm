import {
  getDefaultGmailSignature,
  type GmailSignatureFields,
} from "./gmail-mime-core";
import { sanitizeGmailReturnTo } from "./account-gmail-core";

export const ALLOWED_COMPANY_GMAIL_DOMAIN = "carebeau-enjoy.com";
export const TEAM_EXPORT_GMAIL_EMAIL = "export@carebeau-enjoy.com";
export const MY_GMAIL_NOT_CONNECTED_CODE = "MY_GMAIL_NOT_CONNECTED";

/**
 * Supports optional secondary outbound domains via `ALLOWED_COMPANY_GMAIL_DOMAINS`
 * (comma-separated, e.g. `carebeautrade.com`) while always preserving primary `carebeau-enjoy.com`.
 */
export function getAllowedCompanyGmailDomains(): string[] {
  const extraRaw =
    typeof process !== "undefined"
      ? process.env.ALLOWED_COMPANY_GMAIL_DOMAINS || ""
      : "";
  const set = new Set<string>([ALLOWED_COMPANY_GMAIL_DOMAIN]);
  for (const token of extraRaw.split(",")) {
    const clean = token.trim().toLowerCase();
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(clean)) {
      set.add(clean);
    }
  }
  return Array.from(set);
}

export type GmailSenderMode = "team" | "personal";

export interface GmailSenderOptionDTO {
  mode: GmailSenderMode;
  emailAddress: string;
  label: string;
  /** True when sending from a personal address automatically sets Reply-To & Cc to export@ */
  routesRepliesToTeam: boolean;
}

export interface MyGmailAccountStatusDTO {
  configured: boolean;
  allowedDomain: string;
  /** True when user has a @carebeau-enjoy.com CRM email OR connected personal @carebeau-enjoy.com mailbox */
  isCompanyMember: boolean;
  /** True when user is authorized and at least one sending mailbox (Team export@ or Personal) is ready */
  canSend: boolean;
  teamInboxEmail: string | null;
  teamInboxConnected: boolean;
  /** True when user has connected their own personal @carebeau-enjoy.com mailbox */
  connected: boolean;
  keyMismatch: boolean;
  emailAddress: string | null;
  defaultSenderMode: GmailSenderMode;
  senderOptions: GmailSenderOptionDTO[];
  connectedAt: string | null;
  lastSyncedAt: string | null;
  signature: GmailSignatureFields | null;
  userLoginEmail: string | null;
  userDisplayName: string | null;
  connectHref: string;
}

export function normalizeGmailSenderMode(raw: unknown): GmailSenderMode {
  return raw === "personal" ? "personal" : "team";
}

/**
 * Strictly allows ONLY company `@carebeau-enjoy.com` Gmail addresses (Model C / Hybrid).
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
  return getAllowedCompanyGmailDomains().includes(domain);
}

export function canUserUseCompanyGmail(params: {
  userLoginEmail?: string | null;
  connectedPersonalEmail?: string | null;
}): boolean {
  return (
    isAllowedCompanyGmailEmail(params.userLoginEmail) ||
    isAllowedCompanyGmailEmail(params.connectedPersonalEmail)
  );
}

/**
 * Hybrid Team Inbox safety net:
 * When a rep explicitly chooses to send from a personal `@carebeau-enjoy.com` address
 * (e.g. `salesexport@`) instead of the department Team Inbox (`export@`), automatically
 * sets `Reply-To: export@carebeau-enjoy.com` and appends `export@` to `Cc` so customer
 * replies always return to `export@` and never bypass the department inbox.
 */
export function resolveHybridReplySafetyHeaders(params: {
  senderMode: GmailSenderMode;
  senderEmail: string;
  teamInboxEmail?: string | null;
  existingTo?: readonly string[];
  existingCc?: readonly string[];
  existingBcc?: readonly string[];
  /** For cold 1-to-1 outreach, route team copy via silent Bcc instead of visible Cc */
  suppressTeamCc?: boolean;
}): { replyTo: string | null; cc: string[]; bcc: string[] } {
  const sender = params.senderEmail.trim().toLowerCase();
  const team = (params.teamInboxEmail || TEAM_EXPORT_GMAIL_EMAIL).trim().toLowerCase();
  const cleanCc = [...(params.existingCc ?? [])];
  const cleanBcc = [...(params.existingBcc ?? [])];

  if (
    params.senderMode !== "personal" ||
    !team ||
    !isAllowedCompanyGmailEmail(team) ||
    sender === team
  ) {
    return { replyTo: null, cc: cleanCc, bcc: cleanBcc };
  }

  const alreadyTargeted = new Set(
    [...(params.existingTo ?? []), ...cleanCc, ...cleanBcc].map((a) =>
      a.trim().toLowerCase()
    )
  );
  if (!alreadyTargeted.has(team)) {
    if (params.suppressTeamCc) {
      cleanBcc.push(team);
    } else {
      cleanCc.push(team);
    }
  }
  return { replyTo: team, cc: cleanCc, bcc: cleanBcc };
}

export function buildMyGmailAuthHref(returnTo?: string | null): string {
  const safePath = sanitizeGmailReturnTo(returnTo || "/profile?tab=gmail");
  return `/api/plan/gmail/auth?mode=user&returnTo=${encodeURIComponent(safePath)}`;
}

/**
 * Prevents Gmail 404 errors when replying from `export@` to a thread received in `salesexport@`
 * (or vice versa). Gmail `threadId`s are mailbox-scoped, while RFC `In-Reply-To` + `References`
 * thread conversations cleanly across mailboxes.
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
 * Builds a user-specific SB Interlab Rich HTML Signature default:
 * - Preserves `export@carebeau-enjoy.com`'s exact existing signature layout
 * - For all other `@carebeau-enjoy.com` staff, fills THEIR own name & defaults the
 *   reply email to `export@carebeau-enjoy.com` (department Team Inbox) unless customized.
 */
export function buildDefaultSignatureForUser(params: {
  fullName?: string | null;
  emailAddress: string;
  contactEmail?: string | null;
}): GmailSignatureFields {
  const cleanEmail = params.emailAddress.trim().toLowerCase();
  if (cleanEmail === TEAM_EXPORT_GMAIL_EMAIL) {
    return getDefaultGmailSignature(cleanEmail);
  }
  const base = getDefaultGmailSignature(TEAM_EXPORT_GMAIL_EMAIL);
  const displayName =
    params.fullName?.trim() ||
    cleanEmail.split("@")[0]?.replace(/[._-]+/g, " ") ||
    "Export Team";
  return {
    ...base,
    fullName: displayName,
    jobTitle: "Export Sales",
    mobile: "",
    email: (params.contactEmail || TEAM_EXPORT_GMAIL_EMAIL).trim().toLowerCase(),
  };
}

function asTrimmedString(value: unknown, fallback: string, maxLen = 160): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, maxLen);
}

export function parseStoredUserSignature(
  raw: unknown,
  fallback: { fullName?: string | null; emailAddress: string; contactEmail?: string | null }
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
