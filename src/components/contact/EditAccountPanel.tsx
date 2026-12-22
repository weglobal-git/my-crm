"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ContactStatus } from "@prisma/client";
import { Building2, Folder, Mail } from "lucide-react";
import useSWR, { preload, mutate as globalMutate } from "swr";
import { useSession } from "next-auth/react";
import { SlideOverPanel, type SlideOverTab } from "@/components/ui/SlideOverPanel";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import {
  getAccountSharedMedia,
  toggleCompanyStatusSafe,
  type AccountOverviewResult,
  type CompanyMasterItem,
} from "@/lib/actions/contact";
import {
  getAccountOverviewKey,
  getCompanySystemLogsKey,
} from "@/lib/contact/account-cache-keys";
import {
  getReadableActionError,
  unwrapActionResult,
} from "@/lib/contact/action-result";
import { fetchAccountOverviewGet } from "@/lib/pipeline-drawer-fetchers";
import { useDialog } from "@/providers/DialogProvider";
import { usePermissions } from "@/providers/PermissionProvider";
import {
  AccountUnifiedTab,
  type AccountProfileSectionAnchor,
  type AccountSubTab,
} from "./AccountUnifiedTab";
import {
  AccountDocumentCompanionOverlay,
  useAccountDocumentCompanion,
} from "./AccountDocumentCompanionOverlay";

const loadAccountUnifiedInboxView = () =>
  import("@/components/inbox/AccountUnifiedInboxView").then(
    (m) => m.AccountUnifiedInboxView
  );
const AccountUnifiedInboxView = dynamic(loadAccountUnifiedInboxView, {
  ssr: false,
});

const loadSharedMediaTab = () =>
  import("@/components/pipeline/SharedMediaTab").then((m) => m.SharedMediaTab);
const SharedMediaTab = dynamic(loadSharedMediaTab, { ssr: false });

export interface EditAccountPanelProps {
  companyId: string | null;
  initialOverview?: AccountOverviewResult | null;
  isOpen: boolean;
  onClose: () => void;
  onAccountUpdated: (
    updatedCompany?: Partial<CompanyMasterItem> & { revision?: string },
    mutationId?: string
  ) => void;
  status?: ContactStatus;
  onToggleStatus?: () => void;
  initialTab?: string;
  selectedContactId?: string | null;
  onBusinessSummaryUpdated?: (summary: string) => void;
}

type ContactDrawerTab = "account" | "email" | "sharedMedia";

function resolveInitialNavigation(rawTab?: string): {
  tab: ContactDrawerTab;
  accountSubTab: AccountSubTab;
  scrollToSection: AccountProfileSectionAnchor | null;
} {
  switch (rawTab) {
    case "email":
    case "inbox":
      return { tab: "email", accountSubTab: "profile", scrollToSection: null };
    case "sharedMedia":
      return { tab: "sharedMedia", accountSubTab: "profile", scrollToSection: null };
    case "contact":
    case "people":
      return { tab: "account", accountSubTab: "profile", scrollToSection: "people" };
    case "channels":
      return { tab: "account", accountSubTab: "profile", scrollToSection: "channels" };
    case "projects":
    case "deals":
    case "documents":
      return { tab: "account", accountSubTab: "documents", scrollToSection: null };
    case "sale_target":
    case "target":
      return { tab: "account", accountSubTab: "target", scrollToSection: null };
    default:
      return { tab: "account", accountSubTab: "profile", scrollToSection: null };
  }
}

