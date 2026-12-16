"use client";

import React, { useMemo, useState } from "react";
import { AccountGmailInboxView } from "@/components/gmail/AccountGmailInboxView";
import { AccountChatInboxView } from "@/components/inbox/AccountChatInboxView";
import type { SubBarTab } from "@/components/pipeline/EditDealSubBar";
import type { InboxChannelTab } from "@/lib/inbox/account-inbox-core";

export interface AccountUnifiedInboxViewProps {
  companyId: string | null | undefined;
  dealId?: string | null;
  accountName: string;
  fallbackEmails?: string[];
  defaultRecipientEmail?: string | null;
  isActive?: boolean;
  canManageMailboxes?: boolean;
  returnTo?: string;
  initialChannel?: InboxChannelTab;
  dockPortalId?: string;
  toast: (options: {
    title: string;
    description?: string;
    type?: "success" | "error" | "warning" | "info";
  }) => void;
}

/**
 * Beeper-style Unified Account Inbox sharing the exact EditDealSubBar pattern
 * as Activity / System / Progress, with strict on-demand unmounting per channel.
 */
export const AccountUnifiedInboxView = React.memo(function AccountUnifiedInboxView({
  companyId,
  dealId = null,
  accountName,
  fallbackEmails = [],
  defaultRecipientEmail = null,
  isActive = true,
  canManageMailboxes = false,
  returnTo = "/pipeline",
  initialChannel = "gmail",
  dockPortalId,
  toast,
}: AccountUnifiedInboxViewProps) {
  const [activeChannel, setActiveChannel] = useState<InboxChannelTab>(initialChannel);

  const channelTabs: SubBarTab[] = useMemo(
    () => [
      { id: "gmail", label: "Gmail" },
      { id: "whatsapp", label: "WhatsApp" },
      { id: "line", label: "LINE" },
    ],
    []
  );

  const handleChannelChange = (tabId: string) => {
    if (tabId === "gmail" || tabId === "whatsapp" || tabId === "line") {
      setActiveChannel(tabId);
    }
  };

  if (activeChannel === "gmail") {
    return (
      <AccountGmailInboxView
        companyId={companyId}
        dealId={dealId}
        accountName={accountName}
        fallbackEmails={fallbackEmails}
        defaultRecipientEmail={defaultRecipientEmail}
        isActive={isActive}
        canManageMailboxes={canManageMailboxes}
        returnTo={returnTo}
        subBarTabs={channelTabs}
        activeSubBarTab={activeChannel}
        onSubBarTabChange={handleChannelChange}
        dockPortalId={dockPortalId}
        toast={toast}
      />
    );
  }

  return (
    <AccountChatInboxView
      key={activeChannel}
      channel={activeChannel}
      companyId={companyId}
      dealId={dealId}
      accountName={accountName}
      isActive={isActive}
      subBarTabs={channelTabs}
      activeSubBarTab={activeChannel}
      onSubBarTabChange={handleChannelChange}
      dockPortalId={dockPortalId}
      toast={toast}
    />
  );
});
