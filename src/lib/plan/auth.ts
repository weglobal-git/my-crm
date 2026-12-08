import "server-only";

import { resolveAccessContext, type AccessContext } from "@/lib/access/access-context";

export function isPlanAdminRole(role?: string | null): boolean {
  return role === "ADMIN";
}

export async function requirePlanAdmin(): Promise<AccessContext> {
  const ctx = await resolveAccessContext();
  if (!isPlanAdminRole(ctx.role)) {
    throw new Error("Forbidden: Admin access required");
  }
  return ctx;
}
