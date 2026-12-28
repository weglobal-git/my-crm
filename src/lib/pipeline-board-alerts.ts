"use client";

import { useMemo } from "react";
import useSWR, { type ScopedMutator } from "swr";
import { fetchBoardGmailAlertsGet } from "@/lib/pipeline-drawer-fetchers";
import type { KanbanCardDTO } from "@/lib/pipeline-card-dto";

const EMPTY_SET: ReadonlySet<string> = new Set();

export interface BoardGmailAlertState {
  alertCompanyIds: ReadonlySet<string>;
  syncDealIds: ReadonlySet<string>;
}

const EMPTY_BOARD_GMAIL_STATE: BoardGmailAlertState = {
  alertCompanyIds: EMPTY_SET,
  syncDealIds: EMPTY_SET,
};

/**
 * Non-blocking board-level Gmail unread-reply & AI Activity Sync detector for active Sales Kanban cards.
 * Fires a single cached GET request (2-min server + client deduping; zero polling)
 * so Sales sees bouncing Gmail badges AND Gmail purple sync stars without delaying initial board render.
 */
export function useBoardGmailAlerts(
  opportunities: KanbanCardDTO[] | undefined,
  enabled: boolean
): BoardGmailAlertState {
  const { sortedIds, cacheKey } = useMemo(() => {
    if (!enabled || !opportunities || opportunities.length === 0) {
      return { sortedIds: [] as string[], cacheKey: "" };
    }
    const ids = Array.from(
      new Set(
        opportunities
          .map((d) => d.company?.id)
          .filter((id): id is string => Boolean(id))
      )
    )
      .sort()
      .slice(0, 200);
    return { sortedIds: ids, cacheKey: ids.join(",") };
  }, [enabled, opportunities]);

  const { data } = useSWR<{
    success: boolean;
    companyIds: string[];
    gmailSyncDealIds?: string[];
  }>(
    enabled && cacheKey ? ["board-gmail-alerts", cacheKey] : null,
    () => fetchBoardGmailAlertsGet(sortedIds),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 120_000,
    }
  );

  return useMemo(() => {
    const hasAlerts = Boolean(data?.companyIds && data.companyIds.length > 0);
    const hasSync = Boolean(data?.gmailSyncDealIds && data.gmailSyncDealIds.length > 0);
    if (!hasAlerts && !hasSync) return EMPTY_BOARD_GMAIL_STATE;
    return {
      alertCompanyIds: hasAlerts ? new Set(data!.companyIds) : EMPTY_SET,
      syncDealIds: hasSync ? new Set(data!.gmailSyncDealIds!) : EMPTY_SET,
    };
  }, [data]);
}

/**
 * Optimistically clears a card's bouncing channel alert badge in SWR caches
 * immediately (<10ms) after staff replies via Gmail or WhatsApp.
 */
export function clearPipelineCardChannelAlert(
  globalMutate: ScopedMutator,
  channel: "gmail" | "whatsapp" | "line",
  companyId?: string | null,
  dealId?: string | null
) {
  if (!companyId && !dealId) return;

  void globalMutate(
    (key) => Array.isArray(key) && key[0] === "pipeline-deals",
    (deals: KanbanCardDTO[] | undefined) => {
      if (!Array.isArray(deals)) return deals;
      let changed = false;
      const next = deals.map((d) => {
        const matches =
          (dealId && d.id === dealId) ||
          (companyId && d.company?.id === companyId);
        if (!matches || !d.channelAlerts?.[channel]) return d;
        changed = true;
        return {
          ...d,
          channelAlerts: {
            ...d.channelAlerts,
            [channel]: false,
          },
        };
      });
      return changed ? next : deals;
    },
    { revalidate: false }
  );

  if (channel === "gmail" && companyId) {
    void globalMutate(
      (key) => Array.isArray(key) && key[0] === "board-gmail-alerts",
      (curr: { success: boolean; companyIds: string[] } | undefined) => {
        if (!curr?.companyIds?.includes(companyId)) return curr;
        return {
          ...curr,
          companyIds: curr.companyIds.filter((id) => id !== companyId),
        };
      },
      { revalidate: false }
    );
  }
}

/**
 * Optimistically clears a card's purple AI Activity Sync star icon immediately after
 * posting an Activity update or dismissing the sync suggestion. When `siblingCompanyId`
 * is provided, clears sibling open deals of the same company as well (anti multi-deal spam).
 */
export function clearPipelineCardActivitySync(
  globalMutate: ScopedMutator,
  dealId: string,
  siblingCompanyId?: string | null
) {
  if (!dealId) return;
  const clearedDealIds = new Set<string>([dealId]);
  void globalMutate(
    (key) => Array.isArray(key) && key[0] === "pipeline-deals",
    (deals: KanbanCardDTO[] | undefined) => {
      if (!Array.isArray(deals)) return deals;
      let changed = false;
      const next = deals.map((d) => {
        const matches =
          d.id === dealId ||
          Boolean(siblingCompanyId && d.company?.id === siblingCompanyId);
        if (!matches) return d;
        clearedDealIds.add(d.id);
        if (!d.channelAlerts?.activitySync) return d;
        changed = true;
        return {
          ...d,
          channelAlerts: {
            ...d.channelAlerts,
            activitySync: false,
            activitySyncChannels: undefined,
          },
        };
      });
      return changed ? next : deals;
    },
    { revalidate: false }
  );

  void globalMutate(
    (key) => Array.isArray(key) && key[0] === "board-gmail-alerts",
    (
      curr:
        | { success: boolean; companyIds: string[]; gmailSyncDealIds?: string[] }
        | undefined
    ) => {
      if (!curr?.gmailSyncDealIds?.some((id) => clearedDealIds.has(id))) return curr;
      return {
        ...curr,
        gmailSyncDealIds: curr.gmailSyncDealIds.filter((id) => !clearedDealIds.has(id)),
      };
    },
    { revalidate: false }
  );
}
