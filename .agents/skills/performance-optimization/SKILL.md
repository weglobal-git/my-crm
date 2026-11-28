---
name: performance-optimization
description: >-
  my-crm Instant-Load Speed Optimization Architecture & Guardrails for Next.js 16 +
  React 19 + Prisma 6 + Neon PostgreSQL (ap-southeast-1) + Vercel + Pusher.
  Adapted from proven WeGlobal / Nondii Instant-Load laws and harmonized with
  my-crm's authenticated multi-user RBAC, SWR, Pusher, and Pipeline invariants.
---

# my-crm Instant-Load Speed Optimization Standard

> **Scope & Compatibility:**
> - Applies alongside `AGENTS.md`, `crm-feature-architecture`, `pipeline-deal-panel-architecture`, `pusher-management`, and `performance` (evidence-first workflow).
> - Unlike public storefront sites, `my-crm` is an **authenticated, role/department-scoped CRM**: never drop `force-dynamic` on private routes, always verify auth/permissions *before* reading shared caches, and use immediate `{ expire: 0 }` tag expiration on mutations so edits never appear stale.

---

## The 10 Core Speed Laws for `my-crm`

### 1. Production-Safe Prisma Singleton & Pool Capacity (`src/lib/prisma.ts`)
- Cache `globalThis.prismaGlobal` unconditionally in **both development and production** so warm Vercel serverless workers share one `PrismaClient` & pool across all webpack route chunks.
- Ensure `connection_limit=20`, `pool_timeout=30`, and `connect_timeout=30` are applied on Neon pooler connections so parallel `Promise.all` RSC waves do not stall behind small serverless defaults.

### 2. Region Co-location & Serverless Sizing (`vercel.json`)
- Pin `"regions": ["sin1"]` to co-locate Vercel Serverless Functions with Neon Postgres (`ap-southeast-1`) and Thai users, eliminating cross-region RTT.
- Allocate `"memory": 1792` to heavy API & SSR routes (`src/app/api/**/*`, `/pipeline`, `/dashboard/overview`, `/calendar`, `/contact`, `/product`) for faster vCPU execution and lower cold-start overhead.

### 3. Per-Request Session Deduplication (`React.cache`)
- Always read the server session via `getCachedServerSession()` from `src/lib/auth.ts` (wrapped in `React.cache`) instead of calling `getServerSession(authOptions)` directly across `RootLayout`, `page.tsx`, and nested server helpers in the same request.
- Use minimal `select` projections in `auth.ts` JWT callbacks and verified session fast paths in actor resolvers (`access-context.ts`, `calendar-access.ts`, `contact.ts`) instead of repeating full `prisma.user.findUnique({ include: { departments: true } })` queries.

### 4. Cross-Instance Data Cache + Immediate Invalidation (`src/lib/cache/crm-cache.ts`)
- Volatile module-level `Map`/`let` caches reset on Vercel cold starts and diverge across concurrent serverless workers.
- Wrap read-heavy, shared/reference queries behind `cachedQuery(fn, keyParts, { revalidate, tags })` (`unstable_cache` with automatic fallback for Node unit tests):
  - `getDbMenus()` (`crm:menus`, 1h) & `getUserVisibleMenuKeys(userId)` (`crm:permissions` + `crm:user-perms:${userId}`, 5m)
  - `getCompanyHolidaysAction()` (`crm:holidays`, 1h) & `getUserLeavesAction()` (`crm:leaves`, 1h)
  - `getCachedPipelineStages()` (`crm:pipeline-stages`, 1h) & `getPipelineStageTitleContext()` (`crm:pipeline-stage-titles`, 5m)
  - `getAllUsers()` (`crm:users-directory`, 5m)
  - `getProductCategories()` / `getProductBrands()` (`crm:product-taxonomy`, 10m)
  - `getCompanyCountries()` / `getCompanyTypes()` (`crm:contact-facets`, 10m)
