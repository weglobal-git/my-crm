/**
 * Pure Export Progress Tracking types, constants, and calculation helpers.
 * Zero `server-only` imports so client components, server routes, and unit tests
 * share one authoritative contract.
 */

export const TRACKING_STAGE_IDS = [
  "PITCH_SENT",
  "REPLIED",
  "NEGOTIATE",
  "VISIT",
] as const;

export type ActiveTrackingStage = (typeof TRACKING_STAGE_IDS)[number];
export type TrackingStage = ActiveTrackingStage | "DROPPED";

export interface TrackingStageMeta {
  id: ActiveTrackingStage;
  label: string;
  shortLabel: string;
  description: string;
  accentHex: string;
  countsAsContacted: boolean;
}

export const TRACKING_STAGES: readonly TrackingStageMeta[] = [
  {
    id: "PITCH_SENT",
    label: "Leads",
    shortLabel: "Leads",
    description: "New inbound B2B leads (Webflow / Gmail) & newly targeted prospects",
    accentHex: "#38BDF8",
    countsAsContacted: true,
  },
  {
    id: "REPLIED",
    label: "Qualified",
    shortLabel: "Qualified",
    description: "Verified buyer or active two-way communication",
    accentHex: "#C7F33C",
    countsAsContacted: true,
  },
  {
    id: "NEGOTIATE",
    label: "Negotiate",
    shortLabel: "Negotiate",
    description: "Active commercial negotiation on pricing, MOQ, samples, or terms",
    accentHex: "#A78BFA",
    countsAsContacted: true,
  },
  {
    id: "VISIT",
    label: "Visit",
    shortLabel: "Visit",
    description: "Video conference, overseas business trip, or factory visit scheduled",
    accentHex: "#F59E0B",
    countsAsContacted: true,
  },
] as const;

export const LEAD_ORIGIN_IDS = [
  "WEBFLOW_FORM",
  "INBOUND_GMAIL",
  "MARKET_INTELLIGENCE",
  "MANUAL",
] as const;

export type LeadOrigin = (typeof LEAD_ORIGIN_IDS)[number];

export const LEAD_ORIGIN_META: Record<
  LeadOrigin,
  { shortLabel: string; label: string; badgeClass: string }
