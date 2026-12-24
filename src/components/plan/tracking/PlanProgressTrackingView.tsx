"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { preload } from "swr";
import { useDialog } from "@/providers/DialogProvider";
import type { ExportPlanSnapshot } from "@/lib/plan/plan-snapshot";
import type { ExportMapPin } from "../ExportLocationMap";
import {
  doesCardNeedFollowUp,
  fetchTrackingActivities,
  trackingActivitiesKey,
  type ActiveTrackingStage,
  type ExportTrackingSnapshot,
  type HomeworkChecklistState,
  type TrackingCardDto,
  type TrackingGoal,
  type TrackingStage,
  type TrackingTagDto,
} from "@/lib/plan/core/tracking-types";
import type { PromoteToPipelinePayload } from "./PromoteToPipelineDrawer";
import { TrackingWorldMap } from "./TrackingWorldMap";
import { TrackingKanbanBoard } from "./TrackingKanbanBoard";

const loadTrackingEntityDrawer = () =>
  import("./TrackingEntityDrawer").then((m) => m.TrackingEntityDrawer);
const TrackingEntityDrawer = dynamic(loadTrackingEntityDrawer, { ssr: false });

const RadarManageDrawer = dynamic(
  () => import("./RadarManageDrawer").then((m) => m.RadarManageDrawer),
  { ssr: false }
);

const RadarInboxDrawer = dynamic(
  () => import("./RadarInboxDrawer").then((m) => m.RadarInboxDrawer),
  { ssr: false }
);

const ApiConfigModal = dynamic(
  () => import("../ApiConfigModal").then((m) => m.ApiConfigModal),
  { ssr: false }
);

interface PlanProgressTrackingViewProps {
  mode: "tracking" | "markets";
  isAdmin: boolean;
  unreadRepliesCount: number;
  onSwitchMode: (next: "tracking" | "markets") => void;
  onHoverMarketsTab?: () => void;
  selectedHsCode: string;
  onChangeHsCode: (hsCode: string) => void;
  selectedCountryCode: string | null;
  onSelectCountryCode: (countryCode: string | null) => void;
  initialTracking: ExportTrackingSnapshot;
  planSnapshot: ExportPlanSnapshot;
  marketContent?: React.ReactNode;
  hoveredMarketImporterId?: string | null;
  selectedMarketImporterId?: string | null;
  onSelectMarketPin?: (importerId: string) => void;
  onHoverMarketPin?: (importerId: string | null) => void;
  onTrackingChanged?: (next: ExportTrackingSnapshot) => void;
  onRefreshPlanSnapshot: () => Promise<void>;
  onSwitchToMarkets: (countryCode?: string | null) => void;
  onOpenCountryInsights: (countryCode: string) => void;
  onOpenAddCompany: (countryCode?: string | null) => void;
  onOpenFullImporterProfile: (entityId: string) => void;
}