export function EditAccountPanel({
  companyId,
  initialOverview = null,
  isOpen,
  onClose,
  onAccountUpdated,
  status,
  onToggleStatus,
  initialTab = "account",
  selectedContactId = null,
}: EditAccountPanelProps) {
  const { toast } = useDialog();
  const { data: session } = useSession();
  const { visibleRightMenus, isAdmin } = usePermissions();

  const allowedRightMenus = useMemo(
    () => visibleRightMenus("contact"),
    [visibleRightMenus]
  );

  // Clean 3-tab Account Drawer (100% shared with Pipeline): Account | Inbox | Shared Media
  const tabs: SlideOverTab[] = useMemo(() => {
    const allTabs: SlideOverTab[] = [
      { key: "account", label: "Account", icon: Building2 },
      { key: "email", label: "Inbox", icon: Mail },
      { key: "sharedMedia", label: "Shared Media", icon: Folder },
    ];
    if (isAdmin) return allTabs;
    return allTabs.filter((tab) =>
      allowedRightMenus.some((m) => m.key === `contact.${tab.key}`)
    );
  }, [isAdmin, allowedRightMenus]);

  const initialNav = useMemo(
    () => resolveInitialNavigation(initialTab),
    [initialTab]
  );

  const [activeTab, setActiveTab] = useState<string>(initialNav.tab);
  const [prevSyncKey, setPrevSyncKey] = useState(
    `${isOpen}:${companyId || ""}:${initialTab}`
  );
  const nextSyncKey = `${isOpen}:${companyId || ""}:${initialTab}`;
  if (nextSyncKey !== prevSyncKey) {
    setPrevSyncKey(nextSyncKey);
    if (isOpen) {
      setActiveTab(initialNav.tab);
    }
  }

  const safeActiveTab: ContactDrawerTab = useMemo(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.key === activeTab)) {
      return (tabs[0]?.key as ContactDrawerTab) || "account";
    }
    return (activeTab as ContactDrawerTab) || "account";
  }, [tabs, activeTab]);

  // Share the exact same SWR key with AccountUnifiedTab so header title/subtitle stay 0ms synced
  const overviewKey = isOpen && companyId ? getAccountOverviewKey(companyId) : null;
  const fallbackMatch =
    initialOverview && companyId && initialOverview.company.id === companyId
      ? initialOverview
      : undefined;

  const { data: overview, mutate: mutateOverview } = useSWR<AccountOverviewResult>(
    overviewKey,
    () => fetchAccountOverviewGet(companyId!),
    {
      fallbackData: fallbackMatch,
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  const currentStatus: ContactStatus =
    status || overview?.company?.status || "QUALIFIED";

  const handleToggleQualification = async () => {
    if (!companyId) return;
    const nextStatus: ContactStatus =
      currentStatus === "QUALIFIED" ? "UNQUALIFIED" : "QUALIFIED";

    if (onToggleStatus) {
      onToggleStatus();
      return;
    }

    const mutationId = `status_acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const res = unwrapActionResult(
        await toggleCompanyStatusSafe(companyId, nextStatus, mutationId)
      );
      void mutateOverview(
        (prev) =>
          prev
            ? { ...prev, company: { ...prev.company, status: nextStatus } }
            : prev,
        false
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      onAccountUpdated?.({ status: nextStatus, revision: res.revision }, mutationId);
    } catch (err) {
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to update account status"),
        type: "error",
      });
    }
  };

  const handleTabHover = useCallback(
    (tabKey: string) => {
      if (!companyId) return;
      if (tabKey === "email") {
        void loadAccountUnifiedInboxView().catch(() => {});
      } else if (tabKey === "sharedMedia") {
        void loadSharedMediaTab().catch(() => {});
        void preload(["account-shared-media", companyId], () =>
          getAccountSharedMedia(companyId)
        ).catch(() => {});
      }
    },
    [companyId]
  );

  const companyName =
    overview?.company.displayName ||
    overview?.company.name ||
    initialOverview?.company.displayName ||
    initialOverview?.company.name ||
    "Account";
  const accountType = overview?.company.type || initialOverview?.company.type || "CUSTOMER";
  const country = overview?.company.country || initialOverview?.company.country || "";
  const contactsCount = overview?.contacts?.length ?? initialOverview?.contacts?.length ?? 0;

  const fallbackEmails = useMemo(() => {
    const out: string[] = [];
    if (overview?.company.email) out.push(overview.company.email);
    for (const e of overview?.company.emails || []) out.push(e);
    for (const c of overview?.contacts || []) {
      if (c.isMasked) continue;
      if (c.email) out.push(c.email);
      for (const e of c.emails || []) out.push(e);
    }
    return out;
  }, [overview]);

  const role = session?.user?.role;
  const canManageMailboxes = role === "ADMIN" || role === "MANAGEMENT";
  const docCompanion = useAccountDocumentCompanion({
    resetKey: `${isOpen}:${companyId || ""}`,
  });

  return (
    <>
    <SlideOverPanel
      isOpen={isOpen && Boolean(companyId)}
      onClose={onClose}
      leftCompanionOpen={Boolean(docCompanion.activeDocumentId)}
      leftCompanionHostId="account-panel-companion-host"
      leftCompanionWidth="document"
      title={companyName}
      subtitle={
        country
          ? `${accountType} • ${country} • ${contactsCount} Contacts`
          : `${accountType} • ${contactsCount} Contacts`
      }
      headerRight={
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#1F2023]">
          <span
            className={`text-[11px] font-semibold transition-colors ${
              currentStatus === "QUALIFIED"
                ? "text-[#C7F33C]"
                : "text-[#9AA0A6]"
            }`}
          >
            {currentStatus === "QUALIFIED" ? "Qualified" : "Unqualified"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={currentStatus === "QUALIFIED"}
            onClick={() => void handleToggleQualification()}
            className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center p-0.5 cursor-pointer focus:outline-none ${
              currentStatus === "QUALIFIED" ? "bg-[#C7F33C]" : "bg-[#3A3B3C]"
            }`}
            title={
              currentStatus === "QUALIFIED"
                ? "Mark as Unqualified"
                : "Mark as Qualified"
            }
          >
            <div
              className={`w-3.5 h-3.5 rounded-full transition-transform ${
                currentStatus === "QUALIFIED"
                  ? "translate-x-3.5 bg-black"
                  : "translate-x-0 bg-[#9AA0A6]"
              }`}
            />
          </button>
        </div>
      }
      tabs={tabs}
      activeTab={safeActiveTab}
      onTabChange={setActiveTab}
      onTabHover={handleTabHover}
      size="default"
      noBodyPadding={true}
      bottomDockId="account-panel-chat-dock"
    >
      {safeActiveTab === "account" && (
        <ErrorBoundary>
          <AccountUnifiedTab
            companyId={companyId}
            initialOverview={initialOverview}
            initialSubTab={initialNav.accountSubTab}
            scrollToSection={initialNav.scrollToSection}
            selectedContactId={selectedContactId}
            canManageMailboxes={canManageMailboxes}
            returnTo="/contact"
            activeDocumentId={docCompanion.activeDocumentId}
            onSelectDocument={docCompanion.selectDocument}
            onOpenDocumentBuilder={docCompanion.openDocumentBuilder}
            onAccountUpdated={onAccountUpdated}
          />
        </ErrorBoundary>
      )}

      {safeActiveTab === "email" && companyId && (
        <ErrorBoundary>
          <AccountUnifiedInboxView
            companyId={companyId}
            accountName={companyName}
            fallbackEmails={fallbackEmails}
            defaultRecipientEmail={fallbackEmails[0] || null}
            isActive={isOpen && safeActiveTab === "email"}
            canManageMailboxes={canManageMailboxes}
            returnTo="/contact"
            dockPortalId="account-panel-chat-dock"
            toast={toast}
          />
        </ErrorBoundary>
      )}

      {safeActiveTab === "sharedMedia" && companyId && (
        <div className="flex-1 overflow-y-auto custom-scrollbar p-4">
          <ErrorBoundary>
            <SharedMediaTab companyId={companyId} groupByDeal={true} />
          </ErrorBoundary>
        </div>
      )}
    </SlideOverPanel>

    <AccountDocumentCompanionOverlay
      portalHostId="account-panel-companion-host"
      companyId={companyId}
      documentId={docCompanion.activeDocumentId}
      onCloseDocument={() => docCompanion.setActiveDocumentId(null)}
      onSelectDocument={docCompanion.selectDocument}
      builderAction={docCompanion.builderAction}
      onConsumeBuilderAction={docCompanion.clearBuilderAction}
      toast={toast}
    />
    </>
  );
}
