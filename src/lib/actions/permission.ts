"use server";

import prisma from "@/lib/prisma";
import { MENU_REGISTRY } from "../menu-registry";
import { revalidatePath } from "next/cache";
import { invalidatePipelineRecipientCache } from "@/lib/pipeline-security";

export async function syncMenuRegistry(shouldRevalidate: boolean = true) {
  // Sync the hardcoded MENU_REGISTRY with the database
  const existingMenus = await prisma.menuItem.findMany();
  const existingKeys = new Set<string>(existingMenus.map((m: { key: string }) => m.key));

  for (const menu of MENU_REGISTRY) {
    if (existingKeys.has(menu.key)) {
      // Update existing, but DO NOT overwrite parentKey and sortOrder for Level 2 menus
      // because they are now controlled by the Drag-and-Drop UI in the database.
      const existingItem = existingMenus.find((m: { key: string }) => m.key === menu.key);
      const isLevel2 = menu.level === 2;
      
      await prisma.menuItem.update({
        where: { key: menu.key },
        data: {
          label: menu.label,
          level: menu.level,
          icon: menu.iconName,
          href: menu.href,
          description: menu.description ?? null,
          isLocked: menu.isLocked ?? false,
          parentKey: isLevel2 && existingItem?.parentKey ? existingItem.parentKey : menu.parentKey,
          sortOrder: isLevel2 ? existingItem!.sortOrder : menu.sortOrder,
        },
      });
    } else {
      // Create new
      await prisma.menuItem.create({
        data: {
          key: menu.key,
          label: menu.label,
          level: menu.level,
          parentKey: menu.parentKey,
          icon: menu.iconName,
          href: menu.href,
          description: menu.description ?? null,
          sortOrder: menu.sortOrder,
          isLocked: menu.isLocked ?? false,
        },
      });
    }
  }

  // Delete items from DB that are not in MENU_REGISTRY anymore
  const currentRegistryKeys = new Set<string>(MENU_REGISTRY.map((m: { key: string }) => m.key));
  const keysToDelete = Array.from(existingKeys).filter((key: string) => !currentRegistryKeys.has(key));
  if (keysToDelete.length > 0) {
    await prisma.menuItem.deleteMany({
      where: { key: { in: keysToDelete } }
    });
  }

  // Synchronize permissions for locked menus:
  // Any child menu that is locked MUST mirror its parent's visibility across all departments
  const lockedMenus = await prisma.menuItem.findMany({
    where: { level: 3, isLocked: true }
  });

  for (const lockedMenu of lockedMenus) {
    if (!lockedMenu.parentKey) continue;
    const parent = await prisma.menuItem.findUnique({ where: { key: lockedMenu.parentKey } });
    if (!parent) continue;

    const parentPermissions = await prisma.departmentMenuPermission.findMany({
      where: { menuItemId: parent.id }
    });

    for (const p of parentPermissions) {
      await prisma.departmentMenuPermission.upsert({
        where: {
          departmentId_menuItemId: {
            departmentId: p.departmentId,
            menuItemId: lockedMenu.id
          }
        },
        update: { visible: p.visible },
        create: {
          departmentId: p.departmentId,
          menuItemId: lockedMenu.id,
          visible: p.visible
        }
      });
    }
  }

  // Ensure any department with Sale Deal (pipeline.information) permission also has Product (product) enabled
  await syncSaleDealProductPermissions();
  await invalidatePermissionCache();

  if (shouldRevalidate) {
    try {
      revalidatePath("/", "layout");
    } catch {
      // Ignore if called during render
    }
  }
  return { success: true };
}

async function syncSaleDealProductPermissions() {
  const [saleDealMenu, productMenu] = await Promise.all([
    prisma.menuItem.findUnique({ where: { key: "pipeline.information" } }),
    prisma.menuItem.findUnique({ where: { key: "product" } }),
  ]);

  if (!saleDealMenu || !productMenu) return;

  const parentMainMenu = productMenu.parentKey
    ? await prisma.menuItem.findUnique({ where: { key: productMenu.parentKey } })
    : null;

  const saleDealPerms = await prisma.departmentMenuPermission.findMany({
    where: {
      menuItemId: saleDealMenu.id,
      visible: true,
    },
  });

  for (const perm of saleDealPerms) {
    await prisma.departmentMenuPermission.upsert({
      where: {
        departmentId_menuItemId: {
          departmentId: perm.departmentId,
          menuItemId: productMenu.id,
        },
      },
      update: { visible: true },
      create: {
        departmentId: perm.departmentId,
        menuItemId: productMenu.id,
        visible: true,
      },
    });

    if (parentMainMenu) {
      await prisma.departmentMenuPermission.upsert({
        where: {
          departmentId_menuItemId: {
            departmentId: perm.departmentId,
            menuItemId: parentMainMenu.id,
          },
        },
        update: { visible: true },
        create: {
          departmentId: perm.departmentId,
          menuItemId: parentMainMenu.id,
          visible: true,
        },
      });
    }
  }
}