export function PlanProgressTrackingView({
  mode,
  isAdmin,
  unreadRepliesCount,
  onSwitchMode,
  onHoverMarketsTab,
  selectedHsCode,
  onChangeHsCode,
  selectedCountryCode,
  onSelectCountryCode,
  initialTracking,
  planSnapshot,
  marketContent,
  hoveredMarketImporterId = null,
  selectedMarketImporterId = null,
  onSelectMarketPin,
  onHoverMarketPin,
  onTrackingChanged,
  onRefreshPlanSnapshot,
  onSwitchToMarkets,
  onOpenCountryInsights,
  onOpenAddCompany,
  onOpenFullImporterProfile,
}: PlanProgressTrackingViewProps) {
  const { toast, confirm } = useDialog();
  const [tracking, setTracking] = useState<ExportTrackingSnapshot>(initialTracking);
  const [prevInitialTracking, setPrevInitialTracking] =
    useState<ExportTrackingSnapshot>(initialTracking);
  const [targetYear, setTargetYear] = useState<number>(initialTracking.targetYear);
  const [onlyUnreadReplies, setOnlyUnreadReplies] = useState(false);
  const [onlyFollowUpDue, setOnlyFollowUpDue] = useState(false);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<"activity" | "gmail" | "intel" | null>(null);
  const [hasOpenedDrawer, setHasOpenedDrawer] = useState(false);
  const [isManageDrawerOpen, setIsManageDrawerOpen] = useState(false);
  const [hasOpenedManageDrawer, setHasOpenedManageDrawer] = useState(false);
  const [isInboxDrawerOpen, setIsInboxDrawerOpen] = useState(false);
  const [hasOpenedInboxDrawer, setHasOpenedInboxDrawer] = useState(false);
  const [isApiConfigOpen, setIsApiConfigOpen] = useState(false);
  const [hasOpenedApiConfig, setHasOpenedApiConfig] = useState(false);
  const [isSyncingGmail, setIsSyncingGmail] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const lastAutoSyncAttemptRef = useRef<number>(0);
  const syncFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (syncFeedbackTimerRef.current) {
        clearTimeout(syncFeedbackTimerRef.current);
      }
    };
  }, []);

  const handleOpenCard = useCallback((card: TrackingCardDto) => {
    setDrawerInitialTab("activity");
    setHasOpenedDrawer(true);
    setActiveCardId(card.id);
  }, []);

  const handleCardIntent = useCallback((cardId: string) => {
    void loadTrackingEntityDrawer();
    const key = trackingActivitiesKey(cardId);
    if (key) {
      void preload(key, fetchTrackingActivities);
    }
  }, []);

  if (initialTracking !== prevInitialTracking) {
    setPrevInitialTracking(initialTracking);
    setTracking(initialTracking);
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const gmailState = params.get("gmail");
    const gmailErr = params.get("gmail_error");
    if (gmailState === "connected") {
      toast({
        title: "Gmail Connected",
        description: "You can now send pitch emails and sync customer replies automatically.",
        type: "success",
      });
      params.delete("gmail");
      const cleanQs = params.toString();
      window.history.replaceState(null, "", `/radar${cleanQs ? `?${cleanQs}` : ""}`);
    } else if (gmailErr) {
      toast({
        title: "Gmail Connection Failed",
        description: gmailErr,
        type: "error",
      });
      params.delete("gmail_error");
      const cleanQs = params.toString();
      window.history.replaceState(null, "", `/radar${cleanQs ? `?${cleanQs}` : ""}`);
    }

    const deepEntityId = params.get("entityId");
    const deepTab = params.get("tab");
    if (deepEntityId) {
      const targetTab =
        deepTab === "gmail" || deepTab === "intel" || deepTab === "activity"
          ? deepTab
          : "gmail";
      params.delete("entityId");
      params.delete("tab");
      const cleanQs = params.toString();
      window.history.replaceState(null, "", `/radar${cleanQs ? `?${cleanQs}` : ""}`);
      queueMicrotask(() => {
        setDrawerInitialTab(targetTab);
        setHasOpenedDrawer(true);
        setActiveCardId(deepEntityId);
      });
    }
  }, [toast]);

  const fetchTracking = useCallback(
    async (opts?: { year?: number }) => {
      const yr = opts?.year ?? targetYear;
      const qs = new URLSearchParams();
      qs.set("year", String(yr));
      const res = await fetch(`/api/plan/tracking?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const next = (await res.json()) as ExportTrackingSnapshot;
        setTracking(next);
        onTrackingChanged?.(next);
      }
    },
    [targetYear, onTrackingChanged]
  );

  const handleChangeTargetYear = (yr: number) => {
    setTargetYear(yr);
    void fetchTracking({ year: yr });
  };

  const handleSaveCountryTarget = async (payload: {
    countryCode: string;
    year: number;
    outreachQuota: number;
    distributorTarget: number;
    revenueTargetThb: number;
  }) => {
    const res = await fetch("/api/plan/tracking/targets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Failed to Save Target",
        description: data.error || "Unable to save country target",
        type: "error",
      });
      return;
    }
    toast({
      title: `${payload.countryCode} Goal Saved`,
      description: `Outreach ${payload.outreachQuota} · Dist ${payload.distributorTarget} · ฿${(payload.revenueTargetThb / 1_000_000).toFixed(1)}M`,
      type: "success",
    });
    await fetchTracking();
  };

  const handleMoveCardStage = async (cardId: string, nextStage: ActiveTrackingStage) => {
    const previous = tracking;
    setTracking((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.id === cardId ? { ...c, trackingStage: nextStage } : c
      ),
    }));

    const res = await fetch(`/api/plan/tracking/${encodeURIComponent(cardId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trackingStage: nextStage }),
    });
    if (!res.ok) {
      setTracking(previous);
      toast({
        title: "Move Failed",
        description: "Could not update card stage. Reverted.",
        type: "error",
      });
      return;
    }
    await fetchTracking();
  };

  const handleUpdateCard = async (
    entityId: string,
    patch: {
      trackingStage?: TrackingStage;
      trackingGoal?: TrackingGoal;
      trackingOwnerId?: string | null;
      nextFollowUpAt?: string | null;
      homeworkChecklist?: HomeworkChecklistState;
      trackingNotes?: string | null;
      tagIds?: string[];
      markReplyRead?: boolean;
    }
  ) => {
    const res = await fetch(`/api/plan/tracking/${encodeURIComponent(entityId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast({
        title: "Update Failed",
        description: data.error || "Unable to update tracked company",
        type: "error",
      });
      return;
    }
    await fetchTracking();
  };

  const handleRemoveFromTracking = async (entityId: string) => {
    const ok = await confirm({
      title: "Remove from Progress Tracking?",
      description:
        "This removes the card from the tracking board. The company remains in Market Intelligence.",
      confirmText: "Remove",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;

    const res = await fetch(`/api/plan/tracking/${encodeURIComponent(entityId)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setActiveCardId(null);
      toast({ title: "Removed from Tracking", type: "success" });
      await fetchTracking();
    }
  };

  const handleCreateTag = async (
    name: string,
    color: string
  ): Promise<TrackingTagDto | null> => {
    const res = await fetch("/api/plan/tracking/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, color }),
    });
    const data = (await res.json()) as { tag?: TrackingTagDto; error?: string };
    if (!res.ok || !data.tag) {
      toast({
        title: "Tag Creation Failed",
        description: data.error || "Unable to create tag",
        type: "error",
      });
      return null;
    }
    await fetchTracking();
    return data.tag;
  };

  const handleDeleteTag = async (tagId: string) => {
    const ok = await confirm({
      title: "Delete Tag?",
      description: "This deletes the reusable tag from all tracked cards.",
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;
    const res = await fetch(
      `/api/plan/tracking/tags?id=${encodeURIComponent(tagId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      await fetchTracking();
    }
  };

  const handlePromoteToPipeline = async (
    entityId: string,
    payload: PromoteToPipelinePayload
  ) => {
    const res = await fetch(
      `/api/plan/importers/${encodeURIComponent(entityId)}/push-crm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          createOpportunity: true,
          accountMode: "ACTIVE",
          topic: payload.topic,
          ownerId: payload.ownerId,
          opportunityType: payload.opportunityType,
          accountType: payload.accountType,
          teamMemberIds: payload.teamMemberIds,
        }),
      }
    );
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Promote Failed",
        description: data.error || "Unable to promote company to Pipeline",
        type: "error",
      });
      return;
    }
    toast({
      title: "Promoted to CRM Pipeline",
      description: `Created "${payload.topic}" with full conversation handoff & contacts.`,
      type: "success",
    });
    await fetchTracking();
  };

  const handleSyncGmailReplies = async () => {
    setIsSyncingGmail(true);
    try {
      const res = await fetch("/api/plan/gmail/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Gmail Sync Failed",
          description: data.error || "Check Gmail connection and try again",
          type: "error",
        });
        return;
      }
      await fetchTracking();
      const label =
        data.newRepliesCount > 0
          ? `+${data.newRepliesCount} ${data.newRepliesCount === 1 ? "Reply" : "Replies"}`
          : "Synced";
      setSyncFeedback(label);
      if (syncFeedbackTimerRef.current) {
        clearTimeout(syncFeedbackTimerRef.current);
      }
      syncFeedbackTimerRef.current = setTimeout(() => {
        setSyncFeedback(null);
      }, 3500);
    } finally {
      setIsSyncingGmail(false);
    }
  };

  // Silent 5-min debounced auto-sync on /plan visit & tab return (0 setInterval polling)
  const gmailConnected = tracking.gmailStatus.connected;
  const gmailLastSyncedAt = tracking.gmailStatus.lastSyncedAt;
  useEffect(() => {
    if (!gmailConnected || typeof window === "undefined") return;
    const COOLDOWN_MS = 5 * 60 * 1000;

    const triggerSilentAutoSync = async () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastAutoSyncAttemptRef.current < COOLDOWN_MS) return;
      if (gmailLastSyncedAt) {
        const lastMs = Date.parse(gmailLastSyncedAt);
        if (Number.isFinite(lastMs) && now - lastMs < COOLDOWN_MS) return;
      }
      lastAutoSyncAttemptRef.current = now;
      try {
        const res = await fetch("/api/plan/gmail/sync?mode=auto", {
          method: "POST",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.newRepliesCount > 0) {
          toast({
            title: `${data.newRepliesCount} New Customer ${data.newRepliesCount === 1 ? "Reply" : "Replies"}`,
            description: "Gmail Watchdog updated your Progress Tracking board.",
            type: "success",
          });
          await fetchTracking();
        }
      } catch {
        // Silent background check; ignore transient errors
      }
    };

    void triggerSilentAutoSync();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void triggerSilentAutoSync();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [gmailConnected, gmailLastSyncedAt, fetchTracking, toast]);

  const handleDisconnectGmail = async () => {
    const ok = await confirm({
      title: "Disconnect Gmail?",
      description: "You can reconnect anytime. Existing logged emails remain saved.",
      confirmText: "Disconnect",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;
    await fetch("/api/plan/gmail/status", { method: "DELETE" });
    toast({ title: "Gmail Disconnected", type: "info" });
    await fetchTracking();
  };

  const followUpDueCount = useMemo(
    () =>
      tracking.cards.filter(
        (c) =>
          (!selectedCountryCode || c.countryCode === selectedCountryCode) &&
          doesCardNeedFollowUp(c)
      ).length,
    [tracking.cards, selectedCountryCode]
  );

  const activeCard: TrackingCardDto | null = useMemo(
    () => tracking.cards.find((c) => c.id === activeCardId) ?? null,
    [tracking.cards, activeCardId]
  );

  const activeImporterDetail = useMemo(
    () =>
      activeCardId
        ? planSnapshot.importers.find((i) => i.id === activeCardId) ?? null
        : null,
    [planSnapshot.importers, activeCardId]
  );

  // Build OpenFreeMap company pins synced with current mode & selected country
  const { locationPins, totalPinsPoolCount } = useMemo(() => {
    const cc = selectedCountryCode?.toUpperCase() || null;
    if (mode === "markets") {
      const scoped = cc
        ? planSnapshot.importers.filter((i) => i.countryCode.toUpperCase() === cc)
        : planSnapshot.importers;
      const pins: ExportMapPin[] = [];
      for (const imp of scoped) {
        if (
          typeof imp.latitude === "number" &&
          typeof imp.longitude === "number" &&
          Number.isFinite(imp.latitude) &&
          Number.isFinite(imp.longitude) &&
          !(Math.abs(imp.latitude) < 0.0001 && Math.abs(imp.longitude) < 0.0001)
        ) {
          pins.push({
            id: imp.id,
            name: imp.companyName,
            address: imp.address,
            lat: imp.latitude,
            lng: imp.longitude,
            tier:
              imp.verificationStatus === "VERIFIED_GOV" ||
              imp.verificationStatus === "VERIFIED_BL" ||
              imp.verificationStatus === "HUMAN_VERIFIED"
                ? "thai_verified"
                : "general",
            buyersCount: imp.contactsCount ?? imp.contacts?.length ?? 0,
          });
        }
      }
      return { locationPins: pins, totalPinsPoolCount: scoped.length };
    }

    const activeCards = tracking.cards.filter((c) => {
      if (c.trackingStage === "DROPPED") return false;
      if (cc && c.countryCode.toUpperCase() !== cc) return false;
      return true;
    });
    const pins: ExportMapPin[] = [];
    for (const c of activeCards) {
      if (
        typeof c.latitude === "number" &&
        typeof c.longitude === "number" &&
        Number.isFinite(c.latitude) &&
        Number.isFinite(c.longitude) &&
        !(Math.abs(c.latitude) < 0.0001 && Math.abs(c.longitude) < 0.0001)
      ) {
        pins.push({
          id: c.id,
          name: c.companyName,
          city: c.city,
          address: c.address,
          lat: c.latitude,
          lng: c.longitude,
          tier: c.hasUnreadReply ? "thai_verified" : "general",
        });
      }
    }
    return { locationPins: pins, totalPinsPoolCount: activeCards.length };
  }, [mode, selectedCountryCode, planSnapshot.importers, tracking.cards]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-1.5">
      {/* 1. Pipeline-Style Floating Pill Top Bar + Fixed Shared Map Area */}
      <TrackingWorldMap
        mode={mode}
        unreadRepliesCount={unreadRepliesCount}
        onSwitchMode={onSwitchMode}
        onHoverMarketsTab={onHoverMarketsTab}
        gmailConnected={tracking.gmailStatus.connected}
        onlyUnreadReplies={onlyUnreadReplies}
        onToggleUnreadReplies={() => {
          setOnlyUnreadReplies((v) => !v);
          setOnlyFollowUpDue(false);
        }}
        followUpDueCount={followUpDueCount}
        onlyFollowUpDue={onlyFollowUpDue}
        onToggleFollowUpDue={() => {
          setOnlyFollowUpDue((v) => !v);
          setOnlyUnreadReplies(false);
        }}
        targetYear={targetYear}
        onChangeTargetYear={handleChangeTargetYear}
        selectedHsCode={selectedHsCode}
        onChangeHsCode={onChangeHsCode}
        mocCountries={planSnapshot.countries}
        mocRankingsByHs={tracking.mocRankingsByHs}
        countrySummaries={tracking.countrySummaries}
        crmExportedCountries={tracking.crmExportedCountries}
        selectedCountryCode={selectedCountryCode}
        onSelectCountry={onSelectCountryCode}
        onSaveCountryTarget={handleSaveCountryTarget}
        onOpenPickCompanies={(code) => onSwitchToMarkets(code)}
        onOpenCountryInsights={onOpenCountryInsights}
        inboxUnrepliedCount={tracking.inboxUnrepliedCount ?? 0}
        onOpenInbox={() => {
          setHasOpenedInboxDrawer(true);
          setIsInboxDrawerOpen(true);
        }}
        onOpenManage={() => {
          setHasOpenedManageDrawer(true);
          setIsManageDrawerOpen(true);
        }}
        onOpenAddCompany={() => onOpenAddCompany(selectedCountryCode)}
        locationPins={locationPins}
        totalPinsPoolCount={totalPinsPoolCount}
        hoveredPinId={mode === "markets" ? hoveredMarketImporterId : null}
        selectedPinId={mode === "markets" ? selectedMarketImporterId : activeCardId}
        onSelectPin={(id) => {
          if (mode === "markets") {
            onSelectMarketPin?.(id);
          } else {
            setHasOpenedDrawer(true);
            setActiveCardId(id);
          }
        }}
        onHoverPin={mode === "markets" ? onHoverMarketPin : undefined}
      />

      {/* 3. Independently Scrollable Bottom Workspace (Kanban Board OR Market Company Table) */}
      {mode === "tracking" ? (
        <>
          <TrackingKanbanBoard
            cards={tracking.cards}
            selectedCountryCode={selectedCountryCode}
            onlyUnreadReplies={onlyUnreadReplies}
            onlyFollowUpDue={onlyFollowUpDue}
            onMoveCardStage={handleMoveCardStage}
            onOpenCard={handleOpenCard}
            onCardIntent={handleCardIntent}
            onSwitchToMarkets={() => onSwitchToMarkets(selectedCountryCode)}
          />

          {hasOpenedDrawer && (
            <TrackingEntityDrawer
              card={activeCard}
              initialTab={drawerInitialTab}
              importerDetail={activeImporterDetail}
              availableTags={tracking.tags}
              owners={tracking.owners}
              gmailStatus={tracking.gmailStatus}
              onClose={() => setActiveCardId(null)}
              onUpdateCard={handleUpdateCard}
              onRemoveFromTracking={handleRemoveFromTracking}
              onCreateTag={handleCreateTag}
              onDeleteTag={handleDeleteTag}
              onPromoteToPipeline={handlePromoteToPipeline}
              onOpenFullImporterProfile={onOpenFullImporterProfile}
              onActivityCreated={() => fetchTracking()}
            />
          )}
        </>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {marketContent}
        </div>
      )}

      {hasOpenedInboxDrawer && (
        <RadarInboxDrawer
          isOpen={isInboxDrawerOpen}
          onClose={() => setIsInboxDrawerOpen(false)}
          onInboxChanged={async () => {
            await Promise.all([onRefreshPlanSnapshot(), fetchTracking()]);
          }}
        />
      )}

      {/* Unified Manage & Integrations Floating Drawer (Gmail, B/L CSV, MOC, API Keys) */}
      {hasOpenedManageDrawer && (
        <RadarManageDrawer
          isOpen={isManageDrawerOpen}
          onClose={() => setIsManageDrawerOpen(false)}
          isAdmin={isAdmin}
          gmailStatus={tracking.gmailStatus}
          isSyncingGmail={isSyncingGmail}
          syncFeedback={syncFeedback}
          onSyncGmailReplies={handleSyncGmailReplies}
          onDisconnectGmail={handleDisconnectGmail}
          selectedCountryCode={selectedCountryCode}
          selectedHsCode={selectedHsCode}
          countries={planSnapshot.countries}
          period={planSnapshot.period}
          apiStatus={planSnapshot.apiStatus}
          onOpenApiKeys={() => {
            if (isAdmin) {
              setHasOpenedApiConfig(true);
              setIsApiConfigOpen(true);
            }
          }}
          onDataUpdated={async () => {
            await Promise.all([onRefreshPlanSnapshot(), fetchTracking()]);
          }}
        />
      )}

      {/* Admin API Keys & Usage Slide-Over (Lazy-mounted on first click) */}
      {hasOpenedApiConfig && isAdmin && (
        <ApiConfigModal
          isOpen={isApiConfigOpen}
          onClose={() => setIsApiConfigOpen(false)}
          initialApiStatus={planSnapshot.apiStatus}
          onConfigUpdated={onRefreshPlanSnapshot}
        />
      )}
    </div>
  );
}
