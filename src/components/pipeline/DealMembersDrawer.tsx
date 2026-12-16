"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import Image from "next/image";
import {
  X,
  Search,
  Check,
  Users,
  Loader2,
  ChevronDown,
  ChevronRight,
  Lock,
  ArrowRightLeft,
  UserPlus,
} from "lucide-react";
import useSWR from "swr";
import {
  fetchCrmUsersDirectory,
  type CrmUsersDirectoryResult,
} from "@/lib/pipeline-drawer-fetchers";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";
import {
  isFactoryDepartmentName,
  isWarehouseDepartmentName,
} from "@/lib/progress/flow-types";
import type { TeamMemberItem } from "@/hooks/useDealMembersMutation";

interface DirectoryUserItem {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: string;
  isAiSystemUser?: boolean;
  departments?: { id?: string; name: string }[] | null;
}

export interface DealMembersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  dealTopic: string;
  owner: {
    id: string;
    name: string | null;
    email?: string | null;
    image?: string | null;
    role?: string;
    departments?: { id: string; name: string }[];
  } | null;
  ownerId: string;
  teamMembers: TeamMemberItem[];
  isOwner: boolean;
  isAdmin: boolean;
  canInvite: boolean;
  hasActiveProgressFlow?: boolean;
  currentUserId?: string | null;
  currentUserEmail?: string | null;
  isAddingMembers?: boolean;
  isRemovingId?: string | null;
  onAddMembers: (
    selectedIds: string[],
    allUsers: TeamMemberItem[]
  ) => Promise<void> | void;
  onRemoveMember: (userId: string) => Promise<void> | void;
  onOpenTransfer?: () => void;
}

function getDeptNames(user: {
  department?: { name: string } | null;
  departments?: { id?: string; name: string }[] | null;
}): string[] {
  const names: string[] = [];
  if (user.department?.name) names.push(user.department.name);
  if (Array.isArray(user.departments)) {
    for (const d of user.departments) {
      if (d?.name && !names.includes(d.name)) names.push(d.name);
    }
  }
  return names;
}