- **Data Revival:** Always revive serialized `Date` fields (`new Date(...)`) immediately after reading cached records.
- **Immediate Read-After-Write Consistency:** Every mutation affecting cached domains MUST call the centralized invalidation helper (`invalidateCrm*Tags()`), which calls `revalidateTag(tag, { expire: 0 })`.
- **Never** re-add `revalidatePath('/pipeline')` to high-frequency Pipeline mutations.

### 5. Zero Redundant Post-SSR Client Refetches
- When `RootLayout` hydrates `initialDbMenus`, `initialVisibleKeys`, and `initialSessionUserId` into `PermissionProvider`, skip firing duplicate `getDbMenus()` / `getUserVisibleMenuKeys()` Server Actions on initial mount unless the user/role changes or SSR hydration was absent.
- Stabilize `Header` realtime/presence `useEffect` dependencies on `session?.user?.id` (never on the mutable `session` object reference) to prevent duplicate Pusher resubscriptions and repeated `pingAndGetActiveUsers()` / `getMyNotifications()` calls.

### 6. Kill Prefetch Storms (`Sidebar.tsx`)
- Never leave default viewport prefetch enabled on sidebar navigation `<Link>` items pointing to `force-dynamic` CRM pages.
- Set `prefetch={false}` on sidebar `<Link>` items and pair with **intent-debounced hover prefetch (`120ms` + 30s cooldown)** so sweeping the pointer across the sidebar does not flood Neon with simultaneous RSC requests while deliberate hovers still feel instant.

### 7. Lean Root Shell & Strict Code-Splitting (`next/dynamic`)
- Never statically import heavy hidden drawers, modals, or print views into global layout components (`Header.tsx`, `LeaderboardHeaderWidget.tsx`) or primary workspace views (`KanbanBoard.tsx`, `DashboardOverviewView.tsx`):
  - `LeaderboardDrawer` (~4.7k transitive LOC) and `NotificationDrawer` must load via `next/dynamic(..., { ssr: false })` and mount only after first open (with hover chunk preload).
  - `EditDealPanel` and its secondary heavy tabs (`DealProgressTab`, `DealTeamChatTab`, `DealSummaryTab`, `NotesTab`, `SharedMediaTab`, `DealManagerCallTab`, `DealCollaborateTab`, `DealSystemLogsTab`, `DealCardInfoTab`, `DealQuotationTab`) must load via `next/dynamic(..., { ssr: false })` with hover preload (`onDealIntent` / `preloadDealTab`).
  - Keep pure realtime/cache helper reducers (e.g., `src/lib/deal-team-chat-sync.ts`) in UI-free modules so importing a reducer never drags a 1,400-line React tab component into a parent chunk.
  - `DashboardPrintReport` must load via `next/dynamic(..., { ssr: false })` only when printing.

### 8. Memoized Root Contexts
- Memoize context provider `value` objects in `DialogProvider` and `SidebarContext` so transient UI updates (opening a toast, updating page search config) do not cascade unnecessary re-renders across unrelated workspace trees.

### 9. Efficient Media, Preconnect & Off-Screen List Skipping
- Keep `<link rel="preconnect" href="https://res.cloudinary.com" crossOrigin="anonymous" />` in `src/app/layout.tsx` and AVIF/WebP + `optimizePackageImports` in `next.config.ts`.
- Use `loading="lazy" decoding="async"` on list thumbnails (`ProductCardRow`) and `[content-visibility:auto] [contain-intrinsic-size:auto_<px>]` on long scrollable list rows (`ProductCardRow`, `AccountCardRow`) to skip off-screen layout and paint work.

### 10. Production-Only Evidence Verification
- Never benchmark on `npm run dev`. Always verify changes with:
  1. `npx tsc --noEmit`
  2. Relevant unit tests (`npm run test:pipeline`, `test:calendar`, `test:contact`, `test:product`, `test:quotation`)
  3. `npm run build` and compare before/after client JS chunk sizes (raw + gzip) for `app/layout`, `app/pipeline/page`, `app/dashboard/overview/page`, etc.
  4. Warm/cold production server checks (`npm run start`) where runnable, clearly distinguishing lab measurements from production field metrics.