> = {
  WEBFLOW_FORM: {
    shortLabel: "Form",
    label: "Contact Form (Webflow)",
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  INBOUND_GMAIL: {
    shortLabel: "Gmail",
    label: "Inbound Gmail Lead",
    badgeClass: "bg-[#242D16] text-[#C7F33C] border-[#688523]",
  },
  MARKET_INTELLIGENCE: {
    shortLabel: "Radar",
    label: "Market Intelligence",
    badgeClass: "bg-[#2C2D2E] text-slate-400 border-[#3E3F41]",
  },
  MANUAL: {
    shortLabel: "Manual",
    label: "Manual Intake",
    badgeClass: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  },
};

export function normalizeLeadOrigin(raw: string | null | undefined): LeadOrigin {
  if (raw === "WEBFLOW_FORM") return "WEBFLOW_FORM";
  if (raw === "INBOUND_GMAIL") return "INBOUND_GMAIL";
  if (raw === "MANUAL") return "MANUAL";
  return "MARKET_INTELLIGENCE";
}

export const TRACKING_GOAL_IDS = [
  "OBM_DISTRIBUTOR",
  "OEM_ODM",
  "SERVICE_PARTNER",
  "RETAIL_MARKETPLACE",
] as const;

export type TrackingGoal = (typeof TRACKING_GOAL_IDS)[number];

export const TRACKING_GOALS: readonly {
  id: TrackingGoal;
  shortLabel: string;
  label: string;
}[] = [
  { id: "OBM_DISTRIBUTOR", shortLabel: "OBM", label: "OBM Distributor" },
  { id: "OEM_ODM", shortLabel: "OEM", label: "OEM / ODM" },
  { id: "SERVICE_PARTNER", shortLabel: "3PL / Partner", label: "3PL / Service Partner" },
  { id: "RETAIL_MARKETPLACE", shortLabel: "Retail", label: "Retail / Marketplace" },
] as const;

export function normalizeTrackingGoal(raw: string | null | undefined): TrackingGoal {
  if (raw === "OEM_ODM") return "OEM_ODM";
  if (raw === "SERVICE_PARTNER") return "SERVICE_PARTNER";
  if (raw === "RETAIL_MARKETPLACE") return "RETAIL_MARKETPLACE";
  return "OBM_DISTRIBUTOR";
}

/**
 * Strictly true ONLY when the prospect sent the latest email and we have NOT yet replied.
 * Never triggers when our outbound email timestamp is newer than the prospect's reply.
 */
export function doesCardNeedEmailReply(card: {
  trackingStage?: string | null;
  hasUnreadReply?: boolean;
  lastReplyAt?: string | null;
  lastEmailSentAt?: string | null;
}): boolean {
  if (card.trackingStage === "DROPPED") return false;
  const replyMs = card.lastReplyAt ? Date.parse(card.lastReplyAt) : 0;
  const sentMs = card.lastEmailSentAt ? Date.parse(card.lastEmailSentAt) : 0;
  const validReply = Number.isFinite(replyMs) && replyMs > 0;
  const validSent = Number.isFinite(sentMs) && sentMs > 0;
  if (validSent && validReply && sentMs >= replyMs) {
    return false;
  }
  if (validReply && (!validSent || replyMs > sentMs)) {
    return true;
  }
  return Boolean(card.hasUnreadReply && !validSent);
}

export const VALID_TRACKING_STAGE_SET = new Set<string>([
  ...TRACKING_STAGE_IDS,
  "DROPPED",
]);

/**
 * Normalizes both current 4-column stage IDs and legacy 6-column DB values
 * (`HOMEWORK`, `VIDEO_CALL`, `VISIT_NEGOTIATE`, `WON_CRM`) safely.
 */
export function normalizeTrackingStage(raw: string | null | undefined): TrackingStage {
  if (!raw) return "PITCH_SENT";
  if (raw === "DROPPED") return "DROPPED";
  if (raw === "REPLIED") return "REPLIED";
  if (raw === "NEGOTIATE" || raw === "VIDEO_CALL" || raw === "VISIT_NEGOTIATE") {
    return "NEGOTIATE";
  }
  if (raw === "VISIT" || raw === "WON_CRM") {
    return "VISIT";
  }
  return "PITCH_SENT";
}

export function isValidTrackingStage(val: unknown): val is TrackingStage {
  return typeof val === "string" && VALID_TRACKING_STAGE_SET.has(val);
}

export function isContactedStage(stage: string | null | undefined): boolean {
  if (!stage || stage === "DROPPED" || stage === "HOMEWORK") return false;
  return (
    stage === "PITCH_SENT" ||
    stage === "REPLIED" ||
    stage === "NEGOTIATE" ||
    stage === "VISIT" ||
    stage === "VIDEO_CALL" ||
    stage === "VISIT_NEGOTIATE" ||
    stage === "WON_CRM"
  );
}

export function getTrackingStageLabel(stage: string | null | undefined): string {
  if (!stage) return "Untracked";
  if (stage === "DROPPED") return "Hold / Archived";
  const normalized = normalizeTrackingStage(stage);
  return TRACKING_STAGES.find((s) => s.id === normalized)?.label ?? stage;
}

export const HOMEWORK_CHECKLIST_ITEMS = [
  { key: "verify_importer", label: "Verify distributor / importer website & channels" },
  { key: "find_buyer_contact", label: "Confirm buyer / decision-maker email or LinkedIn" },
  { key: "check_retail_price", label: "Check local shelf prices & target Ex-Work" },
  { key: "prepare_catalog", label: "Select Hero SKUs, catalog & price list" },
  { key: "check_local_fda", label: "Review destination FDA / import requirements" },
] as const;

export type HomeworkChecklistKey = (typeof HOMEWORK_CHECKLIST_ITEMS)[number]["key"];
export type HomeworkChecklistState = Partial<Record<HomeworkChecklistKey, boolean>>;

export function normalizeHomeworkChecklist(raw: unknown): HomeworkChecklistState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: HomeworkChecklistState = {};
  for (const item of HOMEWORK_CHECKLIST_ITEMS) {
    if (obj[item.key] === true) {
      out[item.key] = true;
    }
  }
  return out;
}

