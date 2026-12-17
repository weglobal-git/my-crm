import { addDays, differenceInCalendarDays, startOfDay } from 'date-fns';
import type { CalendarMonthItemDTO, CalendarMonthSnapshotDTO } from './calendar-dto';

export const CALENDAR_EDGE_HOVER_DELAY_MS = 600;
export const CALENDAR_EDGE_HOVER_COOLDOWN_MS = 900;
export const CALENDAR_NAV_PREV_DROP_ID = 'calendar-nav:previous';
export const CALENDAR_NAV_NEXT_DROP_ID = 'calendar-nav:next';

export function getAdjacentCalendarMonth(year: number, month: number, offset: -1 | 1) {
  const target = new Date(year, month - 1 + offset, 1);
  return { year: target.getFullYear(), month: target.getMonth() + 1 };
}

export function getCalendarEdgeDirection(overId: string, now: number, cooldownUntil: number): -1 | 1 | null {
  if (now < cooldownUntil) return null;
  if (overId === CALENDAR_NAV_PREV_DROP_ID) return -1;
  if (overId === CALENDAR_NAV_NEXT_DROP_ID) return 1;
  return null;
}

export function mergeMovedCalendarItemsIntoSnapshot(
  snapshot: CalendarMonthSnapshotDTO,
  movedItems: Record<string, CalendarMonthItemDTO>,
): CalendarMonthSnapshotDTO {
  const movedEntries = Object.values(movedItems);
  if (movedEntries.length === 0) return snapshot;

  const rangeStartMs = Date.parse(snapshot.rangeStart);
  const rangeEndMs = Date.parse(snapshot.rangeEnd);
  const intersects = (item: Pick<CalendarMonthItemDTO, 'startAt' | 'endAt'>) =>
    Date.parse(item.startAt) <= rangeEndMs && Date.parse(item.endAt) >= rangeStartMs;

  const seenIds = new Set<string>();
  const nextItems: CalendarMonthItemDTO[] = [];

  for (const item of snapshot.items) {
    seenIds.add(item.id);
    const moved = movedItems[item.id];
    if (moved && moved.revision >= item.revision) {
      if (intersects(moved)) {
        nextItems.push(moved);
      }
      continue;
    }
    nextItems.push(item);
  }

  for (const moved of movedEntries) {
    if (!seenIds.has(moved.id) && intersects(moved)) {
      nextItems.push(moved);
    }
  }

  return { ...snapshot, items: nextItems };
}

export function moveCalendarItemToDate(item: CalendarMonthItemDTO, targetDate: Date) {
  const oldStart = new Date(item.startAt);
  const oldEnd = new Date(item.endAt);
  if (Number.isNaN(oldStart.getTime()) || Number.isNaN(oldEnd.getTime())) throw new Error('Invalid calendar item range');

  let startAt: Date;
  let endAt: Date;
  if (item.allDay) {
    const dayCount = Math.max(1, differenceInCalendarDays(startOfDay(oldEnd), startOfDay(oldStart)));
    startAt = startOfDay(targetDate);
    endAt = addDays(startAt, dayCount);
  } else {
    startAt = new Date(targetDate);
    startAt.setHours(oldStart.getHours(), oldStart.getMinutes(), oldStart.getSeconds(), oldStart.getMilliseconds());
    endAt = new Date(startAt.getTime() + Math.max(1, oldEnd.getTime() - oldStart.getTime()));
  }
  return { startAt: startAt.toISOString(), endAt: endAt.toISOString() };
}

export function isRecurringCalendarOccurrence(item: CalendarMonthItemDTO) {
  return item.sourceType === 'EVENT' && item.id !== item.sourceId;
}
