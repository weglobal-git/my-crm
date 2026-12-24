"use client";

import { useMemo } from "react";
import useSWR, { type ScopedMutator } from "swr";
import { fetchBoardGmailAlertsGet } from "@/lib/pipeline-drawer-fetchers";
import type { KanbanCardDTO } from "@/lib/pipeline-card-dto";

const EMPTY_SET: ReadonlySet<string> = new Set();

/**
 * Non-blocking board-level Gmail unread-reply detector for active Sales Kanban cards.
 * Fires a single cached GET request (2-min server + client deduping; zero polling)
 * so Sales sees bouncing Gmail badges without delaying initial board render.
 */
export function useBoardGmailAlerts(
  opportunities: KanbanCardDTO[] | undefined,
  enabled: boolean
): ReadonlySet<string> {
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

  const { data } = useSWR<{ success: boolean; companyIds: string[] }>(
    enabled && cacheKey ? ["board-gmail-alerts", cacheKey] : null,
    () => fetchBoardGmailAlertsGet(sortedIds),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 120_000,
    }
  );

  return useMemo(() => {
    if (!data?.companyIds || data.companyIds.length === 0) return EMPTY_SET;
    return new Set(data.companyIds);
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
  void globalMutate(
    (key) => Array.isArray(key) && key[0] === "pipeline-deals",
    (deals: KanbanCardDTO[] | undefined) => {
      if (!Array.isArray(deals)) return deals;
      let changed = false;
      const next = deals.map((d) => {
        const matches =
          d.id === dealId ||
          Boolean(siblingCompanyId && d.company?.id === siblingCompanyId);
        if (!matches || !d.channelAlerts?.activitySync) return d;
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
}
