"use client";

import { useEffect, useRef, useState } from "react";
import { X, SlidersHorizontal, RotateCcw, Check, Clock, ChevronDown, Rows3, Rows2 } from "lucide-react";
import { PipelineStage } from "@prisma/client";
import type { PipelineCardDensity } from "@/lib/pipeline-card-density-shared";
import { CardTypeFilter, CardTypeFilterValue } from "@/components/pipeline/CardTypeFilter";
import { PipelineQuickFilters } from "@/components/pipeline/PipelineQuickFilters";
import { CreateDealButton } from "@/components/pipeline/CreateDealButton";
import { LtcCountBadge } from "@/components/pipeline/ltc";
import useSWR, { preload } from "swr";
import { fetchCrmUsersDirectory } from "@/lib/pipeline-drawer-fetchers";
import { getLtcAccountsAction } from "@/lib/actions/ltc";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";

export interface UserItem {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: string | null;
  departments?: { name: string }[] | null;
}

export interface PipelineDepartmentOption {
  id: string;
  name: string;
  hasSalesAccess?: boolean;
}

export interface PipelineFilterContentProps {
  // Tab / View
  tab: string;
  onTabChange: (tab: string) => void;
  // Card Density (Compact / Standard)
  cardDensity?: PipelineCardDensity;
  onCardDensityChange?: (density: PipelineCardDensity) => void;
  // Card Type Filter
  cardType: CardTypeFilterValue;
  onCardTypeChange: (type: CardTypeFilterValue) => void;
  // Card Owner Filter
  ownerFilter: string;
  onOwnerFilterChange: (ownerId: string) => void;
  // Search Query / Quick Filter
  searchQuery: string;
  onSearchChange: (search: string) => void;
  // Pipeline metadata
  userId: string;
  stages: PipelineStage[];
  companies?: { id: string; name: string; displayName?: string | null; contacts?: { id: string; name: string }[] }[];
  // Column Labels (Department selector)
  stageTitleDepartments?: PipelineDepartmentOption[];
  activeStageTitleDepartmentId?: string;
  onActiveStageTitleDepartmentChange?: (deptId: string) => void;
  // Active Filter Summary & Reset
  activeFilterCount: number;
  onResetFilters: () => void;
  onClose?: () => void;
  onOpenLtc?: () => void;
}

