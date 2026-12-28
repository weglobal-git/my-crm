"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { 
  Search, 
  Menu as MenuIcon, 
  X as XIcon,
  ChevronLeft,
  ChevronRight, 
  ChevronsUpDown, 
  Headphones, 
  Settings, 
  LayoutDashboard,
  SlidersHorizontal
} from "lucide-react";
import { usePermissions } from "@/providers/PermissionProvider";
import { IconMap } from "@/lib/menu-registry";
import { useSidebar } from "./SidebarContext";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { SlideOverPanel } from "@/components/ui/overlays";

const loadGlobalSearchModal = () =>
  import("@/components/search/GlobalSearchModal").then(
    (mod) => mod.GlobalSearchModal
  );
const GlobalSearchModal = dynamic(loadGlobalSearchModal, { ssr: false });

interface FlattenedMenuItem {
  key: string;
  label: string;
  href: string;
  iconName?: string;
  parentLabel?: string;
  parentKey?: string;
  isSubItem?: boolean;
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { visibleMainMenus, visibleSubMenus, canSee, isAdmin, isLoading } = usePermissions();
  const { 
    isTabletSidebarOpen, 
    setIsTabletSidebarOpen, 
    isSearchModalOpen, 
    setIsSearchModalOpen, 
    isMobileMenuOpen, 
    setIsMobileMenuOpen,
    pageManageContent,
    isManageModalOpen,
    setIsManageModalOpen,
    hasActiveFilters,
    pageSearchConfig,
    columnNavConfig,
  } = useSidebar();

  const [hasOpenedSearchModal, setHasOpenedSearchModal] = useState(false);
  if (isSearchModalOpen && !hasOpenedSearchModal) {
    setHasOpenedSearchModal(true);
  }

