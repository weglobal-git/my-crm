"use client";

import { useState } from "react";
import { Building2, Menu, X, Pencil, GitBranch, Loader2, Users } from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { DealTypeIcon } from "./DealTypeBadge";
import { OpportunityType } from "@prisma/client";

export interface EditDealMainBarProps {
  dealType: OpportunityType;
  topic: string;
  onTopicSave: (newTopic: string) => Promise<void>;
  canEditTopic: boolean;
  companyName?: string | null;
  companyDisplayName?: string | null;
  hasActions?: boolean;
  canToggleAi?: boolean;
  aiEnabled?: boolean;
  isTogglingAi?: boolean;
  onToggleAi?: () => void;
  showProductionFlowButton?: boolean;
  isProductionFlowActive?: boolean;
  onProductionFlowClick?: () => void;
  memberCount?: number;
  onOpenMembers?: () => void;
  onPreloadMembers?: () => void;
  onOpenActions: () => void;
  onClose: () => void;
}

export function EditDealMainBar({
  dealType,
  topic,
  onTopicSave,
  canEditTopic,
  companyName,
  companyDisplayName,
  hasActions = true,
  canToggleAi = false,
  aiEnabled = false,
  isTogglingAi = false,
  onToggleAi,
  showProductionFlowButton = false,
  isProductionFlowActive = false,
  onProductionFlowClick,
  memberCount,
  onOpenMembers,
  onPreloadMembers,
  onOpenActions,
  onClose,
}: EditDealMainBarProps) {
  const [isEditingTopic, setIsEditingTopic] = useState(false);
  const [topicValue, setTopicValue] = useState(topic);
  const [isSavingTopic, setIsSavingTopic] = useState(false);

  // Sync external topic changes during render (avoid cascading renders)
  const [prevTopic, setPrevTopic] = useState(topic);
  if (topic !== prevTopic) {
    setPrevTopic(topic);
    setTopicValue(topic);
  }

  const handleCommitTopic = async () => {
    const trimmed = topicValue.trim();
    if (!trimmed || trimmed === topic) {
      setTopicValue(topic);
      setIsEditingTopic(false);
      return;
    }
    setIsSavingTopic(true);
    try {
      await onTopicSave(trimmed);
    } catch {
      setTopicValue(topic);
    } finally {
      setIsSavingTopic(false);
      setIsEditingTopic(false);
    }
  };

  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-[#1C1C1D] shrink-0 min-h-[56px] relative bg-[#252728]">
      {/* Left: Project Title & Account */}
      <div className="flex flex-col flex-1 pr-3 min-w-0">
        <div className="flex items-center gap-2">
          <div title={dealType === "SALES_DEAL" ? "Sales Deal" : "Internal Task"} className="shrink-0">
            <DealTypeIcon type={dealType} size="sm" />
          </div>

          {isEditingTopic ? (
            <div className="relative flex-1 min-w-0">
              <input
                autoFocus
                type="text"
                value={topicValue}
                onChange={(e) => setTopicValue(e.target.value)}
                onBlur={handleCommitTopic}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    setTopicValue(topic);
                    setIsEditingTopic(false);
                  }
                }}
                disabled={isSavingTopic}
                className="w-full bg-[#1C1C1D] border border-[#4E4F50] rounded-md px-2 py-0.5 text-xs font-semibold text-slate-100 focus:outline-none focus:border-[#C7F33C]"
              />
            </div>
          ) : (
            <div
              className={`flex items-center gap-1.5 flex-1 min-w-0 group ${
                canEditTopic ? "cursor-pointer" : ""
              }`}
              onClick={() => canEditTopic && setIsEditingTopic(true)}
              title={canEditTopic ? "Click to edit title" : undefined}
            >
              <h2
                className={`text-xs font-semibold text-slate-100 line-clamp-1 flex-1 min-w-0 ${
                  canEditTopic ? "group-hover:text-[#C7F33C] transition-colors" : ""
                }`}
              >
                {topic}
              </h2>
              {canEditTopic && (
                <Pencil className="w-3 h-3 text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              )}
            </div>
          )}
        </div>

        {/* Customer / Company Row */}
        {(companyDisplayName || companyName) && (
          <div
            className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400 font-medium pl-0.5"
            title={companyName || undefined}
          >
            <Building2 className="w-3 h-3 text-slate-500 shrink-0" />
            <span className="truncate">{companyDisplayName || companyName}</span>
            {companyDisplayName && companyDisplayName !== companyName && (
              <span className="text-xs text-slate-500 truncate">({companyName})</span>
            )}
          </div>
        )}
      </div>

      {/* Right: AI Overview Toggle + Production Flow + Hamburger Menu & Close Button */}
      <div className="flex items-center gap-1.5 shrink-0 relative">
        {canToggleAi && onToggleAi && (
          <button
            type="button"
            role="switch"
            aria-checked={aiEnabled}
            aria-label={aiEnabled ? "Pause AI Overview for this deal" : "Enable AI Overview for this deal"}
            disabled={isTogglingAi}
            onClick={onToggleAi}
            title={
              aiEnabled
                ? "AI Overview is ON — Click to pause"
                : "AI Overview is OFF — Click to enable"
            }
            className={`h-8 px-2.5 rounded-full border flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              aiEnabled
                ? "border-[#4E4F50] bg-[#1E1F20] text-[#E8EAED] hover:border-[#C7F33C]/60"
                : "border-[#3A3B3C] bg-[#1C1C1D] text-slate-400 hover:border-[#4E4F50] hover:text-slate-200"
            }`}
          >
            {isTogglingAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8AB4F8] shrink-0" />
            ) : (
              <GeminiIcon
                className={`w-3.5 h-3.5 shrink-0 ${
                  aiEnabled ? "text-[#8AB4F8]" : "text-slate-500"
                }`}
              />
            )}
            <span className="hidden sm:inline">AI</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors ${
                aiEnabled
                  ? "bg-[#C7F33C] border-[#C7F33C]"
                  : "bg-[#2A2B2D] border-[#4E4F50]"
              }`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full transition-transform ${
                  aiEnabled ? "translate-x-3.5 bg-black" : "translate-x-0.5 bg-slate-400"
                }`}
              />
            </span>
          </button>
        )}

        {/* Team Members Counter Button (Opens Department-grouped DealMembersDrawer) */}
        {onOpenMembers && typeof memberCount === "number" && (
          <button
            type="button"
            onMouseEnter={onPreloadMembers}
            onFocus={onPreloadMembers}
            onClick={onOpenMembers}
            className="h-8 px-2.5 rounded-lg border border-[#4E4F50] bg-[#3A3B3C] text-slate-200 hover:border-[#C7F33C] hover:text-[#C7F33C] flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer tabular-nums"
            title={`Team Members (${memberCount}) — View & manage by department`}
            aria-label={`Team Members (${memberCount})`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>{memberCount}</span>
          </button>
        )}

        {/* Square Production Flow Button (Sales Deal only) */}
        {dealType === "SALES_DEAL" &&
          showProductionFlowButton &&
          onProductionFlowClick && (
            <button
              type="button"
              onClick={onProductionFlowClick}
              className={`relative w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                isProductionFlowActive
                  ? "border-[#C7F33C] bg-[#C7F33C]/15 text-[#C7F33C] hover:bg-[#C7F33C]/25"
                  : "border-[#4E4F50] bg-[#3A3B3C] text-slate-300 hover:border-[#C7F33C] hover:text-[#C7F33C]"
              }`}
              title={
                isProductionFlowActive
                  ? "Production Flow Active — Open Progress"
                  : "Start Production Flow (Assign Factory & Warehouse)"
              }
              aria-label={
                isProductionFlowActive
                  ? "Open active Production Flow"
                  : "Start Production Flow"
              }
            >
              <GitBranch className="w-4 h-4" />
              {isProductionFlowActive && (
                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#C7F33C] border border-[#252728]" />
              )}
            </button>
          )}

        {/* Hamburger Action Menu Button (opens standard DealActionsDrawer) */}
        {hasActions && (
          <button
            type="button"
            onClick={onOpenActions}
            className="p-2 rounded-full transition-colors cursor-pointer text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]"
            title="Card actions"
            aria-label="Card actions menu"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        {/* Close Button */}
        <button
          onClick={onClose}
          type="button"
          aria-label="Close card panel"
          className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