export async function getPermissionMatrix() {
  const existingMenus = await prisma.menuItem.findMany();
  const existingKeys = new Set(existingMenus.map((m) => m.key));
  const missingRegistryItems = MENU_REGISTRY.filter((m) => !existingKeys.has(m.key));

  if (missingRegistryItems.length > 0) {
    await syncMenuRegistry(false);
  } else {
    await syncSaleDealProductPermissions();
  }

  const departments = await prisma.department.findMany({
    include: {
      permissions: {
        include: { menuItem: true },
      },
    },
    orderBy: { name: 'asc' }
  });

  const menus = await prisma.menuItem.findMany({
    orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }]
  });

  return { departments, menus };
}

export async function updatePermission(departmentId: string, menuItemId: string, visible: boolean) {
  // 1. Update the target permission
  await prisma.departmentMenuPermission.upsert({
    where: {
      departmentId_menuItemId: {
        departmentId,
        menuItemId,
      },
    },
    update: { visible },
    create: {
      departmentId,
      menuItemId,
      visible,
    },
  });

  // 2. Auto subset logic
  const targetMenu = await prisma.menuItem.findUnique({ where: { id: menuItemId } });
  if (!targetMenu) return { success: true };

  const allMenus = await prisma.menuItem.findMany();
  type MenuItemRecord = { id: string; key: string; parentKey: string | null; label: string; level: number; sortOrder: number; icon: string | null; href: string | null };
  const menuMap = new Map<string, MenuItemRecord>(allMenus.map((m: MenuItemRecord) => [m.key, m]));

  if (visible) {
    // If checking a child, we MUST check its parent (and grandparent)
    let currentParentKey = targetMenu.parentKey;
    while (currentParentKey) {
      const parentMenu = menuMap.get(currentParentKey);
      if (parentMenu) {
        await prisma.departmentMenuPermission.upsert({
          where: { departmentId_menuItemId: { departmentId, menuItemId: parentMenu.id } },
          update: { visible: true },
          create: { departmentId, menuItemId: parentMenu.id, visible: true },
        });
        currentParentKey = parentMenu.parentKey;
      } else {
        break;
      }
    }

    // If enabling Sale Deal (pipeline.information), also enable Product (product) and its parent
    if (targetMenu.key === "pipeline.information") {
      const productMenu = menuMap.get("product");
      if (productMenu) {
        await prisma.departmentMenuPermission.upsert({
          where: { departmentId_menuItemId: { departmentId, menuItemId: productMenu.id } },
          update: { visible: true },
          create: { departmentId, menuItemId: productMenu.id, visible: true },
        });
        if (productMenu.parentKey) {
          const productParent = menuMap.get(productMenu.parentKey);
          if (productParent) {
            await prisma.departmentMenuPermission.upsert({
              where: { departmentId_menuItemId: { departmentId, menuItemId: productParent.id } },
              update: { visible: true },
              create: { departmentId, menuItemId: productParent.id, visible: true },
            });
          }
        }
      }
    }
  } else {
    // If unchecking a parent, we MUST uncheck all its children
    const keysToUncheck = new Set<string>();
    
    // Recursive function to find all children
    const findChildren = (parentKey: string) => {
      allMenus.forEach((m: { id: string; key: string; parentKey: string | null }) => {
        if (m.parentKey === parentKey) {
          keysToUncheck.add(m.id);
          findChildren(m.key); // search deeper
        }
      });
    };
    
    findChildren(targetMenu.key);

    if (keysToUncheck.size > 0) {
      await prisma.departmentMenuPermission.updateMany({
        where: {
          departmentId,
          menuItemId: { in: Array.from(keysToUncheck) }
        },
        data: { visible: false }
      });
    }
  }

  await invalidatePermissionCache();
  return { success: true };
}

type DbMenuItem = {
  id: string;
  key: string;
  label: string;
  level: number;
  parentKey: string | null;
  icon: string | null;
  href: string | null;
  description: string | null;
  sortOrder: number;
  isLocked: boolean;
  createdAt: Date;
  updatedAt: Date;
};

let cachedDbMenus: DbMenuItem[] | null = null;
let lastDbMenusFetch = 0;
const DB_MENUS_CACHE_TTL = 5 * 60 * 1000; // 5-minute memory cache

const userVisibleKeysCache = new Map<string, { keys: string[]; expires: number }>();
const USER_VISIBLE_KEYS_TTL = 60 * 1000; // 60-second memory cache

export async function invalidatePermissionCache() {
  cachedDbMenus = null;
  lastDbMenusFetch = 0;
  userVisibleKeysCache.clear();
  invalidatePipelineRecipientCache();
}