  const [isMobileSearchExpanded, setIsMobileSearchExpanded] = useState(false);
  const [mobileSearchTerm, setMobileSearchTerm] = useState(pageSearchConfig?.query || "");
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchContainerRef = useRef<HTMLDivElement>(null);
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);

  // Sync mobile search input when pageSearchConfig query changes (without cascading render)
  const currentSearchQuery = pageSearchConfig?.query || "";
  const [prevPageSearchQuery, setPrevPageSearchQuery] = useState(currentSearchQuery);
  if (currentSearchQuery !== prevPageSearchQuery) {
    setPrevPageSearchQuery(currentSearchQuery);
    setMobileSearchTerm(currentSearchQuery);
  }

  // Focus input when search expands
  useEffect(() => {
    if (isMobileSearchExpanded) {
      setTimeout(() => {
        mobileSearchInputRef.current?.focus();
      }, 50);
    }
  }, [isMobileSearchExpanded]);

  // Handle click outside of mobile search input to collapse
  useEffect(() => {
    if (!isMobileSearchExpanded) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (mobileSearchContainerRef.current && !mobileSearchContainerRef.current.contains(e.target as Node)) {
        setIsMobileSearchExpanded(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isMobileSearchExpanded]);

  const handleMobileSearchChange = (val: string) => {
    setMobileSearchTerm(val);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      if (pageSearchConfig?.onSearch) {
        pageSearchConfig.onSearch(val);
      }
    }, 250);
  };

  const handleMobileClearAndClose = () => {
    setMobileSearchTerm("");
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (pageSearchConfig?.onSearch) {
      pageSearchConfig.onSearch("");
    }
    setIsMobileSearchExpanded(false);
  };

  // Collect all accessible menu items strictly verified by permissions
  const { directMenuItems, systemMenuItems, allSearchableItems } = useMemo(() => {
    const direct: FlattenedMenuItem[] = [];
    const system: FlattenedMenuItem[] = [];
    const searchable: FlattenedMenuItem[] = [];

    visibleMainMenus.forEach((main) => {
      const subs = visibleSubMenus(main.key);

      if (main.key === "system") {
        // System submenus
        subs.forEach((sub) => {
          if (sub.href && canSee(sub.key)) {
            const item: FlattenedMenuItem = {
              key: sub.key,
              label: sub.label,
              href: sub.href,
              iconName: sub.iconName || "Settings",
              parentLabel: main.label,
              parentKey: main.key,
              isSubItem: true,
            };
            system.push(item);
            searchable.push(item);
          }
        });
      } else {
        // Direct tools from other categories (Dashboard, Sales, Marketing, Service, etc.)
        if (subs.length > 0) {
          subs.forEach((sub) => {
            if (sub.href && canSee(sub.key)) {
              const item: FlattenedMenuItem = {
                key: sub.key,
                label: sub.label,
                href: sub.href,
                iconName: sub.iconName || main.iconName || "LayoutDashboard",
                parentLabel: main.label,
                parentKey: main.key,
                isSubItem: false,
              };
              direct.push(item);
              searchable.push(item);
            }
          });
        }
      }
    });

    // Ensure Product menu is always visible for departments with Sale Deal (pipeline.information) or Product access
    if (
      (canSee("product") || canSee("pipeline.information")) &&
      !direct.some((item) => item.key === "product")
    ) {
      const productItem: FlattenedMenuItem = {
        key: "product",
        label: "Product",
        href: "/product",
        iconName: "Package",
        parentLabel: "Sales & Operations",
        parentKey: "sales_ops",
        isSubItem: false,
      };
      direct.push(productItem);
      searchable.push(productItem);
    }

    // Radar menu visible for ADMIN or departments granted `export_plan` menu permission (e.g. Export/Sale)
    if ((isAdmin || canSee("export_plan")) && !direct.some((item) => item.key === "export_plan")) {
      const planItem: FlattenedMenuItem = {
        key: "export_plan",
        label: "Radar",
        href: "/radar",
        iconName: "Globe",
        parentLabel: "Sales & Operations",
        parentKey: "sales_ops",
        isSubItem: false,
      };
      direct.push(planItem);
      searchable.push(planItem);
    }

    return {
      directMenuItems: direct,
      systemMenuItems: system,
      allSearchableItems: searchable,
    };
  }, [visibleMainMenus, visibleSubMenus, canSee, isAdmin]);

  const prefetchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const prefetchedAtRef = useRef<Map<string, number>>(new Map());

  // Intent-debounced prefetch (120ms) with 30s cooldown prevents mouse-sweep prefetch storms
  // from saturating Neon Postgres & Vercel serverless pools across all dynamic CRM routes.
  const handleIntentPrefetch = useCallback((href: string) => {
    if (!href || href === "#" || href === pathname) return;
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
    const lastPrefetched = prefetchedAtRef.current.get(href) ?? 0;
    if (Date.now() - lastPrefetched < 30_000) return;

    prefetchTimerRef.current = setTimeout(() => {
      prefetchTimerRef.current = null;
      prefetchedAtRef.current.set(href, Date.now());
      router.prefetch(href);
    }, 120);
  }, [pathname, router]);

  const handleCancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current);
    };
  }, []);

  const handleNavigate = useCallback((href: string) => {
    handleCancelPrefetch();
    setIsTabletSidebarOpen(false);
    setIsMobileMenuOpen(false);
    setIsSearchModalOpen(false);
    router.push(href);
  }, [router, setIsTabletSidebarOpen, setIsMobileMenuOpen, setIsSearchModalOpen, handleCancelPrefetch]);

  if (isLoading) {
    return (
      <aside className="hidden lg:flex h-screen w-54 flex-col bg-[#252728] shrink-0 z-30 border-r border-[#1C1C1D] animate-pulse select-none justify-between">
        {/* Top Section */}
        <div className="flex flex-col">
          {/* Workspace Switcher Header Skeleton */}
          <div className="p-3 border-b border-[#1C1C1D]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-6 h-6 rounded-md bg-[#3A3B3C]" />
                <div className="h-4 w-20 rounded bg-[#3A3B3C]" />
              </div>
              <div className="w-4 h-4 rounded bg-[#3A3B3C]" />
            </div>
          </div>

          {/* Quick Find Input Skeleton */}
          <div className="px-3 pt-3 pb-2">
            <div className="h-8 w-full bg-[#3A3B3C]/70 rounded-lg" />
          </div>

          {/* Navigation Links Skeleton */}
          <div className="px-2 py-1 space-y-1">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-7 w-full rounded-lg bg-[#3A3B3C]/50 flex items-center px-2.5 gap-2.5">
                <div className="w-4 h-4 rounded bg-[#4E4F50]/60 shrink-0" />
                <div className="h-3 w-20 rounded bg-[#4E4F50]/40" />
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Section Skeleton */}
        <div className="p-2 border-t border-[#1C1C1D]">
          <div className="h-7 w-full rounded-lg bg-[#3A3B3C]/50 flex items-center px-2.5 gap-2.5">
            <div className="w-4 h-4 rounded bg-[#4E4F50]/60 shrink-0" />
            <div className="h-3 w-16 rounded bg-[#4E4F50]/40" />
          </div>
        </div>
      </aside>
    );
  }

  // Sidebar content (Shared between Desktop permanent sidebar and Tablet drawer)
  const renderSidebarContent = (isDrawer = false) => {
    return (
      <div className="flex flex-col h-full justify-between select-none">
        {/* Top Section */}
        <div className="flex flex-col">
          {/* Workspace Switcher Header */}
          <div className="p-3 border-b border-[#1C1C1D]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-6 h-6 rounded-md bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white shrink-0 font-bold text-xs">
                  SB
                </div>
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      SB Interlab
                    </span>
                    <span className="text-xs font-mono px-1.5 py-0.2 rounded bg-[#3A3B3C] text-slate-300 font-medium">
                      CRM
                    </span>
                  </div>
                </div>
              </div>
              
              {isDrawer ? (
                <button
                  onClick={() => setIsTabletSidebarOpen(false)}
                  className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C] transition-colors"
                  title="Close sidebar"
                >
                  <XIcon className="w-4 h-4" />
                </button>
              ) : (
                <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
            </div>
          </div>

          {/* Quick Find Trigger -> Opens Global Search Modal */}
          <div className="px-3 pt-3 pb-2">
            <button
              type="button"
              onClick={() => {
                if (isDrawer) setIsTabletSidebarOpen(false);
                setIsSearchModalOpen(true);
              }}
              onMouseEnter={() => void loadGlobalSearchModal()}
              onFocus={() => void loadGlobalSearchModal()}
              className="w-full flex items-center justify-between bg-[#3A3B3C] border border-transparent hover:border-[#4E4F50] focus-visible:border-[#C7F33C] rounded-lg px-2.5 py-1.5 transition-colors gap-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer outline-none"
              title="Global Search (Cmd+F / Ctrl+F)"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">Find</span>
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#4E4F50] text-slate-300 shrink-0">
                ⌘F
              </span>
            </button>
          </div>

          {/* Navigation Links */}
          <div className="flex-1 overflow-y-auto px-2 py-1 space-y-0.5 max-h-[calc(100vh-200px)] hide-scrollbar">
            {/* Direct Tools */}
            {directMenuItems.map((item) => {
              const Icon = item.iconName ? IconMap[item.iconName] || LayoutDashboard : LayoutDashboard;
              const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));

              return (
                <Link
                  key={item.key}
                  href={item.href}
                  onMouseEnter={() => handleIntentPrefetch(item.href)}
                  onMouseLeave={handleCancelPrefetch}
                  onFocus={() => handleIntentPrefetch(item.href)}
                  onBlur={handleCancelPrefetch}
                  onClick={() => {
                    if (isDrawer) setIsTabletSidebarOpen(false);
                  }}
                  className={`
                    group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors
                    ${isActive 
                      ? "bg-[#3A3B3C] text-slate-100" 
                      : "text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]/50"}
                  `}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 transition-colors ${isActive ? "text-[#C7F33C]" : "text-slate-400 group-hover:text-slate-200"}`} />
                    <span className="truncate">{item.label}</span>
                  </div>
                  {isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0" />
                  )}
                </Link>
              );
            })}

            {/* Admin / System Settings Section (Direct, No expand/collapse) */}
            {systemMenuItems.length > 0 && (
              <div className="pt-2">
                <div className="my-1 border-t border-[#1C1C1D]" />
                <div className="space-y-0.5">
                  {systemMenuItems.map((sub) => {
                    const SubIcon = sub.iconName ? IconMap[sub.iconName] || Settings : Settings;
                    const isSubActive = pathname === sub.href || (sub.href !== "/" && pathname.startsWith(`${sub.href}/`));

                    return (
                      <Link
                        key={sub.key}
                        href={sub.href}
                        onMouseEnter={() => handleIntentPrefetch(sub.href)}
                        onMouseLeave={handleCancelPrefetch}
                        onFocus={() => handleIntentPrefetch(sub.href)}
                        onBlur={handleCancelPrefetch}
                        onClick={() => {
                          if (isDrawer) setIsTabletSidebarOpen(false);
                        }}
                        className={`
                          group flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors
                          ${isSubActive 
                            ? "bg-[#3A3B3C] text-slate-100" 
                            : "text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]/50"}
                        `}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <SubIcon className={`w-4 h-4 shrink-0 transition-colors ${isSubActive ? "text-[#C7F33C]" : "text-slate-400 group-hover:text-slate-200"}`} />
                          <span className="truncate">{sub.label}</span>
                        </div>
                        {isSubActive && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0" />
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Section: Support & User Profile */}
        <div className="p-2 border-t border-[#1C1C1D] flex flex-col gap-1">
          {/* Support Link */}
          <button
            onClick={() => {
              // Quick action or route
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 hover:bg-[#3A3B3C]/50 transition-colors"
          >
            <Headphones className="w-4 h-4 text-slate-400 shrink-0" />
            <span>Support</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* ============================================================ */}
      {/* 1. DESKTOP PERMANENT SIDEBAR (>= 1024px)                     */}
      {/* ============================================================ */}
      <aside className="hidden lg:flex h-screen w-54 flex-col bg-[#252728] shrink-0 z-30 border-r border-[#1C1C1D]">
        {renderSidebarContent(false)}
      </aside>

      {/* ============================================================ */}
      {/* 2. TABLET SLIDE-OUT DRAWER (768px - 1023px, or lg:hidden)   */}
      {/* ============================================================ */}
      <SlideOverPanel
        isOpen={isTabletSidebarOpen}
        onClose={() => setIsTabletSidebarOpen(false)}
        side="left"
        hideHeader
        noBodyPadding
        disableSwipe
        ariaLabel="Navigation sidebar"
      >
        {renderSidebarContent(true)}
      </SlideOverPanel>

      {/* ============================================================ */}
      {/* 3. FLOATING BOTTOM PILL & COLUMN NAVIGATION (< 1280px - xl:hidden) */}
      {/* ============================================================ */}
      <div className={`xl:hidden fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[98vw] flex items-center gap-2 select-none ${
        !columnNavConfig ? "md:hidden" : ""
      }`}>
        {/* Left Floating Button: Previous Column */}
        {columnNavConfig && (
          <button
            type="button"
            disabled={!columnNavConfig.hasPrev}
            onClick={columnNavConfig.onPrev}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shrink-0 select-none ${
              columnNavConfig.hasPrev
                ? "bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 hover:text-white active:scale-95 cursor-pointer shadow-none"
                : "bg-[#252728] border border-[#3A3B3C] text-slate-600 opacity-40 cursor-not-allowed"
            }`}
            title="Previous Column"
            aria-label="Previous Column"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {/* Mobile Central Pill (md:hidden) */}
        <div 
          ref={mobileSearchContainerRef}
          className="md:hidden flex items-center bg-[#3A3B3C] border border-[#4E4F50] rounded-full px-4 py-2 gap-3.5 select-none transition-all duration-300"
        >
          {/* Left: Find button / Animated Search Input */}
          {isMobileSearchExpanded && pageSearchConfig ? (
            <div className="flex items-center bg-[#252728] border border-[#C7F33C] rounded-full py-1 pl-2.5 pr-1.5 gap-1.5 w-44 sm:w-52 transition-all duration-200 ease-out">
              <Search className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
              <input
                ref={mobileSearchInputRef}
                type="text"
                value={mobileSearchTerm}
                onChange={(e) => handleMobileSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    handleMobileClearAndClose();
                  }
                }}
                placeholder={pageSearchConfig.placeholder || "Search"}
                className="flex-1 bg-transparent border-none outline-none text-[16px] text-slate-100 placeholder:text-slate-400 min-w-0"
              />
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleMobileClearAndClose();
                }}
                onClick={handleMobileClearAndClose}
                className="text-xs font-medium text-slate-400 hover:text-slate-100 active:text-white px-2 py-0.5 rounded-full hover:bg-[#3A3B3C] transition-colors shrink-0 cursor-pointer"
                title="Clear search"
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (isManageModalOpen) setIsManageModalOpen(false);
                if (isMobileMenuOpen) setIsMobileMenuOpen(false);
                if (pageSearchConfig) {
                  if (pageSearchConfig.onOpen) pageSearchConfig.onOpen();
                  else setIsMobileSearchExpanded(true);
                } else {
                  setIsSearchModalOpen(true);
                }
              }}
              className={`flex items-center gap-1.5 text-xs font-medium transition-colors ${
                pageSearchConfig?.query ? "text-[#C7F33C]" : "text-slate-200 hover:text-white"
              }`}
            >
              {pageSearchConfig?.isOpen ? <XIcon className="h-4 w-4 text-[#C7F33C]" /> : <Search className={`w-3.5 h-3.5 ${pageSearchConfig?.query ? "text-[#C7F33C]" : "text-slate-300"}`} />}
              <span className="max-w-[80px] truncate">
                {pageSearchConfig?.isOpen ? "Close" : pageSearchConfig?.query ? pageSearchConfig.query : "Find"}
              </span>
              {pageSearchConfig?.query && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C]" />
              )}
            </button>
          )}

          {/* Middle: Manage button (if page has manage content) */}
          {pageManageContent && (
            <>
              <div className="h-3.5 w-px bg-[#4E4F50]" />
              <button
                id="mobile-manage-filter-btn"
                onClick={() => {
                  if (!isManageModalOpen) {
                    setIsMobileMenuOpen(false);
                    setIsMobileSearchExpanded(false);
                  }
                  setIsManageModalOpen(!isManageModalOpen);
                }}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-white transition-colors relative cursor-pointer"
                aria-label={isManageModalOpen ? "Close Manage and Filters" : "Manage and Filters"}
                title={isManageModalOpen ? "Close Manage" : "Manage and Filters"}
              >
                {isManageModalOpen ? (
                  <XIcon className="w-4 h-4 text-slate-100" />
                ) : (
                  <>
                    <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
                    {hasActiveFilters && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] absolute -top-0.5 -right-1" />
                    )}
                  </>
                )}
              </button>
            </>
          )}

          {/* Divider */}
          <div className="h-3.5 w-px bg-[#4E4F50]" />

          {/* Right: Menu / Close toggle */}
          <button
            onClick={() => {
              if (!isMobileMenuOpen) {
                setIsManageModalOpen(false);
              }
              setIsMobileMenuOpen(!isMobileMenuOpen);
            }}
            className="flex items-center justify-center text-slate-200 hover:text-white transition-colors"
            title={isMobileMenuOpen ? "Close Menu" : "Open Menu"}
          >
            {isMobileMenuOpen ? (
              <XIcon className="w-4 h-4 text-slate-100" />
            ) : (
              <MenuIcon className="w-4 h-4 text-slate-100" />
            )}
          </button>
        </div>

        {/* Tablet Central Pill: Active Column Indicator (hidden md:flex xl:hidden) */}
        {columnNavConfig && (
          <div className="hidden md:flex items-center bg-[#3A3B3C] border border-[#4E4F50] rounded-full px-4 py-2 gap-2 text-xs font-semibold text-slate-200 transition-all duration-200">
            <span className="text-[#C7F33C]">{columnNavConfig.currentTitle}</span>
            <span className="text-slate-400 font-normal">
              ({(columnNavConfig.currentIndex ?? 0) + 1}/{columnNavConfig.totalColumns})
            </span>
          </div>
        )}

        {/* Right Floating Button: Next Column */}
        {columnNavConfig && (
          <button
            type="button"
            disabled={!columnNavConfig.hasNext}
            onClick={columnNavConfig.onNext}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-all shrink-0 select-none ${
              columnNavConfig.hasNext
                ? "bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 hover:text-white active:scale-95 cursor-pointer shadow-none"
                : "bg-[#252728] border border-[#3A3B3C] text-slate-600 opacity-40 cursor-not-allowed"
            }`}
            title="Next Column"
            aria-label="Next Column"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* ============================================================ */}
      {/* 4. MOBILE MENU DRAWER SHEET (< 768px - md:hidden)           */}
      {/* ============================================================ */}
      <SlideOverPanel
        isOpen={isMobileMenuOpen}
        onClose={() => setIsMobileMenuOpen(false)}
        size="compact"
        ariaLabel="Navigation Menu"
        title={
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white font-bold text-xs">
              SB
            </div>
            <span className="font-semibold text-slate-100 text-base">
              SB Interlab CRM
            </span>
          </div>
        }
      >
        <div className="flex flex-col space-y-1 pb-16">
          {allSearchableItems.map((item) => {
            const Icon = item.iconName ? IconMap[item.iconName] || LayoutDashboard : LayoutDashboard;
            const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));

            return (
              <Link
                key={item.key}
                href={item.href}
                onMouseEnter={() => handleIntentPrefetch(item.href)}
                onMouseLeave={handleCancelPrefetch}
                onFocus={() => handleIntentPrefetch(item.href)}
                onBlur={handleCancelPrefetch}
                onClick={() => setIsMobileMenuOpen(false)}
                className={`
                  flex items-center justify-between px-3.5 py-3 rounded-xl transition-colors
                  ${isActive 
                    ? "bg-[#3A3B3C] text-slate-100" 
                    : "text-slate-300 hover:bg-[#3A3B3C]/50"}
                `}
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-5 h-5 ${isActive ? "text-[#C7F33C]" : "text-slate-400"}`} />
                  <div className="flex flex-col">
                    <span className="font-medium text-xs text-slate-100">{item.label}</span>
                    {item.parentLabel && (
                      <span className="text-xs text-slate-400">{item.parentLabel}</span>
                    )}
                  </div>
                </div>
                {isActive && (
                  <span className="w-2 h-2 rounded-full bg-[#C7F33C]" />
                )}
              </Link>
            );
          })}
        </div>
      </SlideOverPanel>

      {/* ============================================================ */}
      {/* 5. GLOBAL SEARCH MODAL (Lazy-loaded, All Viewports)          */}
      {/* ============================================================ */}
      {hasOpenedSearchModal && (
        <GlobalSearchModal
          isOpen={isSearchModalOpen}
          onClose={() => setIsSearchModalOpen(false)}
          pages={allSearchableItems}
          onNavigate={handleNavigate}
          onIntentPrefetch={handleIntentPrefetch}
          onCancelPrefetch={handleCancelPrefetch}
        />
      )}

      {/* ============================================================ */}
      {/* 6. STANDARDIZED MANAGE MODAL (< 768px - md:hidden)          */}
      {/* ============================================================ */}
      <SlideOverPanel
        isOpen={Boolean(isManageModalOpen && pageManageContent)}
        onClose={() => setIsManageModalOpen(false)}
        size="compact"
        ariaLabel="Manage and Filters"
        title={
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#C7F33C]" />
            <span className="font-semibold text-slate-100 text-base">
              Manage &amp; Filters
            </span>
          </div>
        }
      >
        <div className="flex flex-col gap-4 pb-16">
          {pageManageContent}
        </div>
      </SlideOverPanel>
    </>
  );
}
