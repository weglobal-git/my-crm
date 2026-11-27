import 'server-only';

import { getUserVisibleMenuKeys } from '@/lib/actions/permission';

/**
 * Checks whether the actor has at least one of the specified menu permissions.
 * ADMIN users bypass menu permission checks.
 */
export async function hasAnyMenuPermission(
  userId: string,
  role: string | null | undefined,
  requiredKeys: readonly string[]
): Promise<boolean> {
  if (role === 'ADMIN') return true;
  if (!userId || requiredKeys.length === 0) return false;

  const visibleKeys = await getUserVisibleMenuKeys(userId);
  return requiredKeys.some((key) => visibleKeys.includes(key));
}

/**
 * Enforces that the actor has at least one of the specified menu permissions.
 * Throws Error('Forbidden') if denied.
 */
export async function requireAnyMenuPermission(
  userId: string,
  role: string | null | undefined,
  requiredKeys: readonly string[]
): Promise<void> {
  const allowed = await hasAnyMenuPermission(userId, role, requiredKeys);
  if (!allowed) {
    throw new Error('Forbidden');
  }
}
