import {
  addWorkingMs,
  createBangkokDate,
  toBangkokDateParts,
  WORK_DAY_END_HOUR,
  WORK_DAY_END_MINUTE,
  WORK_DAY_START_HOUR,
  WORK_DAY_START_MINUTE,
} from '@/lib/business-days';

export const SALE_READY_SLA_MINUTES = 15;
export const SALE_READY_SLA_MS = SALE_READY_SLA_MINUTES * 60 * 1000;
export const SALE_READY_FREE_STORAGE_DAYS = 15;

/**
 * Natural Auto-Ack randomization bounds inside the 15-minute working-time SLA:
 * - 0:00 – 8:30 min: Full human grace window for Sale to acknowledge manually
 * - 8:30 – 12:45 min (510s – 765s): Bell-curved natural random window for auto safety-net
 * - 12:45 – 15:00 min: 2m 15s hard safety buffer covering cron jitter, network retries, and cold starts
 */
export const SALE_READY_AUTO_ACK_MIN_SECONDS = 510; // 8m 30s
export const SALE_READY_AUTO_ACK_MAX_SECONDS = 765; // 12m 45s

export type SaleReadyAckAlertStatus = 'PENDING' | 'MANUAL_ACK' | 'AUTO_ACK' | 'SUPERSEDED';

export interface SaleReadyAckAlertDTO {
  id: string;
  opportunityId: string;
  flowId: string | null;
  stepId: string | null;
  ownerId: string;
  triggerAction: string;
  confirmedReadyDate: string; // ISO
  freeStorageUntilDate: string; // ISO
  dealTopic: string;
  codeName: string | null;
  companyName: string | null;
  actorName: string | null;
  slaStartedAt: string; // ISO
  slaDeadlineAt: string; // ISO
  scheduledAutoAckAt: string; // ISO
  status: SaleReadyAckAlertStatus;
  acknowledgedAt: string | null;
  copiedMessageAt: string | null;
  activityLoggedAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WORK_START_OFFSET_MS = (WORK_DAY_START_HOUR * 60 + WORK_DAY_START_MINUTE) * 60 * 1000;
const WORK_END_OFFSET_MS = (WORK_DAY_END_HOUR * 60 + WORK_DAY_END_MINUTE) * 60 * 1000;

/**
 * Snaps a timestamp to the start of the active Asia/Bangkok working window (08:00–17:00),
 * skipping Sundays, company holidays (`Dayoff`), and the Sale owner's personal leave days (`Take Leave`).
 * If `date` is already within working hours on a working day, returns `date` unchanged.
 */
export function snapToWorkingWindowStart(
  date: Date,
  holidays: Set<string> = new Set(),
  personalLeaves?: Set<string>
): Date {
  let curMs = date.getTime();
  const startParts = toBangkokDateParts(date);
  let curMidnightMs = createBangkokDate(
    startParts.year,
    startParts.month,
    startParts.date,
    0,
    0,
    0
  ).getTime();
  let dayOfWeek = startParts.day;

  for (let guard = 0; guard < 366; guard++) {
    const curParts = toBangkokDateParts(new Date(curMidnightMs));
    const dateKey = `${curParts.year}-${String(curParts.month + 1).padStart(2, '0')}-${String(
      curParts.date
    ).padStart(2, '0')}`;
    const isOff =
      dayOfWeek === 0 ||
      holidays.has(dateKey) ||
      Boolean(personalLeaves && personalLeaves.has(dateKey));

    const workStartMs = curMidnightMs + WORK_START_OFFSET_MS;
    const workEndMs = curMidnightMs + WORK_END_OFFSET_MS;

    if (!isOff && curMs < workEndMs) {
      return new Date(curMs < workStartMs ? workStartMs : curMs);
    }

    curMidnightMs += DAY_MS;
    curMs = curMidnightMs + WORK_START_OFFSET_MS;
    dayOfWeek = (dayOfWeek + 1) % 7;
  }

  return new Date(date);
}

/**
 * Computes a natural, bell-curved (triangular distribution) auto-ack delay in seconds
 * between 8m 30s (510s) and 12m 45s (765s), avoiding exact `:00` round minutes.
 */
export function pickNaturalAutoAckOffsetSeconds(
  u1: number = Math.random(),
  u2: number = Math.random()
): number {
  const clamp = (v: number) => Math.max(0, Math.min(0.999999, Number.isFinite(v) ? v : 0.5));
  const triangular = (clamp(u1) + clamp(u2)) / 2;
  const span = SALE_READY_AUTO_ACK_MAX_SECONDS - SALE_READY_AUTO_ACK_MIN_SECONDS;
  let seconds = Math.round(SALE_READY_AUTO_ACK_MIN_SECONDS + triangular * span);

  // Avoid exact round-minute `:00` timestamps for natural timing
  if (seconds % 60 === 0) {
    seconds = seconds + 7 <= SALE_READY_AUTO_ACK_MAX_SECONDS ? seconds + 7 : seconds - 7;
  }

  return Math.max(
    SALE_READY_AUTO_ACK_MIN_SECONDS,
    Math.min(SALE_READY_AUTO_ACK_MAX_SECONDS, seconds)
  );
}

/**
 * Computes working-hours-only 15-minute SLA window and natural auto-ack target timestamp.
 * Guarantees `slaStartedAt < scheduledAutoAckAt < slaDeadlineAt` strictly within working hours.
 */
export function computeSaleReadySlaSchedule(
  confirmedAt: Date,
  holidays: Set<string> = new Set(),
  personalLeaves?: Set<string>,
  randomPair?: [number, number]
): {
  slaStartedAt: Date;
  slaDeadlineAt: Date;
  scheduledAutoAckAt: Date;
  autoAckOffsetSeconds: number;
} {
  const slaStartedAt = snapToWorkingWindowStart(confirmedAt, holidays, personalLeaves);
  const autoAckOffsetSeconds = randomPair
    ? pickNaturalAutoAckOffsetSeconds(randomPair[0], randomPair[1])
    : pickNaturalAutoAckOffsetSeconds();

  const slaDeadlineAt = addWorkingMs(
    slaStartedAt,
    SALE_READY_SLA_MS,
    holidays,
    personalLeaves
  );
  const scheduledAutoAckAt = addWorkingMs(
    slaStartedAt,
    autoAckOffsetSeconds * 1000,
    holidays,
    personalLeaves
  );

  return {
    slaStartedAt,
    slaDeadlineAt,
    scheduledAutoAckAt,
    autoAckOffsetSeconds,
  };
}

/**
 * Adds 15 calendar days to the confirmed warehouse ready date to determine the free storage limit.
 */
export function computeFreeStorageUntilDate(confirmedReadyDate: Date): Date {
  const parts = toBangkokDateParts(confirmedReadyDate);
  const base = createBangkokDate(parts.year, parts.month, parts.date, 0, 0, 0);
  return new Date(base.getTime() + SALE_READY_FREE_STORAGE_DAYS * DAY_MS);
}

export function formatFriendlyEnglishDate(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return String(dateInput);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Bangkok',
  }).format(d);
}