export async function getUserVisibleMenuKeys(userId: string): Promise<string[]> {
  const now = Date.now();
  const cached = userVisibleKeysCache.get(userId);
  if (cached && cached.expires > now) {
    return cached.keys;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      departments: {
        select: { id: true }
      }
    }
  });

  if (!user) return [];

  // If Admin, they see everything
  if (user.role === "ADMIN") {
    const adminKeys = MENU_REGISTRY.map(m => m.key);
    userVisibleKeysCache.set(userId, { keys: adminKeys, expires: now + USER_VISIBLE_KEYS_TTL });
    return adminKeys;
  }

  if (user.departments.length === 0) {
    userVisibleKeysCache.set(userId, { keys: [], expires: now + USER_VISIBLE_KEYS_TTL });
    return []; // No department assigned
  }

  // Get permissions for all user's departments
  const permissions = await prisma.departmentMenuPermission.findMany({
    where: {
      departmentId: { in: user.departments.map((d: { id: string }) => d.id) },
      visible: true
    },
    select: {
      menuItem: {
        select: { key: true }
      }
    }
  });

  // A user can see a menu if ANY of their departments has it visible
  const visibleKeys = new Set<string>(permissions.map((p: { menuItem: { key: string } }) => p.menuItem.key));

  // If a parent sub-menu is visible, any of its children that are isLocked MUST be visible
  const allMenus = await prisma.menuItem.findMany({
    select: {
      level: true,
      isLocked: true,
      parentKey: true,
      key: true
    }
  });
  allMenus.forEach((m: { level: number; isLocked: boolean; parentKey: string | null; key: string }) => {
    if (m.level === 3 && m.isLocked && m.parentKey) {
      if (visibleKeys.has(m.parentKey)) {
        visibleKeys.add(m.key);
      }
    }
  });

  // Departments with Sale Deal (pipeline.information) permission automatically get Product access
  if (visibleKeys.has("pipeline.information")) {
    visibleKeys.add("product");
    const productMenu = allMenus.find((m) => m.key === "product") || MENU_REGISTRY.find((m) => m.key === "product");
    if (productMenu?.parentKey) {
      visibleKeys.add(productMenu.parentKey);
    }
  }

  // Ensure any visible level-2 menu also marks its parent level-1 menu key as visible
  allMenus.forEach((m: { level: number; parentKey: string | null; key: string }) => {
    if (m.level === 2 && m.parentKey && visibleKeys.has(m.key)) {
      visibleKeys.add(m.parentKey);
    }
  });

  const result = Array.from(visibleKeys);
  userVisibleKeysCache.set(userId, { keys: result, expires: now + USER_VISIBLE_KEYS_TTL });
  return result;
}

export async function updateMenuStructure(menuId: string, newParentKey: string, newSortOrder: number) {
  await invalidatePermissionCache();
  await prisma.menuItem.update({
    where: { id: menuId },
    data: {
      parentKey: newParentKey,
      sortOrder: newSortOrder,
    },
  });
  return { success: true };
}

export async function getDbMenus() {
  const now = Date.now();
  if (cachedDbMenus && now - lastDbMenusFetch < DB_MENUS_CACHE_TTL) {
    return cachedDbMenus;
  }

  try {
    let menus = await prisma.menuItem.findMany({
      orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }]
    });

    // Auto-sync if any MENU_REGISTRY item (e.g. product) is missing in database or missing href
    const existingByKey = new Map(menus.map((m) => [m.key, m]));
    const needsSync = MENU_REGISTRY.some((reg) => {
      const dbItem = existingByKey.get(reg.key);
      if (!dbItem) return true;
      if (reg.href && !dbItem.href) return true;
      return false;
    });

    if (needsSync) {
      await syncMenuRegistry(false);
      menus = await prisma.menuItem.findMany({
        orderBy: [{ level: 'asc' }, { sortOrder: 'asc' }]
      });
    }

    cachedDbMenus = menus;
    lastDbMenusFetch = now;
    return menus;
  } catch (err) {
    console.error("[getDbMenus] Error:", err);
    return cachedDbMenus || [];
  }
}

export async function createMainMenu(label: string, icon: string) {
  // Find highest sortOrder among level 1
  const existing = await prisma.menuItem.findMany({ where: { level: 1 } });
  const maxSort = existing.length > 0 ? Math.max(...existing.map((m: { sortOrder: number }) => m.sortOrder)) : 0;
  
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  
  const created = await prisma.menuItem.create({
    data: {
      key: `custom_${key}_${Date.now()}`,
      label,
      level: 1,
      icon,
      sortOrder: maxSort + 1,
    }
  });
  return { success: true, menu: created };
}

