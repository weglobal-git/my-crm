import "server-only";

import { revalidateTag, unstable_cache } from "next/cache";

/**
 * Centralized Next.js Data Cache tag registry for my-crm.
 * Adapted from the Instant-Load 3-tier caching standard:
 *   - Tier 1: React.cache() per-request deduplication
 *   - Tier 2: Cross-instance unstable_cache() for shared/authorized reference data
 *   - Tier 3: Centralized immediate tag invalidation ({ expire: 0 }) on every mutation
 */
export const CRM_CACHE_TAGS = {
  menus: "crm:menus",
  permissions: "crm:permissions",
  userPermissions: (userId: string) => `crm:user-perms:${userId}`,
  holidays: "crm:holidays",
  leaves: "crm:leaves",
  pipelineStages: "crm:pipeline-stages",
  pipelineStageTitles: "crm:pipeline-stage-titles",
  progressTemplates: "crm:progress-templates",
  usersDirectory: "crm:users-directory",
  productTaxonomy: "crm:product-taxonomy",
  productList: "crm:product-list",
  contactFacets: "crm:contact-facets",
  leaderboard: "crm:leaderboard",
  dashboardSales: "crm:dashboard-sales",
  exportPlanData: "crm:export-plan",
  exportMocStats: "crm:export-moc",
} as const;

/**
 * Executes a query through Next.js cross-instance Data Cache (`unstable_cache`)
 * while gracefully falling back to direct execution when invoked outside a Next.js
 * request runtime (e.g., Node unit tests or CLI benchmark scripts).
 *
 * SECURITY: Always run authentication & authorization checks BEFORE calling
 * `cachedQuery`, and never place un-scoped per-user private data in a shared key.
 *
 * DATA REVIVAL: `unstable_cache` JSON-serializes Date/Decimal values to strings.
 * Callers returning Date or Prisma Decimal fields must revive them after reading.
 */
export async function cachedQuery<T>(
  fetcher: () => Promise<T>,
  keyParts: string[],
  options: { revalidate: number; tags: string[] }
): Promise<T> {
  try {
    const cachedFn = unstable_cache(fetcher, keyParts, {
      revalidate: options.revalidate,
      tags: options.tags,
    });
    return await cachedFn();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes("incrementalCache") ||
      message.includes("staticGenerationStore") ||
      message.includes("Invariant:") ||
      message.includes("Cannot find module")
    ) {
      return fetcher();
    }
    throw err;
  }
}

/**
 * Immediately expires one or more CRM Data Cache tags across serverless instances
 * using Next.js 16 `{ expire: 0 }` semantics so CRM edits are visible right away
 * with zero stale read-after-write window.
 */
export function invalidateCrmTags(tags: string | readonly string[]): void {
  const list = typeof tags === "string" ? [tags] : tags;
  for (const tag of list) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch {
      // Safe no-op outside Next.js Server Action / Route Handler runtime (e.g. unit tests)
    }
  }
}

export function invalidateCrmPermissionTags(userId?: string): void {
  const tags: string[] = [CRM_CACHE_TAGS.menus, CRM_CACHE_TAGS.permissions];
  if (userId) tags.push(CRM_CACHE_TAGS.userPermissions(userId));
  invalidateCrmTags(tags);
}

export function invalidateCrmCalendarConfigTags(
  kind: "holidays" | "leaves" | "all" = "all"
): void {
  if (kind === "holidays") {
    invalidateCrmTags(CRM_CACHE_TAGS.holidays);
  } else if (kind === "leaves") {
    invalidateCrmTags(CRM_CACHE_TAGS.leaves);
  } else {
    invalidateCrmTags([CRM_CACHE_TAGS.holidays, CRM_CACHE_TAGS.leaves]);
  }
}

export function invalidateCrmPipelineMetaTags(): void {
  invalidateCrmTags([
    CRM_CACHE_TAGS.pipelineStages,
    CRM_CACHE_TAGS.pipelineStageTitles,
  ]);
}

export function invalidateCrmProgressTemplateTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.progressTemplates);
}

export function invalidateCrmUsersDirectoryTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.usersDirectory);
}

export function invalidateCrmProductTaxonomyTags(): void {
  invalidateCrmTags([CRM_CACHE_TAGS.productTaxonomy, CRM_CACHE_TAGS.productList]);
}

export function invalidateCrmProductListTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.productList);
}

export function invalidateCrmContactFacetTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.contactFacets);
}

export function invalidateCrmLeaderboardTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.leaderboard);
}

export function invalidateCrmDashboardSalesTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.dashboardSales);
}

export function invalidateCrmExportPlanTags(): void {
  invalidateCrmTags(CRM_CACHE_TAGS.exportPlanData);
}

export function invalidateCrmExportMocTags(): void {
  invalidateCrmTags([
    CRM_CACHE_TAGS.exportMocStats,
    CRM_CACHE_TAGS.exportPlanData,
  ]);
}