export function DealMembersDrawer({
  isOpen,
  onClose,
  dealTopic,
  owner,
  ownerId,
  teamMembers,
  isOwner,
  isAdmin,
  canInvite,
  hasActiveProgressFlow = false,
  currentUserId,
  currentUserEmail,
  isAddingMembers = false,
  isRemovingId = null,
  onAddMembers,
  onRemoveMember,
  onOpenTransfer,
}: DealMembersDrawerProps) {
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "team">("all");
  const [selectedNewIds, setSelectedNewIds] = useState<string[]>([]);
  const [collapsedDepts, setCollapsedDepts] = useState<Record<string, boolean>>({});
  const drawerRef = useRef<HTMLDivElement>(null);
  const retriedEmptyOpenRef = useRef(false);

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setSearch("");
      setFilterMode("all");
      setSelectedNewIds([]);
      setCollapsedDepts({});
    }
  }

  const {
    data: rawUsers,
    error: directoryError,
    isLoading,
    isValidating,
    mutate: refreshUsers,
  } = useSWR<CrmUsersDirectoryResult>(
    isOpen ? "all-users" : null,
    fetchCrmUsersDirectory,
    { revalidateOnFocus: false, dedupingInterval: 120_000 }
  );

  // Self-heal once per drawer open if SWR previously cached an empty [] (e.g. during HMR/transient error)
  useEffect(() => {
    if (!isOpen) {
      retriedEmptyOpenRef.current = false;
      return;
    }
    if (
      Array.isArray(rawUsers) &&
      rawUsers.length === 0 &&
      !isLoading &&
      !isValidating &&
      !retriedEmptyOpenRef.current
    ) {
      retriedEmptyOpenRef.current = true;
      void refreshUsers();
    }
  }, [isOpen, rawUsers, isLoading, isValidating, refreshUsers]);

  const safeRawUsers = useMemo(() => rawUsers ?? [], [rawUsers]);
  const isDirectoryLoading =
    !directoryError && (isLoading || isValidating) && safeRawUsers.length === 0;

  const allUsers: DirectoryUserItem[] = useMemo(
    () =>
      safeRawUsers.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        image: u.image,
        role: u.role,
        isAiSystemUser: Boolean(u.isAiSystemUser),
        departments: u.departments,
      })),
    [safeRawUsers]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (isAddingMembers) return;
      if (drawerRef.current && !drawerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isAddingMembers) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen, isAddingMembers, onClose]);

  const userById = useMemo(
    () => new Map(allUsers.map((u) => [u.id, u])),
    [allUsers]
  );

  // Deduplicated collaborators (excluding owner)
  const collaborators = useMemo(
    () =>
      (teamMembers || [])
        .filter((tm) => tm.id !== ownerId)
        .map((tm) => {
          const full = userById.get(tm.id);
          return full ? { ...tm, ...full } : tm;
        }),
    [teamMembers, ownerId, userById]
  );

  const memberIdSet = useMemo(() => {
    const s = new Set<string>();
    if (ownerId) s.add(ownerId);
    for (const tm of collaborators) s.add(tm.id);
    return s;
  }, [ownerId, collaborators]);

  const totalTeamCount = memberIdSet.size;

  // Protect last Factory & Warehouse member when Production Flow is active
  const activeFactoryCount = useMemo(
    () =>
      hasActiveProgressFlow
        ? collaborators.filter((m) =>
            getDeptNames(m).some((n) => isFactoryDepartmentName(n))
          ).length
        : 0,
    [hasActiveProgressFlow, collaborators]
  );

  const activeWarehouseCount = useMemo(
    () =>
      hasActiveProgressFlow
        ? collaborators.filter((m) =>
            getDeptNames(m).some((n) => isWarehouseDepartmentName(n))
          ).length
        : 0,
    [hasActiveProgressFlow, collaborators]
  );

  // Merge directory users + any owner/member missing from directory (e.g. AI virtual owner)
  const combinedUsers = useMemo(() => {
    const map = new Map<string, DirectoryUserItem>();
    for (const u of allUsers) {
      map.set(u.id, u);
    }
    if (owner && !map.has(owner.id)) {
      map.set(owner.id, {
        id: owner.id,
        name: owner.name,
        email: owner.email ?? null,
        image: owner.image ?? null,
        role: owner.role || "GENERAL",
        departments: owner.departments ?? [],
      });
    }
    for (const tm of collaborators) {
      if (!map.has(tm.id)) {
        map.set(tm.id, {
          id: tm.id,
          name: tm.name,
          email: tm.email,
          image: tm.image,
          role: tm.role || "GENERAL",
          departments: tm.departments ?? [],
        });
      }
    }
    return Array.from(map.values());
  }, [allUsers, owner, collaborators]);

  // Group cleanly by Department (matching StartProductionFlowDrawer layout)
  const departmentGroups = useMemo(() => {
    const preparedQuery = prepareSmartSearchQuery(search);
    const groups = new Map<
      string,
      { users: DirectoryUserItem[]; inTeamCount: number; selectedCount: number }
    >();

    for (const u of combinedUsers) {
      const isInTeam = memberIdSet.has(u.id);
      const isPendingAdd = selectedNewIds.includes(u.id);

      // Hide AI virtual system user unless it currently owns this unclaimed card
      if (
        (u.isAiSystemUser || u.email === "ai-agent@sbinterlab.system") &&
        u.id !== ownerId
      ) {
        continue;
      }

      // Hide non-member ADMINs from invite clutter unless they are already on the deal or explicitly searched
      if (u.role === "ADMIN" && !isInTeam && preparedQuery.tokens.length === 0) {
        continue;
      }

      if (filterMode === "team" && !isInTeam) {
        continue;
      }
      if (!canInvite && !isInTeam) {
        continue;
      }

      const deptNames = getDeptNames(u);
      const matchesSearch =
        preparedQuery.tokens.length === 0 ||
        matchesSmartSearch([u.name, u.email, ...deptNames], preparedQuery);
      if (!matchesSearch) continue;

      const targetDepts = deptNames.length > 0 ? deptNames : ["Unassigned"];
      for (const deptName of targetDepts) {
        const entry = groups.get(deptName) ?? {
          users: [],
          inTeamCount: 0,
          selectedCount: 0,
        };
        entry.users.push(u);
        if (isInTeam) entry.inTeamCount += 1;
        if (isPendingAdd) entry.selectedCount += 1;
        groups.set(deptName, entry);
      }
    }

    // Sort groups: departments with active members on this deal first, then alphabetical
    return Array.from(groups.entries())
      .map(([deptName, data]) => {
        const sortedUsers = [...data.users].sort((a, b) => {
          const aOwner = a.id === ownerId ? 0 : 1;
          const bOwner = b.id === ownerId ? 0 : 1;
          if (aOwner !== bOwner) return aOwner - bOwner;
          const aTeam = memberIdSet.has(a.id) ? 0 : 1;
          const bTeam = memberIdSet.has(b.id) ? 0 : 1;
          if (aTeam !== bTeam) return aTeam - bTeam;
          return (a.name || "").localeCompare(b.name || "");
        });
        return {
          deptName,
          users: sortedUsers,
          inTeamCount: data.inTeamCount,
          selectedCount: data.selectedCount,
        };
      })
      .sort((a, b) => {
        if (a.inTeamCount > 0 && b.inTeamCount === 0) return -1;
        if (b.inTeamCount > 0 && a.inTeamCount === 0) return 1;
        if (a.deptName === "Unassigned") return 1;
        if (b.deptName === "Unassigned") return -1;
        return a.deptName.localeCompare(b.deptName);
      });
  }, [combinedUsers, memberIdSet, selectedNewIds, search, filterMode, canInvite, ownerId]);

  const handleToggleSelectNew = (userId: string) => {
    if (!canInvite || memberIdSet.has(userId) || isAddingMembers) return;
    setSelectedNewIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  };

  const handleConfirmAdd = async () => {
    if (selectedNewIds.length === 0 || isAddingMembers) return;
    const idsToAdd = [...selectedNewIds];
    setSelectedNewIds([]);
    await onAddMembers(idsToAdd, combinedUsers as unknown as TeamMemberItem[]);
  };

  const canTransfer = Boolean((isOwner || isAdmin) && onOpenTransfer);

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[120] transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        onClick={() => (isAddingMembers ? null : onClose())}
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
          {/* Header (Matches StartProductionFlowDrawer) */}
          <div className="flex items-center justify-between p-5 sm:p-6 border-b border-[#1C1C1D] shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-[#C7F33C]" />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="text-base font-bold text-slate-100 truncate">
                  Team Members
                </h2>
                <p className="text-xs text-slate-400 truncate">
                  {totalTeamCount} {totalTeamCount === 1 ? "member" : "members"} on &quot;{dealTopic}&quot;
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {canTransfer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTransfer?.();
                  }}
                  disabled={isAddingMembers}
                  title="Transfer deal ownership"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] border border-[#4E4F50] text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-slate-300" />
                  <span>Transfer</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                disabled={isAddingMembers}
                aria-label="Close team members"
                className="p-2 hover:bg-[#3A3B3C] rounded-full transition-colors text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Search & Filter Strip */}
          <div className="p-3 border-b border-[#3A3B3C] bg-[#252728] shrink-0 space-y-2.5">
            <div className="relative flex items-center">
              <Search className="w-4 h-4 absolute left-3 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or department..."
                className="w-full bg-[#3A3B3C] border border-[#4E4F50] rounded-xl py-2 pl-9 pr-8 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#C7F33C] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between px-1 text-[11px]">
              <div className="flex items-center gap-1 bg-[#1C1C1D] p-0.5 rounded-lg">
                {canInvite && (
                  <button
                    type="button"
                    onClick={() => setFilterMode("all")}
                    className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                      filterMode === "all"
                        ? "bg-[#3A3B3C] text-[#C7F33C]"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    All Departments
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFilterMode("team")}
                  className={`px-2.5 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                    filterMode === "team" || !canInvite
                      ? "bg-[#3A3B3C] text-[#C7F33C]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  In Team ({totalTeamCount})
                </button>
              </div>

              <span className="text-slate-400">
                {selectedNewIds.length > 0
                  ? `${selectedNewIds.length} selected to add`
                  : canInvite
                    ? "Select to invite"
                    : "Read-only"}
              </span>
            </div>
          </div>

          {/* Scrollable Department Group Cards (Identical to StartProductionFlowDrawer) */}
          <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-3">
            {isDirectoryLoading ? (
              <div className="space-y-3 py-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="animate-pulse space-y-2">
                    <div className="h-7 bg-[#3A3B3C] rounded-lg w-1/3" />
                    <div className="h-12 bg-[#3A3B3C] rounded-xl w-full" />
                  </div>
                ))}
              </div>
            ) : directoryError && safeRawUsers.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-2.5">
                <p className="text-xs text-slate-400">
                  Could not load team directory.
                </p>
                <button
                  type="button"
                  onClick={() => void refreshUsers()}
                  className="px-3 py-1.5 rounded-lg bg-[#3A3B3C] hover:bg-[#4E4F50] text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : departmentGroups.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No matching members found.
              </div>
            ) : (
              departmentGroups.map((group) => {
                const isCollapsed = Boolean(collapsedDepts[group.deptName]);
                const hasActive = group.inTeamCount > 0 || group.selectedCount > 0;

                return (
                  <div
                    key={group.deptName}
                    className="border border-[#3A3B3C] rounded-xl overflow-hidden bg-[#2A2B2D]"
                  >
                    <div
                      onClick={() =>
                        setCollapsedDepts((prev) => ({
                          ...prev,
                          [group.deptName]: !prev[group.deptName],
                        }))
                      }
                      className="flex items-center justify-between p-2.5 bg-[#313335] border-b border-[#3A3B3C] cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            hasActive ? "bg-[#C7F33C]" : "bg-slate-500"
                          }`}
                        />
                        <span className="text-xs font-bold text-slate-100 uppercase tracking-wider truncate">
                          {group.deptName}
                        </span>
                        {group.inTeamCount > 0 && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full border bg-[#C7F33C]/15 text-[#C7F33C] border-[#C7F33C]/40 shrink-0">
                            {group.inTeamCount} In Team
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs text-slate-400 font-medium px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] tabular-nums">
                          {group.users.length}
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
                        {group.users.map((user) => {
                          const isRowOwner = user.id === ownerId;
                          const isInTeam = memberIdSet.has(user.id);
                          const isPendingAdd = selectedNewIds.includes(user.id);
                          const isSelf = Boolean(
                            (currentUserId && user.id === currentUserId) ||
                              (currentUserEmail &&
                                user.email &&
                                currentUserEmail.toLowerCase() ===
                                  user.email.toLowerCase())
                          );
                          const memberDeptNames = getDeptNames(user);
                          const isLastRequiredFactory =
                            hasActiveProgressFlow &&
                            isInTeam &&
                            !isRowOwner &&
                            activeFactoryCount <= 1 &&
                            memberDeptNames.some((n) => isFactoryDepartmentName(n));
                          const isLastRequiredWarehouse =
                            hasActiveProgressFlow &&
                            isInTeam &&
                            !isRowOwner &&
                            activeWarehouseCount <= 1 &&
                            memberDeptNames.some((n) => isWarehouseDepartmentName(n));
                          const lockedByFlow =
                            isLastRequiredFactory || isLastRequiredWarehouse;
                          const lockedDeptLabel = isLastRequiredFactory
                            ? "Factory"
                            : "Warehouse";

                          const canRemove =
                            isInTeam && !isRowOwner && (isOwner || isAdmin || isSelf);
                          const isRemoving = isRemovingId === user.id;
                          const selectable = canInvite && !isInTeam;

                          return (
                            <div
                              key={`${group.deptName}:${user.id}`}
                              onClick={() => selectable && handleToggleSelectNew(user.id)}
                              className={`flex items-center justify-between p-2.5 transition-colors ${
                                isInTeam
                                  ? "bg-[#252728]/70 cursor-default"
                                  : isPendingAdd
                                    ? "bg-[#3A3B3C] cursor-pointer"
                                    : selectable
                                      ? "hover:bg-[#323436] cursor-pointer"
                                      : "cursor-default"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                                {/* Check Indicator (Matches StartProductionFlowDrawer) */}
                                <div
                                  className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors shrink-0 ${
                                    isInTeam
                                      ? "bg-[#C7F33C] border-[#C7F33C] text-black"
                                      : isPendingAdd
                                        ? "bg-orange-400 border-orange-400 text-black"
                                        : "border-slate-500 bg-transparent"
                                  }`}
                                >
                                  {(isInTeam || isPendingAdd) && (
                                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                                  )}
                                </div>

                                <div
                                  className={`w-7 h-7 rounded-full bg-[#4E4F50] overflow-hidden shrink-0 ${
                                    isSelf ? "ring-1 ring-[#C7F33C]" : ""
                                  }`}
                                >
                                  <Image
                                    src={
                                      user.image ||
                                      `https://api.dicebear.com/7.x/notionists/svg?seed=${encodeURIComponent(
                                        user.name || user.id
                                      )}`
                                    }
                                    alt={user.name || "Avatar"}
                                    width={28}
                                    height={28}
                                    unoptimized
                                    className="w-full h-full object-cover"
                                  />
                                </div>

                                <div className="flex flex-col min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-xs font-medium text-slate-200 truncate">
                                      {user.name || "Unknown"}
                                    </span>
                                    {isSelf && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-[#C7F33C]/15 text-[#C7F33C] shrink-0">
                                        You
                                      </span>
                                    )}
                                  </div>
                                  {user.email && (
                                    <span className="text-[11px] text-slate-400 truncate">
                                      {user.email}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {isRowOwner ? (
                                  <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/35">
                                    Owner
                                  </span>
                                ) : isInTeam ? (
                                  <>
                                    <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#C7F33C]/10 text-[#C7F33C] border border-[#C7F33C]/30">
                                      In Team
                                    </span>
                                    {canRemove &&
                                      (lockedByFlow ? (
                                        <span
                                          className="p-1 rounded-full text-orange-400/80 bg-orange-400/10 border border-orange-400/30 cursor-not-allowed"
                                          title={`Required by active Production Flow — add another ${lockedDeptLabel} member first.`}
                                        >
                                          <Lock className="w-3 h-3" />
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={isRemoving}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void onRemoveMember(user.id);
                                          }}
                                          title={
                                            isSelf
                                              ? "Leave team"
                                              : "Remove from team"
                                          }
                                          aria-label={
                                            isSelf
                                              ? "Leave team"
                                              : `Remove ${user.name || "member"}`
                                          }
                                          className="p-1 rounded-full text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-40"
                                        >
                                          {isRemoving ? (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                          ) : (
                                            <X className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                      ))}
                                  </>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Sticky Footer */}
          <div className="p-4 border-t border-[#3A3B3C] shrink-0 bg-[#252728] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isAddingMembers}
              className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C] rounded-xl transition-colors cursor-pointer"
            >
              {selectedNewIds.length > 0 ? "Cancel" : "Close"}
            </button>

            {canInvite && selectedNewIds.length > 0 && (
              <button
                type="button"
                onClick={() => void handleConfirmAdd()}
                disabled={isAddingMembers}
                className="px-5 py-2.5 text-xs font-bold bg-[#C7F33C] text-black rounded-xl hover:bg-[#b0d635] transition-colors disabled:opacity-40 flex items-center gap-2 cursor-pointer"
              >
                {isAddingMembers ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Adding...</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      Add {selectedNewIds.length}{" "}
                      {selectedNewIds.length === 1 ? "Member" : "Members"}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
