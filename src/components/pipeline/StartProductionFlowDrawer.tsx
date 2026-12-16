"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import {
  X,
  Search,
  Check,
  GitBranch,
  Loader2,
  ChevronDown,
  ChevronRight,
  AlertCircle,
} from "lucide-react";
import useSWR from "swr";
import { fetchCrmUsersDirectory } from "@/lib/pipeline-drawer-fetchers";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";
import {
  isFactoryDepartmentName,
  isWarehouseDepartmentName,
} from "@/lib/progress/flow-types";

export interface StartFlowUserItem {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: string | null;
  departments?: { id?: string; name: string }[] | null;
}

export interface StartProductionFlowDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  dealTopic?: string;
  currentOwnerId?: string;
  existingTeamMemberIds: string[];
  isRestart?: boolean;
  isSubmitting?: boolean;
  onConfirmStart: (
    selectedNewUserIds: string[],
    allUsers: StartFlowUserItem[]
  ) => Promise<void> | void;
}

export function StartProductionFlowDrawer({
  isOpen,
  onClose,
  dealTopic,
  currentOwnerId,
  existingTeamMemberIds,
  isRestart = false,
  isSubmitting = false,
  onConfirmStart,
}: StartProductionFlowDrawerProps) {
  const [search, setSearch] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [collapsedDepts, setCollapsedDepts] = useState<Record<string, boolean>>(
    {}
  );
  const drawerRef = useRef<HTMLDivElement>(null);

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setSearch("");
      setSelectedUserIds([]);
      setCollapsedDepts({});
    }
  }

  const { data: allUsers = [], isLoading } = useSWR<StartFlowUserItem[]>(
    isOpen ? "all-users" : null,
    fetchCrmUsersDirectory,
    { revalidateOnFocus: false, dedupingInterval: 120_000 }
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (isSubmitting) return;
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) onClose();
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSubmitting, onClose]);

  const existingSet = useMemo(
    () => new Set(existingTeamMemberIds),
    [existingTeamMemberIds]
  );

  // Split users into Factory & Warehouse required groups (same visual layout as MemberSelectDrawer)
  const { factoryUsers, warehouseUsers, factoryCount, warehouseCount } =
    useMemo(() => {
      const preparedQuery = prepareSmartSearchQuery(search);
      const fac: StartFlowUserItem[] = [];
      const wh: StartFlowUserItem[] = [];
      let facActive = 0;
      let whActive = 0;

      for (const u of allUsers) {
        if (u.role === "ADMIN") continue;
        const depts = u.departments || [];
        const isFac = depts.some((d) => isFactoryDepartmentName(d.name));
        const isWh = depts.some((d) => isWarehouseDepartmentName(d.name));
        if (!isFac && !isWh) continue;

        const isAssigned =
          existingSet.has(u.id) || selectedUserIds.includes(u.id);
        if (isFac && isAssigned) facActive++;
        if (isWh && isAssigned) whActive++;

        const matchesSearch =
          preparedQuery.tokens.length === 0 ||
          matchesSmartSearch(
            [u.name, u.email, ...depts.map((d) => d.name)],
            preparedQuery
          );

        if (!matchesSearch) continue;
        if (isFac) fac.push(u);
        if (isWh) wh.push(u);
      }

      return {
        factoryUsers: fac,
        warehouseUsers: wh,
        factoryCount: facActive,
        warehouseCount: whActive,
      };
    }, [allUsers, existingSet, selectedUserIds, search]);

  const canConfirm = factoryCount >= 1 && warehouseCount >= 1 && !isSubmitting;

  const handleToggleUser = (userId: string) => {
    if (existingSet.has(userId) || currentOwnerId === userId) return;
    setSelectedUserIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  };

  const renderDeptGroup = (
    key: "FACTORY" | "WAREHOUSE",
    title: string,
    users: StartFlowUserItem[],
    activeCount: number
  ) => {
    const isCollapsed = collapsedDepts[key];
    const isMet = activeCount >= 1;

    return (
      <div
        key={key}
        className={`border rounded-xl overflow-hidden bg-[#2A2B2D] ${
          isMet ? "border-[#3A3B3C]" : "border-orange-400/60"
        }`}
      >
        <div
          className="flex items-center justify-between p-2.5 bg-[#313335] border-b border-[#3A3B3C] cursor-pointer select-none"
          onClick={() =>
            setCollapsedDepts((prev) => ({ ...prev, [key]: !prev[key] }))
          }
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isMet ? "bg-[#C7F33C]" : "bg-orange-400"
              }`}
            />
            <span className="text-xs font-bold text-slate-100 uppercase tracking-wider truncate">
              {title}
            </span>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                isMet
                  ? "bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40"
                  : "bg-orange-400/15 text-orange-400 border-orange-400/40"
              }`}
            >
              {isMet ? `${activeCount} Ready` : "Min. 1 Required"}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-slate-400 font-medium px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C]">
              {users.length}
            </span>
            {isCollapsed ? (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </div>
        </div>

        {!isCollapsed && (
          <div className="divide-y divide-[#3A3B3C]/50">
            {users.length === 0 ? (
              <div className="p-3 text-xs text-slate-500 italic text-center">
                No {title.toLowerCase()} members found.
              </div>
            ) : (
              users.map((user) => {
                const isAlreadyInTeam = existingSet.has(user.id);
                const isOwner = currentOwnerId === user.id;
                const isSelected =
                  isAlreadyInTeam || selectedUserIds.includes(user.id);
                const isLockedRow = isAlreadyInTeam || isOwner;

                return (
                  <div
                    key={user.id}
                    onClick={() => !isLockedRow && handleToggleUser(user.id)}
                    className={`flex items-center justify-between p-2.5 transition-colors ${
                      isLockedRow
                        ? "bg-[#252728]/60 cursor-default"
                        : isSelected
                        ? "bg-[#3A3B3C] cursor-pointer"
                        : "hover:bg-[#323436] cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                      <div
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors shrink-0 ${
                          isSelected
                            ? "bg-orange-400 border-orange-400 text-black"
                            : "border-slate-500 bg-transparent"
                        }`}
                      >
                        {isSelected && (
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        )}
                      </div>

                      <div className="w-7 h-7 rounded-full bg-[#4E4F50] overflow-hidden shrink-0">
                        <img
                          src={
                            user.image ||
                            `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(
                              user.name || user.id
                            )}`
                          }
                          alt={user.name || "Avatar"}
                          className="w-full h-full object-cover"
                        />
                      </div>

                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {user.name || "Unknown"}
                        </span>
                        {user.email && (
                          <span className="text-xs text-slate-400 truncate">
                            {user.email}
                          </span>
                        )}
                      </div>
                    </div>

                    {isAlreadyInTeam && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#C7F33C]/10 text-[#C7F33C] border border-[#C7F33C]/30 shrink-0">
                        In Team
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[120] transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={() => (isSubmitting ? null : onClose())}
      />

      <div
        className={`fixed inset-0 md:inset-y-4 md:right-4 md:left-auto md:mx-0 w-full md:w-[450px] md:max-w-[calc(100vw-32px)] z-[121] flex transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] md:origin-right ${
          isOpen
            ? "opacity-100 translate-y-0 md:translate-x-0 scale-100"
            : "opacity-0 translate-y-4 md:translate-x-8 scale-[0.97] pointer-events-none"
        }`}
      >
        <div
          ref={drawerRef}
          className="w-full bg-[#252728] border-0 md:border border-[#3A3B3C] flex flex-col h-full rounded-none md:rounded-2xl overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-5 sm:p-6 border-b border-[#1C1C1D] shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <GitBranch className="w-4 h-4 text-[#C7F33C]" />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="text-base font-bold text-slate-100 truncate">
                  {isRestart
                    ? "Start New Production Flow"
                    : "Start Production Flow"}
                </h2>
                <p className="text-xs text-slate-400 truncate">
                  {dealTopic
                    ? `Assign ≥ 1 Factory & ≥ 1 Warehouse member for "${dealTopic}"`
                    : "Select at least 1 Factory and 1 Warehouse member to proceed."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Search & Requirement Status Strip */}
          <div className="p-3 border-b border-[#3A3B3C] bg-[#252728] shrink-0 space-y-2.5">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 absolute left-3 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Factory or Warehouse member..."
                className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-xl py-2 pl-9 pr-8 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#C7F33C] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between px-1 text-[11px]">
              <div className="flex items-center gap-3">
                <span
                  className={
                    factoryCount >= 1
                      ? "text-[#C7F33C] font-medium"
                      : "text-orange-400 font-medium"
                  }
                >
                  Factory: {factoryCount}/1+
                </span>
                <span className="text-slate-600">·</span>
                <span
                  className={
                    warehouseCount >= 1
                      ? "text-[#C7F33C] font-medium"
                      : "text-orange-400 font-medium"
                  }
                >
                  Warehouse: {warehouseCount}/1+
                </span>
              </div>
              <span className="text-slate-500">Added to team immediately</span>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3">
            {isLoading ? (
              <div className="space-y-3 py-2">
                {[1, 2].map((i) => (
                  <div key={i} className="animate-pulse space-y-2">
                    <div className="h-7 bg-[#3A3B3C] rounded-lg w-1/3" />
                    <div className="h-12 bg-[#3A3B3C] rounded-xl w-full" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {renderDeptGroup(
                  "FACTORY",
                  "Factory",
                  factoryUsers,
                  factoryCount
                )}
                {renderDeptGroup(
                  "WAREHOUSE",
                  "Warehouse",
                  warehouseUsers,
                  warehouseCount
                )}
              </>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="p-4 border-t border-[#3A3B3C] shrink-0 bg-[#252728] space-y-2.5">
            {!canConfirm && !isSubmitting && (
              <div className="flex items-center gap-1.5 text-[11px] text-orange-400">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Please assign at least 1 Factory and 1 Warehouse member to start.
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C] rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={() => void onConfirmStart(selectedUserIds, allUsers)}
                disabled={!canConfirm}
                className="px-5 py-2.5 text-xs font-bold bg-[#C7F33C] text-black rounded-xl hover:bg-[#b0d635] transition-colors disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Starting Flow...</span>
                  </>
                ) : (
                  <>
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>
                      {isRestart
                        ? "Start New Flow"
                        : "Start Production Flow"}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