export function PipelineFilterContent({
  tab,
  onTabChange,
  cardDensity = "compact",
  onCardDensityChange,
  cardType,
  onCardTypeChange,
  ownerFilter,
  onOwnerFilterChange,
  searchQuery,
  onSearchChange,
  userId,
  stages,
  companies,
  stageTitleDepartments,
  activeStageTitleDepartmentId,
  onActiveStageTitleDepartmentChange,
  activeFilterCount,
  onResetFilters,
  onClose,
  onOpenLtc,
}: PipelineFilterContentProps) {
  // Load all users for Card Owner selector (deduped across app via parallel HTTP GET)
  const { data: allUsers = [] } = useSWR<UserItem[]>(
    "all-users",
    fetchCrmUsersDirectory,
    { revalidateOnFocus: false, dedupingInterval: 120_000 }
  );

  const [isDeptDropdownOpen, setIsDeptDropdownOpen] = useState(false);
  const deptDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isDeptDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(e.target as Node)) {
        setIsDeptDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsDeptDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isDeptDropdownOpen]);

  // Filter out ADMIN if they don't own operational deals, or keep all users with names
  const eligibleOwners = allUsers.filter(u => u.name && u.role !== "ADMIN");

  const activeDept = stageTitleDepartments?.find((d) => d.id === activeStageTitleDepartmentId) || stageTitleDepartments?.[0];

  return (
    <div className="flex flex-col gap-6 select-none">
      {/* Top Actions: + New Card & LTC Contacts */}
      <div className="flex flex-col gap-2.5">
        <CreateDealButton 
          stages={stages} 
          companies={companies} 
          disabled={tab === "completed"}
        />

        {onOpenLtc && (
          <button
            type="button"
            onClick={() => {
              if (onClose) onClose();
              onOpenLtc();
            }}
            onMouseEnter={() => void preload("ltc-accounts-data", getLtcAccountsAction)}
            onFocus={() => void preload("ltc-accounts-data", getLtcAccountsAction)}
            className="w-full py-2.5 px-3.5 rounded-xl bg-[#C7F33C]/10 hover:bg-[#C7F33C]/15 border border-[#C7F33C]/30 text-[#C7F33C] font-semibold text-xs flex items-center justify-between transition-all cursor-pointer shadow-sm group"
          >
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#C7F33C] group-hover:rotate-12 transition-transform" />
              <span>Long-Time Contacts (LTC)</span>
            </div>
            <LtcCountBadge className="!py-0.5 !px-2 !text-[10px]" />
          </button>
        )}
      </div>

      {/* Section 1: View (Active / Archived) */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
          View
        </label>
        <div className="grid grid-cols-2 gap-2 bg-[#1C1C1D] p-1 rounded-xl">
          <button 
            type="button"
            onClick={() => onTabChange("workspace")}
            className={`py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              tab === "workspace" 
                ? "bg-[#3A3B3C] text-slate-100 shadow-sm" 
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            My Workspace
          </button>
          <button 
            type="button"
            onClick={() => onTabChange("completed")}
            className={`py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              tab === "completed" 
                ? "bg-[#3A3B3C] text-slate-100 shadow-sm" 
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Completed
          </button>
        </div>
      </div>

      {/* Section 1.5: Card Display Density (Compact / Standard) */}
      {onCardDensityChange && (
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
            Card Size
          </label>
          <div className="grid grid-cols-2 gap-2 bg-[#1C1C1D] p-1 rounded-xl">
            <button
              type="button"
              onClick={() => onCardDensityChange("compact")}
              aria-pressed={cardDensity === "compact"}
              className={`py-2 px-3 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                cardDensity === "compact"
                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Rows3 className="w-3.5 h-3.5 shrink-0" />
              <span>Compact</span>
            </button>
            <button
              type="button"
              onClick={() => onCardDensityChange("standard")}
              aria-pressed={cardDensity === "standard"}
              className={`py-2 px-3 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                cardDensity === "standard"
                  ? "bg-[#3A3B3C] text-[#C7F33C]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Rows2 className="w-3.5 h-3.5 shrink-0" />
              <span>Standard</span>
            </button>
          </div>
        </div>
      )}

      {/* Column Labels (Department-specific Stage Titles) */}
      {stageTitleDepartments && stageTitleDepartments.length > 1 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between pl-1">
            <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Column Labels
            </label>
            <span className="text-[11px] text-slate-500 font-normal">Department</span>
          </div>
          <div className="relative" ref={deptDropdownRef}>
            <button
              type="button"
              onClick={() => setIsDeptDropdownOpen((prev) => !prev)}
              className={`w-full h-10 px-3.5 rounded-xl bg-[#1C1C1D] border text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                isDeptDropdownOpen
                  ? "border-[#C7F33C] text-slate-100"
                  : "border-[#3A3B3C] text-slate-200 hover:border-[#4E4F50]"
              }`}
              aria-expanded={isDeptDropdownOpen}
              aria-label="Department for column labels"
            >
              <span className="truncate">{activeDept?.name || "Select department"}</span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                  isDeptDropdownOpen ? "rotate-180 text-[#C7F33C]" : ""
                }`}
              />
            </button>

            {isDeptDropdownOpen && (
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-[#252728] border border-[#3A3B3C] rounded-xl p-1.5 z-50 shadow-2xl max-h-56 overflow-y-auto custom-scrollbar flex flex-col gap-0.5 animate-in fade-in slide-in-from-top-1 duration-150">
                {stageTitleDepartments.map((dept) => {
                  const isSelected = dept.id === activeStageTitleDepartmentId;
                  return (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => {
                        onActiveStageTitleDepartmentChange?.(dept.id);
                        setIsDeptDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer text-left ${
                        isSelected
                          ? "bg-[#3A3B3C] text-[#C7F33C] font-semibold"
                          : "text-slate-300 hover:bg-[#3A3B3C]/60 hover:text-white"
                      }`}
                    >
                      <span className="truncate">{dept.name}</span>
                      {isSelected && <Check className="w-4 h-4 text-[#C7F33C] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Section 2: Card Type */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
          Card Type
        </label>
        <CardTypeFilter value={cardType} onChange={onCardTypeChange} variant="segmented" />
      </div>

      {/* Section 3: Card Owner Filter */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between pl-1">
          <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Card Owner
          </label>
          {ownerFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => onOwnerFilterChange("ALL")}
              className="text-[11px] text-[#C7F33C] hover:underline cursor-pointer font-medium"
            >
              Clear Owner
            </button>
          )}
        </div>

        {/* Owner Profile Avatar Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {/* Individual Owners */}
          {eligibleOwners.map((owner) => {
            const isSelected = ownerFilter === owner.id;
            const avatarUrl = owner.image 
              ? getOptimizedCloudinaryUrl(owner.image, 100) 
              : `https://api.dicebear.com/7.x/notionists/svg?seed=${owner.name || "Unknown"}`;
            
            return (
              <button
                key={owner.id}
                type="button"
                onClick={() => onOwnerFilterChange(isSelected ? "ALL" : owner.id)}
                className={`flex items-center gap-2 p-2 rounded-xl border text-xs transition-all cursor-pointer text-left ${
                  isSelected
                    ? "border-[#C7F33C] bg-[#C7F33C]/10 text-[#C7F33C] font-semibold shadow-sm ring-1 ring-[#C7F33C]"
                    : "border-[#3A3B3C] bg-[#1E1F20] text-slate-300 hover:border-[#4E4F50] hover:text-white"
                }`}
                title={owner.name || "Owner"}
              >
                <div className={`w-7 h-7 rounded-full overflow-hidden shrink-0 border ${
                  isSelected ? "border-[#C7F33C] ring-1 ring-[#C7F33C]" : "border-slate-700"
                } bg-[#3A3B3C]`}>
                  <img 
                    src={avatarUrl} 
                    alt={owner.name || "User"} 
                    className="w-full h-full object-cover" 
                  />
                </div>
                <span className="truncate flex-1">{owner.name}</span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#C7F33C]" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 4: Quick Filters */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider pl-1">
          Quick Filters
        </label>
        <PipelineQuickFilters
          userId={userId}
          activeFilter={searchQuery}
          onSelectFilter={onSearchChange}
        />
      </div>

      {/* Actions footer (Reset) */}
      <div className="pt-2 border-t border-[#3A3B3C] flex items-center justify-between gap-3">
        {activeFilterCount > 0 ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-rose-400 transition-colors cursor-pointer px-3 py-2 rounded-xl hover:bg-[#3A3B3C]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All Filters
          </button>
        ) : (
          <span className="text-xs text-slate-500 pl-1">No filters applied</span>
        )}
        
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-full bg-[#C7F33C] text-black font-semibold text-xs hover:bg-[#b0d932] transition-colors cursor-pointer ml-auto"
          >
            Done
          </button>
        )}
      </div>
    </div>
  );
}

export interface PipelineFiltersDrawerProps extends PipelineFilterContentProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PipelineFiltersDrawer({
  isOpen,
  onClose,
  ...contentProps
}: PipelineFiltersDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);

  // Click outside and Escape key listeners
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div 
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[100] transition-opacity duration-300 ${isOpen ? "opacity-100" : "opacity-0 pointer-events-none"}`} 
        onClick={onClose}
      />
      
      {/* Floating Drawer Card */}
      <div className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[450px] md:max-w-[calc(100vw-32px)] z-[101] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${isOpen ? "opacity-100 translate-y-0 md:translate-x-0 scale-100" : "opacity-0 translate-y-4 md:translate-x-8 scale-[0.97] pointer-events-none"}`}>
        <div ref={drawerRef} className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between p-5 sm:p-6 border-b border-[#1C1C1D] shrink-0 bg-[#252728]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
              </div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-slate-100">
                  Manage & Filters
                </h2>
                {contentProps.activeFilterCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#C7F33C] text-black text-[11px] font-bold">
                    {contentProps.activeFilterCount} Active
                  </span>
                )}
              </div>
            </div>
            <button 
              type="button"
              onClick={onClose}
              className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 cursor-pointer"
              aria-label="Close filters"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Filters Body */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
            <PipelineFilterContent 
              {...contentProps} 
              onClose={onClose} 
            />
          </div>
        </div>
      </div>
    </>
  );
}