export function computeHomeworkProgress(raw: unknown): {
  completed: number;
  total: number;
} {
  const normalized = normalizeHomeworkChecklist(raw);
  let completed = 0;
  for (const item of HOMEWORK_CHECKLIST_ITEMS) {
    if (normalized[item.key]) completed++;
  }
  return { completed, total: HOMEWORK_CHECKLIST_ITEMS.length };
}

export const TRACKING_ACTIVITY_TYPES = [
  "COMMENT",
  "EMAIL_SENT",
  "EMAIL_REPLY",
  "EMAIL_BOUNCED",
  "CATALOG_LINK",
  "CATALOG_VIEWED",
  "LINKEDIN_TOUCH",
  "VIDEO_CALL",
  "CALL_WHATSAPP",
  "MEETING_VISIT",
  "SAMPLE_SENT",
  "STAGE_CHANGE",
  "SYSTEM",
] as const;

export type TrackingActivityType = (typeof TRACKING_ACTIVITY_TYPES)[number];

export const TRACKING_TAG_PRESET_COLORS = [
  "#10B981", // Emerald
  "#0EA5E9", // Sky
  "#3B82F6", // Blue
  "#8B5CF6", // Violet
  "#EC4899", // Pink
  "#F59E0B", // Amber
  "#EF4444", // Rose
  "#C7F33C", // Lime
  "#64748B", // Slate
] as const;

export type FollowUpUrgency = "OVERDUE" | "TODAY" | "UPCOMING" | "NONE";

export function evaluateFollowUpUrgency(
  nextFollowUpAt: string | Date | null | undefined,
  nowMs: number = Date.now()
): FollowUpUrgency {
  if (!nextFollowUpAt) return "NONE";
  const d = typeof nextFollowUpAt === "string" ? new Date(nextFollowUpAt) : nextFollowUpAt;
  if (Number.isNaN(d.getTime())) return "NONE";

  const now = new Date(nowMs);
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const endOfToday = startOfToday + 24 * 60 * 60 * 1000 - 1;
  const targetMs = d.getTime();

  if (targetMs < startOfToday) return "OVERDUE";
  if (targetMs <= endOfToday) return "TODAY";
  return "UPCOMING";
}

/**
 * Returns true for real human/email interactions (excludes system & stage-move logs).
 */
export function isHumanInteractionActivity(activityType: string): boolean {
  return activityType !== "STAGE_CHANGE" && activityType !== "SYSTEM";
}

/**
 * Computes calendar days elapsed since the last real contact timestamp (`0` = today, `1` = yesterday).
 * Returns `null` when no contact has been recorded yet.
 */
export function computeDaysSinceContact(
  lastContactedAt: string | Date | null | undefined,
  now: Date = new Date()
): number | null {
  if (!lastContactedAt) return null;
  const d =
    typeof lastContactedAt === "string"
      ? new Date(lastContactedAt)
      : lastContactedAt;
  if (Number.isNaN(d.getTime())) return null;
  const startNow = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const startThen = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.floor((startNow - startThen) / (24 * 60 * 60 * 1000));
  return Math.max(0, diffDays);
}

/**
 * Compact badge label for elapsed days since last contact (`0d`, `1d`, `5d`, ...).
 */
export function doesCardNeedFollowUp(card: {
  trackingStage?: string | null;
  hasUnreadReply?: boolean;
  lastReplyAt?: string | null;
  lastEmailSentAt?: string | null;
  nextFollowUpAt?: string | null;
  isFollowUpDue?: boolean;
}): boolean {
  if (card.trackingStage === "DROPPED") return false;
  if (doesCardNeedEmailReply(card)) return false;
  if (typeof card.isFollowUpDue === "boolean") return card.isFollowUpDue;
  const urgency = evaluateFollowUpUrgency(card.nextFollowUpAt);
  return urgency === "OVERDUE" || urgency === "TODAY";
}

export function formatDaysSinceContact(days: number | null): string {
  if (days === null) return "—";
  return `${days}d`;
}

export type MapCoverageGapTier =
  | "UNTAPPED_HOT"
  | "IN_PROGRESS"
  | "COVERED"
  | "LOW_PRIORITY";

/**
 * Dual-layer classification comparing Thailand MOC export volume against
 * our actual outreach coverage in each country.
 */
