"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useSession } from "next-auth/react";
import { getUserVisibleMenuKeys, getDbMenus } from "@/lib/actions/permission";
import { MenuDefinition, MENU_REGISTRY } from "@/lib/menu-registry";

interface PermissionContextType {
  canSee: (menuKey: string) => boolean;
  visibleMainMenus: MenuDefinition[];
  visibleSubMenus: (mainMenuKey?: string) => MenuDefinition[];
  visibleRightMenus: (subKey: string) => MenuDefinition[];
  isAdmin: boolean;
  isLoading: boolean;
  activeMainMenu: string | null;
  setActiveMainMenu: (key: string) => void;
}

const PermissionContext = createContext<PermissionContextType | undefined>(undefined);

const PERMISSION_STORAGE_PREFIX = "crm_perm_v2_";

interface StoredPermissionData {
  menus: MenuDefinition[];
  keys: string[];
}

function getStoredPermissions(userId?: string | null): StoredPermissionData | null {
  if (typeof window === "undefined") return null;
  try {
    // 1. Try userId-specific persistent cache
    if (userId) {
      const raw = localStorage.getItem(`${PERMISSION_STORAGE_PREFIX}${userId}`) || sessionStorage.getItem(`${PERMISSION_STORAGE_PREFIX}${userId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.menus) && Array.isArray(parsed?.keys) && parsed.menus.length > 0) {
          return parsed;
        }
      }
    }
    // 2. Instant Fallback: use last known permissions across tabs/reloads (0ms Sidebar Paint before session resolves)
    const lastRaw = localStorage.getItem(`${PERMISSION_STORAGE_PREFIX}last`) || sessionStorage.getItem(`${PERMISSION_STORAGE_PREFIX}last`);
    if (lastRaw) {
      const parsed = JSON.parse(lastRaw);
      if (Array.isArray(parsed?.menus) && Array.isArray(parsed?.keys) && parsed.menus.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage parse errors
  }
  return null;
}

function saveStoredPermissions(userId: string, menus: MenuDefinition[], keys: string[]) {
  if (typeof window === "undefined" || !userId) return;
  try {
    const payload = JSON.stringify({ menus, keys });
    localStorage.setItem(`${PERMISSION_STORAGE_PREFIX}${userId}`, payload);
    localStorage.setItem(`${PERMISSION_STORAGE_PREFIX}last`, payload);
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeMenusWithRegistry(menus: MenuDefinition[]): MenuDefinition[] {
  const byKey = new Map<string, MenuDefinition>();
  for (const m of menus) {
    const reg = MENU_REGISTRY.find((r) => r.key === m.key);
    byKey.set(m.key, {
      ...m,
      href: m.href || reg?.href,
      iconName: m.iconName || reg?.iconName,
      parentKey: m.parentKey || reg?.parentKey,
    });
  }
  for (const reg of MENU_REGISTRY) {
    if (!byKey.has(reg.key)) {
      byKey.set(reg.key, reg);
    }
  }
  return Array.from(byKey.values());
}

function expandSaleDealVisibleKeys(keys: Iterable<string>, menus: MenuDefinition[]): Set<string> {
  const set = new Set<string>(keys);
  if (set.has("pipeline.information")) {
    set.add("product");
    const productMenu = menus.find((m) => m.key === "product") || MENU_REGISTRY.find((m) => m.key === "product");
    if (productMenu?.parentKey) {
      set.add(productMenu.parentKey);
    }
  }
  return set;
}

export function PermissionProvider({ 
  children,
  initialVisibleKeys = [],
  initialDbMenus = MENU_REGISTRY,
  initialSessionUserId = null,
}: { 
  children: React.ReactNode;
  initialVisibleKeys?: string[];
  initialDbMenus?: MenuDefinition[];
  initialSessionUserId?: string | null;
}) {
  const { data: session, status } = useSession();
  const sessionUserId = session?.user?.id ?? null;
  const isAdmin = session?.user?.role === "ADMIN";

  const [dbMenus, setDbMenus] = useState<MenuDefinition[]>(() => normalizeMenusWithRegistry(initialDbMenus));

  // Initialize from server-passed keys to guarantee 100% hydration match between SSR and client
  const [visibleKeys, setVisibleKeys] = useState<Set<string>>(() => {
    const normalizedMenus = normalizeMenusWithRegistry(initialDbMenus);
    if (initialVisibleKeys.length > 0) return expandSaleDealVisibleKeys(initialVisibleKeys, normalizedMenus);
    if (isAdmin) return new Set(normalizedMenus.map((m) => m.key));
    return new Set<string>();
  });

  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (initialVisibleKeys.length > 0 || initialSessionUserId) return false;
    return status === "loading";
  });

  const [activeMainMenu, setActiveMainMenu] = useState<string | null>(null);
  // Track which user+role was already hydrated from SSR so mount doesn't fire 2 redundant Server Actions
  const syncedSignatureRef = useRef<string | null>(
    initialSessionUserId ? `${initialSessionUserId}:${isAdmin ? "ADMIN" : "USER"}` : null
  );

  // 2. Sync DB menus and permissions only when missing SSR hydration or when user/role changes
  useEffect(() => {
    if (status === "loading") return;

    if (status === "authenticated" && sessionUserId) {
      const signature = `${sessionUserId}:${isAdmin ? "ADMIN" : "USER"}`;
      if (syncedSignatureRef.current === signature) {
        saveStoredPermissions(sessionUserId, dbMenus, Array.from(visibleKeys));
        setIsLoading(false);
        return;
      }

      const currentUserId = sessionUserId;
      let cancelled = false;

      Promise.all([
        getDbMenus(),
        isAdmin ? Promise.resolve(null) : getUserVisibleMenuKeys(currentUserId),
      ])
        .then(([menus, keys]) => {
          if (cancelled) return;
          const mappedMenus: MenuDefinition[] = normalizeMenusWithRegistry(
            menus.map((m: { key: string; label: string; level: number; parentKey: string | null; icon: string | null; href: string | null; sortOrder: number }) => ({
              key: m.key,
              label: m.label,
              level: m.level as 1 | 2 | 3,
              parentKey: m.parentKey || undefined,
              iconName: m.icon || undefined,
              href: m.href || undefined,
              sortOrder: m.sortOrder,
            }))
          );

          const expandedSet = isAdmin
            ? new Set(mappedMenus.map((m) => m.key))
            : expandSaleDealVisibleKeys(keys || [], mappedMenus);
          const resolvedKeys = Array.from(expandedSet);

          syncedSignatureRef.current = signature;
          setDbMenus(mappedMenus);
          setVisibleKeys(expandedSet);
          setIsLoading(false);
          saveStoredPermissions(currentUserId, mappedMenus, resolvedKeys);
        })
        .catch((err) => {
          console.error("[PermissionProvider] Error syncing permissions:", err);
          if (!cancelled) setIsLoading(false);
        });

      return () => {
        cancelled = true;
      };
    } else {
      syncedSignatureRef.current = null;
      setDbMenus([]);
      setVisibleKeys(new Set());
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionUserId, status, isAdmin]);

  const canSee = useCallback(
    (menuKey: string) =>
      visibleKeys.has(menuKey) ||
      (menuKey === "product" && visibleKeys.has("pipeline.information")),
    [visibleKeys]
  );

  const visibleMainMenus = useMemo(() => {
    return dbMenus
      .filter(m => m.level === 1 && (isAdmin || dbMenus.some(sub => sub.level === 2 && sub.parentKey === m.key && canSee(sub.key))))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [dbMenus, isAdmin, canSee]);

  const visibleSubMenus = useCallback((mainMenuKey?: string) => {
    const keyToUse = mainMenuKey || activeMainMenu;
    // We only show sub-menus that are allowed AND belong to the active (or specified) main menu
    return dbMenus
      .filter(m => m.level === 2 && canSee(m.key) && m.parentKey === keyToUse)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [dbMenus, canSee, activeMainMenu]);

  const visibleRightMenus = useCallback((subKey: string) => {
    return dbMenus
      .filter(m => m.level === 3 && m.parentKey === subKey && canSee(m.key))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [dbMenus, canSee]);

  const contextValue = useMemo(() => ({ 
    canSee, 
    visibleMainMenus, 
    visibleSubMenus, 
    visibleRightMenus, 
    isAdmin, 
    isLoading,
    activeMainMenu,
    setActiveMainMenu
  }), [canSee, visibleMainMenus, visibleSubMenus, visibleRightMenus, isAdmin, isLoading, activeMainMenu]);

  return (
    <PermissionContext.Provider value={contextValue}>
      {children}
    </PermissionContext.Provider>
  );
}

export function usePermissions() {
  const context = useContext(PermissionContext);
  if (context === undefined) {
    throw new Error("usePermissions must be used within a PermissionProvider");
  }
  return context;
}
