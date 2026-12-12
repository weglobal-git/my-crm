import "server-only";

import prisma from "@/lib/prisma";
import { resolveAccessContext, type AccessContext } from "@/lib/access/access-context";

const PLAN_ACCESS_CACHE_TTL_MS = 30_000;
const userPlanAccessCache = new Map<string, { expiresAt: number; allowed: boolean }>();

export function clearPlanAccessCache(userId?: string) {
  if (userId) userPlanAccessCache.delete(userId);
  else userPlanAccessCache.clear();
}

export function isPlanAdminRole(role?: string | null): boolean {
  return role === "ADMIN";
}

/**
 * Pure access helper: ADMIN always has access; non-admin users require
 * explicit `export_plan` department menu permission (e.g., Export / Sale dept).
 */
export function hasPlanWorkspaceAccess(args: {
  role?: string | null;
  hasExportPlanPermission: boolean;
}): boolean {
  if (args.role === "ADMIN") return true;
  if (args.role !== "MANAGEMENT" && args.role !== "GENERAL") return false;
  return args.hasExportPlanPermission;
}

export async function canUserAccessPlan(ctx: Pick<AccessContext, "userId" | "role">): Promise<boolean> {
  if (isPlanAdminRole(ctx.role)) return true;
  if (ctx.role !== "MANAGEMENT" && ctx.role !== "GENERAL") return false;

  const now = Date.now();
  const cached = userPlanAccessCache.get(ctx.userId);
  if (cached && cached.expiresAt > now) {
    return cached.allowed;
  }

  const perm = await prisma.departmentMenuPermission.findFirst({
    where: {
      visible: true,
      menuItem: { key: "export_plan" },
      department: { users: { some: { id: ctx.userId } } },
    },
    select: { id: true },
  });

  const allowed = Boolean(perm);
  userPlanAccessCache.set(ctx.userId, { expiresAt: now + PLAN_ACCESS_CACHE_TTL_MS, allowed });
  return allowed;
}

/**
 * Requires ADMIN or a department granted `export_plan` menu permission (e.g., Export/Sale).
 * Keeps function name `requirePlanAdmin` for backward compatibility across /api/plan/* routes.
 */
export async function requirePlanAdmin(): Promise<AccessContext> {
  const ctx = await resolveAccessContext();
  const allowed = await canUserAccessPlan(ctx);
  if (!allowed) {
    throw new Error("Forbidden: Export Plan access required");
  }
  return ctx;
}

/**
 * Strictly requires ADMIN role (used for sensitive system API key configuration).
 */
export async function requirePlanStrictAdmin(): Promise<AccessContext> {
  const ctx = await resolveAccessContext();
  if (!isPlanAdminRole(ctx.role)) {
    throw new Error("Forbidden: Admin access required");
  }
  return ctx;
}