export function classifyCountryCoverageGap(params: {
  mocExportThb: number;
  maxMocExportThb: number;
  contactedCount: number;
  trackedCount: number;
  outreachQuota: number;
  hasActiveDeal?: boolean;
}): MapCoverageGapTier {
  const {
    mocExportThb,
    maxMocExportThb,
    contactedCount,
    trackedCount,
    outreachQuota,
    hasActiveDeal = false,
  } = params;

  const isHighExportMarket =
    outreachQuota > 0 ||
    (maxMocExportThb > 0 && mocExportThb >= Math.max(500_000_000, maxMocExportThb * 0.12));

  if (outreachQuota > 0) {
    const ratio = contactedCount / outreachQuota;
    if (ratio >= 0.6 || (hasActiveDeal && ratio >= 0.35)) return "COVERED";
    if (contactedCount > 0 || trackedCount > 0) return "IN_PROGRESS";
    return "UNTAPPED_HOT";
  }

  if (contactedCount >= 8 || (hasActiveDeal && contactedCount >= 3)) return "COVERED";
  if (contactedCount >= 1 || trackedCount >= 1) return "IN_PROGRESS";
  if (isHighExportMarket) return "UNTAPPED_HOT";
  return "LOW_PRIORITY";
}

const GENERIC_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "me.com",
  "msn.com",
  "proton.me",
  "protonmail.com",
  "qq.com",
  "163.com",
  "126.com",
  "naver.com",
]);