export async function updateMenuDetails(id: string, label: string, icon: string, description?: string) {
  await prisma.menuItem.update({
    where: { id },
    data: { label, icon, description }
  });
  return { success: true };
}

export async function deleteMainMenu(id: string) {
  const menu = await prisma.menuItem.findUnique({ where: { id } });
  if (!menu) return { success: false, error: "Menu not found" };
  
  // Check if sub-menus exist
  const subMenusCount = await prisma.menuItem.count({
    where: { parentKey: menu.key }
  });

  if (subMenusCount > 0) {
    return { success: false, error: "Cannot delete category: Please move or delete all sub-menus inside it first." };
  }
  
  // Delete permissions associated with it
  await prisma.departmentMenuPermission.deleteMany({
    where: { menuItemId: id }
  });
  
  await prisma.menuItem.delete({ where: { id } });
  return { success: true };
}

export async function updateMainMenuSortOrders(updates: {id: string, sortOrder: number}[]) {
  // Use a transaction to perform all updates safely
  await prisma.$transaction(
    updates.map(update => 
      prisma.menuItem.update({
        where: { id: update.id },
        data: { sortOrder: update.sortOrder }
      })
    )
  );
  return { success: true };
}

export async function batchUpdatePermissions(updates: { deptId: string, menuId: string, visible: boolean }[]) {
  if (!updates || updates.length === 0) return { success: true };
  
  await prisma.$transaction(
    updates.map(update => 
      prisma.departmentMenuPermission.upsert({
        where: { departmentId_menuItemId: { departmentId: update.deptId, menuItemId: update.menuId } },
        update: { visible: update.visible },
        create: { departmentId: update.deptId, menuItemId: update.menuId, visible: update.visible }
      })
    )
  );

  // Auto-sync locked children if a parent sub-menu (level 2) visibility changed
  const allMenus = await prisma.menuItem.findMany();
  const menuMap = new Map(allMenus.map(m => [m.id, m]));
  const menuByKey = new Map(allMenus.map(m => [m.key, m]));

  const lockedUpdates: { deptId: string; menuId: string; visible: boolean }[] = [];
  for (const update of updates) {
    const menu = menuMap.get(update.menuId);
    if (menu && menu.level === 2) {
      const lockedChildren = allMenus.filter(m => m.parentKey === menu.key && m.isLocked);
      for (const child of lockedChildren) {
        lockedUpdates.push({
          deptId: update.deptId,
          menuId: child.id,
          visible: update.visible,
        });
      }
    }

    // If Sale Deal (pipeline.information) is enabled for a department, also enable Product and its parent category
    if (menu && menu.key === "pipeline.information" && update.visible) {
      const productMenu = menuByKey.get("product");
      if (productMenu) {
        lockedUpdates.push({
          deptId: update.deptId,
          menuId: productMenu.id,
          visible: true,
        });
        if (productMenu.parentKey) {
          const parentMenu = menuByKey.get(productMenu.parentKey);
          if (parentMenu) {
            lockedUpdates.push({
              deptId: update.deptId,
              menuId: parentMenu.id,
              visible: true,
            });
          }
        }
      }
    }
  }

  if (lockedUpdates.length > 0) {
    await prisma.$transaction(
      lockedUpdates.map(u =>
        prisma.departmentMenuPermission.upsert({
          where: { departmentId_menuItemId: { departmentId: u.deptId, menuItemId: u.menuId } },
          update: { visible: u.visible },
          create: { departmentId: u.deptId, menuItemId: u.menuId, visible: u.visible }
        })
      )
    );
  }

  await invalidatePermissionCache();

  try {
    revalidatePath("/", "layout");
  } catch {
    // Ignore if during render
  }
  return { success: true };
}

export async function toggleMenuLock(menuId: string, isLocked: boolean) {
  // Update the menu item to be locked/unlocked
  await prisma.menuItem.update({
    where: { id: menuId },
    data: { isLocked }
  });

  const menu = await prisma.menuItem.findUnique({ where: { id: menuId } });
  if (menu && menu.parentKey) {
    const parent = await prisma.menuItem.findUnique({ where: { key: menu.parentKey } });
    if (parent) {
      if (isLocked) {
        // Enforce that all departments have this child menu match the parent menu's visibility
        const departments = await prisma.department.findMany({
          include: {
            permissions: { where: { menuItemId: parent.id } }
          }
        });

        const updates = departments.map((d) => {
          const parentPerm = d.permissions.find(p => p.menuItemId === parent.id);
          return {
            deptId: d.id,
            menuId: menuId,
            visible: parentPerm ? parentPerm.visible : false
          };
        });
        
        await batchUpdatePermissions(updates);
      }
    }
  }

  await invalidatePermissionCache();

  try {
    revalidatePath("/", "layout");
  } catch {
    // Ignore if during render
  }
  return { success: true };
}