export function formatBangkokTimeHM(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Bangkok',
  }).format(d);
}

/**
 * Builds a warm, natural 1-to-1 chat English message for Sale to copy & paste directly
 * to the customer (no internal card title / Reserve ID; gentle warehouse-space cooperation wording).
 */
export function buildCustomerLoadingChatMessage(params: {
  companyName?: string | null;
  confirmedReadyDate: Date | string;
  freeStorageUntilDate?: Date | string | null;
}): string {
  const readyDate =
    typeof params.confirmedReadyDate === 'string'
      ? new Date(params.confirmedReadyDate)
      : params.confirmedReadyDate;
  const freeUntilDate = params.freeStorageUntilDate
    ? typeof params.freeStorageUntilDate === 'string'
      ? new Date(params.freeStorageUntilDate)
      : params.freeStorageUntilDate
    : computeFreeStorageUntilDate(readyDate);

  const readyStr = formatFriendlyEnglishDate(readyDate);
  const freeUntilStr = formatFriendlyEnglishDate(freeUntilDate);
  const greetingName = params.companyName?.trim();
  const greeting = greetingName ? `Hi ${greetingName} 😊` : 'Hi there 😊';

  return [
    greeting,
    '',
    `Just a quick update — your order is confirmed to be ready at our warehouse on ${readyStr}.`,
    '',
    'Could you please reply to confirm your preferred loading date so we can arrange the schedule for you?',
    '',
    `Also, as our warehouse is currently quite tight on space with many pending shipments, we'd really appreciate your kind cooperation in arranging loading within 15 days from the ready date (by ${freeUntilStr}), as storage fees may apply for delays beyond 15 days.`,
    '',
    'Thank you so much for your understanding! 🙏',
  ].join('\n');
}

/**
 * Builds the Thai Activity Feed record when Sale clicks "บันทึกลง Activity" from the alert popup.
 */
export function buildSaleReadyActivityNote(params: {
  confirmedReadyDate: Date | string;
  freeStorageUntilDate?: Date | string | null;
  companyName?: string | null;
  codeName?: string | null;
}): string {
  const readyDate =
    typeof params.confirmedReadyDate === 'string'
      ? new Date(params.confirmedReadyDate)
      : params.confirmedReadyDate;
  const freeUntilDate = params.freeStorageUntilDate
    ? typeof params.freeStorageUntilDate === 'string'
      ? new Date(params.freeStorageUntilDate)
      : params.freeStorageUntilDate
    : computeFreeStorageUntilDate(readyDate);

  const readyStr = formatFriendlyEnglishDate(readyDate);
  const freeUntilStr = formatFriendlyEnglishDate(freeUntilDate);
  const customerPart = params.companyName?.trim()
    ? `ลูกค้า (${params.companyName.trim()})`
    : 'ลูกค้า';
  const codePart = params.codeName?.trim() ? ` [Code: ${params.codeName.trim()}]` : '';

  return `รับทราบวันสินค้าพร้อมเข้าคลังจากโรงงานแล้ว (${readyStr})${codePart} และแจ้ง${customerPart}เพื่อยืนยันวันโหลดสินค้า (กำหนดฟรีค่าเก็บรักษา 15 วัน ถึงวันที่ ${freeUntilStr})`;
}