/** Extracts lowercase email address from RFC 5322 header like `John Doe <john@acme.com>`. */
export function extractEmailAddress(headerValue: string | null | undefined): string | null {
  if (!headerValue) return null;
  const angleMatch = headerValue.match(/<([^<>\s]+@[^<>\s]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : headerValue).trim().toLowerCase();
  const simpleMatch = candidate.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return simpleMatch ? simpleMatch[0].toLowerCase() : null;
}

/** Extracts corporate domain from an email; returns null for generic webmail providers. */
export function extractCorporateDomainFromEmail(
  email: string | null | undefined
): string | null {
  const clean = extractEmailAddress(email);
  if (!clean) return null;
  const domain = clean.split("@")[1]?.toLowerCase().trim() ?? "";
  if (!domain || GENERIC_EMAIL_DOMAINS.has(domain)) return null;
  return domain;
}

export function getDefaultTargetYear(now: Date = new Date()): number {
  // In Nov/Dec, plan targets default to the upcoming planning year
  return now.getMonth() >= 10 ? now.getFullYear() + 1 : now.getFullYear();
}

export interface TrackingTagDto {
  id: string;
  name: string;
  color: string;
  usageCount: number;
}

export interface TrackingOwnerDto {
  id: string;
  name: string;
  email: string | null;
  image: string | null;
}

export interface TrackingCountryTargetDto {
  countryCode: string;
  year: number;
  outreachQuota: number;
  distributorTarget: number;
  revenueTargetThb: number;
  notes: string | null;
}

export interface TrackingCountrySummaryDto {
  countryCode: string;
  trackedCount: number;
  contactedCount: number;
  repliedCount: number;
  videoCallCount: number;
  negotiatingCount: number;
  wonCount: number;
  unreadReplyCount: number;
  stageCounts: Record<ActiveTrackingStage, number>;
  target: TrackingCountryTargetDto | null;
}

export interface TrackingCardDto {
  id: string;
  countryCode: string;
  companyName: string;
  trackingStage: TrackingStage;
  trackingOrder: number;
  trackingOwnerId: string | null;
  trackingOwner: TrackingOwnerDto | null;
  nextFollowUpAt: string | null;
  homeworkChecklist: HomeworkChecklistState;
  trackingNotes: string | null;
  lastActivityAt: string | null;
  lastActivitySnippet: string | null;
  lastEmailSentAt: string | null;
  lastReplyAt: string | null;
  hasUnreadReply: boolean;
  trackedAt: string | null;
  activityCount: number;
  interactionCount: number;
  lastContactedAt: string | null;
  outboundTouchCount?: number;
  hasBouncedEmail?: boolean;
  catalogViewCount?: number;
  isFollowUpDue?: boolean;
  isRoleInboxOnly?: boolean;
  recentActivities?: TrackingActivityDto[];
  tags: Array<{ id: string; name: string; color: string }>;
  // Enriched intel from ExportEntity
  fitScore: number;
  source: string;
  verificationStatus: string;
  website: string | null;
  phone: string | null;
  whatsappDigits: string | null;
  email: string | null;
  primaryHs6: string | null;
  totalActiveFdaSkus: number;
  totalBlShipments24m: number;
  crmCompanyId: string | null;
  linkedOpportunityId: string | null;
  leadOrigin: LeadOrigin;
  trackingGoal: TrackingGoal;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  address: string | null;
}

export interface TrackingActivityDto {
  id: string;
  entityId: string;
  activityType: TrackingActivityType;
  content: string;
  emailSubject: string | null;
  emailFrom: string | null;
  emailTo: string | null;
  gmailThreadId: string | null;
  gmailMessageId: string | null;
  createdAt: string;
  author: {
    id: string;
    name: string;
    image: string | null;
  } | null;
}

export function trackingActivitiesKey(
  entityId: string | null | undefined
): readonly [string, string] | null {
  return entityId ? (["tracking-activities", entityId] as const) : null;
}

export async function fetchTrackingActivities([, entityId]: readonly [
  string,
  string,
]): Promise<TrackingActivityDto[]> {
  const res = await fetch(
    `/api/plan/tracking/${encodeURIComponent(entityId)}/activities`,
    { cache: "no-store" }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { activities?: TrackingActivityDto[] };
  return data.activities || [];
}

export interface GmailHistoryMessageDto {
  id: string;
  threadId: string | null;
  direction: "SENT" | "RECEIVED";
  from: string;
  to: string;
  cc?: string | null;
  replyTo?: string | null;
  subject: string;
  date: string;
  snippet: string;
  bodyText: string;
  messageIdHeader?: string | null;
  referencesHeader?: string | null;
  isAutomatedNoise?: boolean;
  attachmentNames?: string[];
  attachments?: Array<{
    attachmentId: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
  }>;
  mailboxEmail?: string | null;
}

export interface GmailHistoryResponseDto {
  connected: boolean;
  connectedEmail: string | null;
  connectedMailboxes?: string[];
  matchedAddresses: string[];
  matchedDomain: string | null;
  messages: GmailHistoryMessageDto[];
}

export interface AiReplySuggestionDto {
  situationSummaryTh: string[];
  recommendedStrategyTh: string;
  nextMoveTag: string;
  replySubject: string;
  replySubjectTh: string;
  replyBodyEn: string;
  replyBodyTh: string;
  generatedAt: string;
}

export function gmailHistoryKey(
  entityId: string | null | undefined
): readonly [string, string] | null {
  return entityId ? (["tracking-gmail-history", entityId] as const) : null;
}

export async function fetchGmailHistoryClient([, entityId]: readonly [
  string,
  string,
]): Promise<GmailHistoryResponseDto> {
  const res = await fetch(
    `/api/plan/gmail/history/${encodeURIComponent(entityId)}`,
    { cache: "no-store" }
  );
  if (!res.ok) {
    return {
      connected: false,
      connectedEmail: null,
      matchedAddresses: [],
      matchedDomain: null,
      messages: [],
    };
  }
  return (await res.json()) as GmailHistoryResponseDto;
}

export interface TrackingCrmCountryDto {
  countryCode: string;
  countryName: string;
  dealCount: number;
  accountCount: number;
}

export interface TrackingMocCountryRankDto {
  countryCode: string;
  countryName: string;
  thExportYtdThb: number;
}

export interface GmailConnectionStatusDto {
  configured: boolean;
  connected: boolean;
  emailAddress: string | null;
  lastSyncedAt: string | null;
  redirectUriHint: string;
}

export interface ExportTrackingSnapshot {
  targetYear: number;
  cards: TrackingCardDto[];
  archivedCount: number;
  tags: TrackingTagDto[];
  owners: TrackingOwnerDto[];
  countrySummaries: Record<string, TrackingCountrySummaryDto>;
  crmExportedCountries: TrackingCrmCountryDto[];
  mocRankingsByHs: Record<string, TrackingMocCountryRankDto[]>;
  annualTotals: {
    totalTracked: number;
    totalContacted: number;
    totalOutreachQuota: number;
    totalWonDistributors: number;
    totalDistributorTarget: number;
    totalRevenueTargetThb: number;
    totalUnreadReplies: number;
    targetCountriesCount: number;
  };
  inboxUnrepliedCount?: number;
  gmailStatus: GmailConnectionStatusDto;
}
