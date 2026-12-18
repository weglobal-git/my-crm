# Warehouse & Factory Department Permissions, Operations Board & Production Flow Plan

**Created**: 2026-11-24
**Scope**: Multi-department permission governance (`/system/permissions`), server-side route/action hardening, Calendar read-only deal milestone access, `Card Info` / `Team Chat` / `Progress` deal tabs, room-scoped `Shared Media`, Admin Production Flow Builder (`/system/flows`), and dedicated Operations Board for Warehouse & Factory.

---

## 1. Core Business Requirements & Invariants

### 1.1 Department Page Access & Security Hardening
- **Warehouse** & **Factory** departments may ONLY access:
  - `/pipeline` (`pipeline`)
  - `/calendar` (`calendar`)
  - `/profile` (`setting.profile`)
- All other pages MUST be blocked BOTH in navigation UI AND on the server:
  - `/dashboard/overview` (`crm_overview`) — already guarded; fix fallback redirect when user lacks `pipeline`
  - `/contact` (`contact`) — **MUST add server-side permission guard** in `src/app/contact/page.tsx` and `src/lib/actions/contact.ts` (note: internal callers like `dashboard-data.ts` / `getAccountOverview` for `pipeline.cardInfo` / `pipeline.information` must remain cleanly separated via dedicated access checks)
  - `/product` (`product`) — **MUST add server-side permission guard** in `src/lib/actions/product.ts`
  - `/quotations` (`quotation`) — already guarded
  - `/system/*` — ADMIN only (`middleware.ts` + page guard); add `/system/flows` for Admin Flow Builder
  - `src/lib/actions/company.ts` (`getCompanies`) — require authenticated user with `contact` OR `pipeline.information` OR `ADMIN`
  - `src/app/page.tsx` — fix redirect fallback so users without `pipeline` never enter a `/` ↔ `/pipeline` redirect loop
  - `src/lib/pipeline-stage-titles.ts` — fix bug where `departmentMenuPermission` query for `pipeline.information` omitted `visible: true`
  - `src/lib/actions/ltc.ts` & `PipelineView.tsx` / `PipelineFiltersDrawer.tsx` — require `pipeline.information` (or ADMIN) to view/use LTC accounts & actions
  - `src/components/layout/LeaderboardHeaderWidget.tsx` — hide Leaderboard widget on Header for users without `pipeline.activity` (Warehouse & Factory do not use scoring)

### 1.2 Pipeline Deal Card Tabs & Permission Matrix (Level 3)
- Unlock `isLocked: false` on `pipeline.activity`, `pipeline.collaborate`, and `pipeline.notes` so Admin can disable them per department in `/system/permissions`.
- Add 3 new Level 3 Pipeline right-menus in `MENU_REGISTRY`:
  1. `pipeline.cardInfo` — **Card Info** (Read-only Account Info, Contact Persons, Shipment & Operations: `Goods Ready Date`, `Goods Loading Date`, `Reserve ID`, `Invoice Number`; **zero financial data**)
  2. `pipeline.progress` — **Progress** (Visual vertical flowchart of Production/Fulfillment Groups configured by Admin)
  3. `pipeline.teamChat` — **Team Chat** (Internal team Q&A chat stored separately from `ActivityLog`; zero effect on Leaderboard XP, Red/Yellow Card timer, or AI Summary)
- Default Warehouse & Factory permissions in DB:
  - `pipeline` → `pipeline.cardInfo`, `pipeline.progress`, `pipeline.teamChat`, `pipeline.sharedMedia`
  - `calendar`
  - `setting.profile`
- Default Export (Sale) permissions in DB:
  - Retain all existing permissions PLUS `pipeline.cardInfo`, `pipeline.progress`, `pipeline.teamChat`
- Server-side tab guards:
  - `getOpportunityActivityLogs` / `addActivityLog` / `editActivityLog` / `deleteActivityLog` → require `pipeline.activity` (or ADMIN)
  - `getLatestDealSummary` / `generateDealSummary` → require `pipeline.summary` (or ADMIN)
  - `getOpportunitySharedMedia` → require `pipeline.sharedMedia` (or ADMIN) and scope-filter results by room permissions (`pipeline.activity` vs `pipeline.teamChat`)
  - `DealTeamChat` actions → require `pipeline.teamChat` (or ADMIN)
  - `DealProgress` actions → require `pipeline.progress` (or ADMIN); step mutations strictly enforce step's `ownerDepartmentId` (or ADMIN)

### 1.3 `Card Info` vs `Sale Deal` Separation & Factory Ready Date Confirmation UX
- **`Card Info` (`DealCardInfoTab.tsx`)**:
  - Read-only for everyone (Sale, Warehouse, Factory, Admin).
  - Sections:
    1. Shipment & Operations (Read-only): `Goods Ready Date`, `Goods Loading Date`, `Reserve ID`, `Invoice Number`
    2. Account Information (Read-only): Account Name, Legal Entity, Country, Star Rating, Phone, Email, Primary Address, Notes
    3. Contact Persons (Read-only): Contact cards with Name, Role, Department, Phone, Email
  - **NEVER displays `Total Value` or `Currency`.**
- **`Sale Deal` (`CustomerTab.tsx`)**:
  - Visible/editable ONLY for users with `pipeline.information` (Sale / Admin).
  - Cleanly focused on editable **Financials** (`Total Value`, `Currency`) + editable **Shipment & Operations** (`Goods Ready Date`, `Goods Loading Date`, `Reserve ID`, `Invoice Number`) — Account Info & Contact Persons moved to `Card Info` (no duplication).
  - **Factory Ready Date Notification Badge**: When Factory confirms **"วันที่สินค้าพร้อมเข้าคลัง"** in Progress Group 3 (`factoryConfirmedReadyDate`), a clear inline alert appears right beside the `Goods Ready Date` field in `Sale Deal` with a **`รับวันนี้` (Accept Date)** button. Clicking it populates `Goods Ready Date` into the form (and marks `factoryReadyDateAcknowledgedAt` when saved) so Sale explicitly acknowledges and updates the official date themselves.

### 1.4 Room-Scoped `Team Chat` & `Shared Media`
- **2 Distinct Rooms per Deal**:
  - Room 1: **Activity** (`AttachmentScope.ACTIVITY`, links from `ActivityLog`) — Sale / Admin only.
  - Room 2: **Team Chat** (`AttachmentScope.TEAM_CHAT`, links from `DealTeamChatMessage`) — Sale + Warehouse + Factory + Admin.
- **Upload Endpoint (`/api/upload/opportunity`)**:
  - Accepts `scope: 'ACTIVITY' | 'TEAM_CHAT'` (defaults to `'ACTIVITY'`).
  - Validates user has `pipeline.activity` for `'ACTIVITY'` or `pipeline.teamChat` for `'TEAM_CHAT'`.
  - Saves `Attachment.scope`.
- **Google Drive Proxy (`/api/attachments/drive/[fileId]`)**:
  - Verifies user has deal access AND permission for the attachment's `scope`.
- **Shared Media (`getOpportunitySharedMedia` & `SharedMediaTab`)**:
  - **Warehouse / Factory** (has `pipeline.teamChat`, lacks `pipeline.activity`): Server returns **ONLY** `Attachment` where `scope === 'TEAM_CHAT'` and links parsed from `DealTeamChatMessage`. Zero `ACTIVITY` data ever leaves the server.
  - **Sale / Admin** (has both `pipeline.activity` and `pipeline.teamChat`): Server returns media from **both rooms** tagged with `scope`, and `SharedMediaTab` provides filter pills (`All` | `Activity` | `Team Chat`) so Sale can see everything or filter by room.

### 1.5 Calendar Read-Only Deal Milestones & Event Membership
- **Calendar Events**: Verified working — `GENERAL` sees owned + recipient events; `MANAGEMENT` sees department + owned + recipient events; `ADMIN` sees all.
- **Goods Ready Date & Goods Loading Date**:
  - Visible on `/calendar` (month snapshot + search) for actors with `pipeline.information` **OR** `pipeline.cardInfo` (still scoped by `getOpportunityAccessWhere` so Warehouse/Factory only see dates for cards they are members of!).
  - Editing / dragging dates on `/calendar` AND viewing `totalValue` / `currency` remain strictly locked to `pipeline.information` (Sale) + owner/management/admin.
  - Clicking a Ready/Loading date pill as Warehouse/Factory opens a **Read-only Card Info Popover** (Topic, Account, Reserve ID, Invoice Number, Goods Ready Date, Goods Loading Date — **no Total Value, no Currency, no Save button, no drag**).

### 1.6 Production Progress Flow Engine & Admin Flow Builder (`/system/flows`)
- **Flow Trigger**: On-demand via **"Start Production Flow"** button in `Progress` tab (Sale or Admin starts the flow and selects a template — non-production deals stay uncluttered).
- **Visual Flow Design**: Vertical connected Group cards with downward connector lines (`│ ▼`), sequential completion lock (next mandatory step stays locked until previous step is completed), clear owner department badge per group, and timestamp/actor audit.
- **Admin Flow Builder (`/system/flows`, ADMIN only)**:
  - Create/edit/reorder Flow Templates & Groups, set `ownerDepartmentId` (from live `Department` table), set `boardBucket`, toggle `isOptional` & `allowRepeat`, set `slaWorkingDays`, configure fields/branch choices and editable dropdown lists for Pending Equipment & Ingredient tables, plus live vertical flowchart preview.
  - Active cards store a **snapshot** (`configSnapshotJson`) so future template edits never corrupt in-progress cards.
- **Default 5-Group Production Flow Template (seeded automatically)**:
  1. **Group 1 — เปิดใบจองเข้าระบบ** (`Owner: Export / Sale`, mandatory)
     - Auto-displays & syncs `Reserve ID` from `Opportunity.reserveId` (editable if empty to sync back to card). Must check Complete to unlock Group 2.
  2. **Group 2 — แผนกคลังลงแผนผลิต** (`Owner: Warehouse`, mandatory)
     - Note/remark + Complete checkbox. Completing Group 2 starts Group 3's **7-working-day SLA** (`slaStartedAt = now`, `slaDueAt = addBusinessDays(now, 7, companyHolidays)`).
  3. **Group 3 — โรงงานกดรับแผนเข้าคลังภายใน 7 วันทำการ** (`Owner: Factory`, mandatory, `slaWorkingDays: 7`)
     - Live 7-working-day SLA countdown badge (respecting Sundays + `CompanyHoliday` calendar via `business-days.ts`).
     - Choice Branch:
       - **(A) ยังไม่สามารถ Confirm แผนได้ (`PENDING` status — does NOT unlock Group 4)**:
         - Multi-row Pending Table supporting both categories simultaneously:
           1. `รออุปกรณ์` (dropdown options editable in Admin: ขวด, กระปุก, ลัง, กล่อง, ฉลาก, อื่นๆ + custom detail + ETA Date + received checkbox)
           2. `รอ Ingredient` (dropdown options editable in Admin: เคมี, น้ำหอม, อื่นๆ + custom detail + ETA Date + received checkbox)
         - Can return later and switch to **(B) Confirm** when materials are ready.
       - **(B) Confirm วันที่สินค้าพร้อมเข้าคลัง (`COMPLETED` — unlocks Group 4)**:
         - Factory inputs **"วันที่สินค้าพร้อมเข้าคลัง"** (`confirmedReadyDate`).
         - Writes `Opportunity.factoryConfirmedReadyDate`, clears `factoryReadyDateAcknowledgedAt`, and notifies Sale (so Sale sees the alert & "รับวันนี้" button in `Sale Deal` tab without auto-overwriting `goodsReadyDate`).
  4. **Group 4 — แจ้งลูกค้า Confirm วันโหลดสินค้าครั้งแรก** (`Owner: Sale`, mandatory)
     - Confirmation detail/note + Complete checkbox. Once complete, unlocks optional Group 5 (if no postponement happens, flow is effectively ready/complete).
  5. **Group 5 — กรณีลูกค้าเลื่อนโหลดสินค้า** (`Owner: Sale` triggers round, `isOptional: true`, `allowRepeat: true` — supports multiple rounds!)
     - Each round records: `reason`, `postponeType` (`SCHEDULED` | `INDEFINITE_OR_CANCEL`), and if `SCHEDULED`: `newLoadingDate`.
     - **Branch 5A (`SCHEDULED` — เลื่อนแบบมีกำหนดวัน)**:
       - Hands off to **Factory** to choose between 2 options:
         - `CAN_POSTPONE` ("โรงงานแจ้งว่าเลื่อนแผนได้ — ยังไม่เอาสินค้าเข้าคลังเพื่อประหยัดพื้นที่") → Round resolved.
         - `CANNOT_POSTPONE` ("โรงงานแจ้งว่าเลื่อนแผนไม่ได้") → Hands off to **Warehouse** to mark received into warehouse + input **"วันที่สินค้าเข้าคลัง"** (`warehouseStockInDate`) → Round resolved.
     - **Branch 5B (`INDEFINITE_OR_CANCEL` — เลื่อนไม่มีกำหนด / ยกเลิกสินค้า)**:
       - Provides **"สรุปบันทึกวัน-เวลา / สรุปการประชุม"** button & structured meeting summary block inside the card (meeting date/time, attendees/summary notes, resolution) to record & close the discussion.

### 1.7 Dedicated Operations Board View for Warehouse & Factory
- **Zero Impact on Sales**: Users with `pipeline.activity` continue to render the exact 4-Stage `KanbanBoard` untouched. (Admin gets an optional toggle to preview Operations mode).
- **Operations Mode** (users with `pipeline` + `pipeline.progress`/`pipeline.cardInfo` and WITHOUT `pipeline.activity`):
  - Server uses lean `operationsCardSelect` — **NEVER queries or transmits `activityLogs`, `value`, `currency`, `dueDate`, `hotNote`, `lossReason`**.
  - Board dynamically loads `OperationsBoard.tsx` (`next/dynamic`), skipping `@dnd-kit`, Red/Yellow/Orange calculations, LTC fetch, Pending Accelerators, and Pending Todos.
  - Supports **2 instant client-side grouping modes**:
    1. **By Flow Status** (default): `รอเริ่ม / ลงแผน` | `รอโรงงาน Confirm` | `Pending รอของ` | `พร้อมเข้าคลัง / Confirm แล้ว` | `แจ้งเลื่อนโหลด`
    2. **By Timeline**: `เลยกำหนด / สัปดาห์นี้` | `สัปดาห์หน้า` | `ถัดไป` | `ยังไม่ระบุวัน` (sorted by `goodsReadyDate` / `goodsLoadingDate`)
  - Supports **Active** and **Archived** tabs (strictly member-scoped via `buildOpportunityAccessWhere`).
  - **Strict Restrictions**:
    - No activity snippet on card
    - No Red Card / Yellow Card / Orange Manager Call visuals or counters
    - No monetary values (`value`, `currency`, Revenue pill)
    - No LTC button
    - No `+ New` card button (when lacking `pipeline.activity` & `pipeline.information`)
    - No Quick Note, no Topic edit, no Card Actions drawer (Won/Lost/Convert/Delete), no Drag-and-Drop, no member invite.

---

## 2. Phased Implementation Plan

1. **Phase 1: Permission Hardening, Registry v3, Calendar Read-Only & Header Cleanup**
   - Update `menu-registry.ts`, `permission.ts`, `PermissionProvider.tsx`, `Sidebar.tsx`, `page.tsx`, `pipeline-stage-titles.ts`
   - Harden `/contact`, `/product`, `company.ts`, `ltc.ts`, `deal-summary.ts`, `opportunity.ts`
   - Update `LeaderboardHeaderWidget.tsx`, `PipelineView.tsx`, `PipelineFiltersDrawer.tsx`, `KanbanCard.tsx`
   - Update `calendar-access.ts`, `calendar-queries.ts`, `actions/calendar.ts`, `CalendarFinancialInfoPopover.tsx`, `calendar-dto.ts`
   - Sync registry & configure default permissions for `Export`, `Warehouse`, `Factory`
2. **Phase 2: Database Schema Migration & Business-Day SLA Helper**
   - Update `prisma/schema.prisma` & run migration
   - Add `addBusinessDays` & SLA helper in `src/lib/business-days.ts` + unit tests
   - Define typed Flow schema (`src/lib/progress/flow-types.ts`), pure workflow engine (`src/lib/progress/flow-engine.ts`), and default 5-Group template (`src/lib/progress/default-template.ts`)
3. **Phase 3: `Card Info` Tab, `Sale Deal` Factory-Date Accept UX & Room-Scoped `Shared Media`**
   - Create `DealCardInfoTab.tsx`
   - Update `CustomerTab.tsx` (remove duplicated Account/Contact sections; add Factory Ready Date alert + "รับวันนี้" button)
   - Update `/api/upload/opportunity/route.ts`, `/api/attachments/drive/[fileId]/route.ts`, `getOpportunitySharedMedia`, and `SharedMediaTab.tsx`
4. **Phase 4: `Team Chat` Tab (Zero Score Impact, Drafts & Realtime)**
   - Create `src/lib/actions/team-chat.ts` & `src/components/pipeline/DealTeamChatTab.tsx`
   - Wire draft store (`deal-draft-store.ts`), SWR key (`pipeline-activity-cache.ts`), Pusher event handling (`TEAM_CHAT_*` on existing `private-pipeline-${userId}`), and Bell notifications
   - Update `.agents/skills/pusher-management/references/pusher-management.md` for the new pipeline events/notifications
5. **Phase 5: Admin Flow Builder (`/system/flows`) & `Progress` Tab (`DealProgressTab.tsx`)**
   - Create `src/lib/actions/progress-flow.ts` (Admin Template CRUD + Deal Flow Start/Step Save/Complete/Postpone/Meeting Summary + atomic Opportunity denormalized summary updates + handoff notifications)
   - Create `/system/flows` (`src/app/system/flows/page.tsx` + `src/components/system/ProgressFlowBuilderClient.tsx`)
   - Create `src/components/pipeline/DealProgressTab.tsx` with visual vertical flow cards & connectors
   - Write comprehensive unit tests (`src/lib/progress/flow-engine.test.ts`)
6. **Phase 6: Operations Board View (`OperationsBoard.tsx`) & Full Logic Audit**
   - Create `operationsCardSelect` in `src/lib/pipeline-card-dto.ts` and branch server query in `pipeline/page.tsx` & `pipeline-opportunities.ts`
   - Create `src/components/pipeline/OperationsBoard.tsx` & `src/components/pipeline/OperationsCard.tsx`
   - Integrate into `PipelineView.tsx` & `EditDealPanel.tsx` (strict read-only chrome for operations users)
   - Run all automated test suites + `npm run build` + complete **Logic Audit Checklist** below!

---

## 3. Final Logic Audit Checklist (Audited & Verified 2026-11-24)

- [x] **Page Access**: Warehouse/Factory can ONLY open `/pipeline`, `/calendar`, `/profile`. Direct navigation & Server Actions for `/contact`, `/product`, `/dashboard/overview`, `/quotations`, `/system/*` are rejected server-side. *(Audit fix applied: moved permission check before taxonomy fetch in `src/app/product/page.tsx` so unauthorized access redirects cleanly instead of throwing 500; added guards on `updateDueDateWithLog`, `addTeamMember(s)`, `removeTeamMember`, `togglePinOpportunity`.)*
- [x] **No Redirect Loop**: Users with only `/calendar` or no `pipeline` permission visiting `/` do not redirect-loop (`src/app/page.tsx` falls back to `/profile`, `/dashboard/overview` falls back to `/`).
- [x] **Header Cleanup**: Leaderboard widget is hidden and its SWR fetch is skipped for users lacking `pipeline.activity` (`LeaderboardHeaderWidget.tsx`).
- [x] **Calendar Read-Only Milestones**: Warehouse/Factory see `Goods Ready Date` & `Goods Loading Date` for their member cards only, open read-only Card Info popover with NO financial data, cannot edit/drag deal dates, and can create/manage department calendar events normally.
- [x] **Permission Matrix v3**: `Activity Log`, `Collaborate`, `To-Do` are unlocked (`isLocked: false`); `Card Info`, `Progress`, `Team Chat`, `system.flows` exist; `Export`, `Warehouse`, `Factory` permissions are synced in DB; `invalidatePermissionCache` also invalidates `pipelineRecipientMetaCache`.
- [x] **Card Info vs Sale Deal**: Account Info + Contact Persons + Read-only Shipment live in `Card Info` (`DealCardInfoTab.tsx`); `Sale Deal` (`CustomerTab.tsx`) keeps editable Financials + Shipment only; Factory Ready Date alert + "รับวันนี้" button works and Sale saves manually (auto-marking `factoryReadyDateAcknowledgedAt`).
- [x] **Team Chat Isolation**: Messages live in `DealTeamChatMessage` (never touch `ActivityLog`, Red/Yellow timer, Leaderboard, or AI Summary); supports attachments (`scope: TEAM_CHAT`), realtime updates (`TEAM_CHAT_*`), Bell notifications (`TEAM_CHAT_MESSAGE`), and drafts (`deal-draft-store.ts`).
- [x] **Room-Scoped Shared Media**: Warehouse/Factory NEVER receive `ACTIVITY` attachments or `ActivityLog` links from server (`getOpportunitySharedMedia`, `GET /api/opportunities/[id]/attachments`, `DELETE /api/opportunities/[id]/attachments/[attachmentId]`, `/api/upload/opportunity`, `/api/attachments/drive/[fileId]`); Sale sees both `ACTIVITY` and `TEAM_CHAT` with room filter pills.
- [x] **Progress Flow Engine**:
  - [x] Sale manually triggers "Start Production Flow" (non-production cards stay clean).
  - [x] Group 1 auto-pulls & syncs `Reserve ID` (Sale only).
  - [x] Group 2 Warehouse production plan completion starts Group 3's **7-working-day SLA** (skipping Sundays + `CompanyHoliday` via `addBusinessDays`).
  - [x] Group 3 Factory can save Pending Equipment/Ingredient ETA table (with `received` checkbox) without unlocking Group 4, then later switch to Confirm "วันที่สินค้าพร้อมเข้าคลัง" to unlock Group 4 and trigger Sale's `PROGRESS_DATE_CONFIRMED` notification without overwriting `goodsReadyDate`.
  - [x] Group 4 Sale confirms initial loading date with customer.
  - [x] Group 5 supports multiple postponement rounds: 5A scheduled → Factory chooses postpone/no-postpone → if no-postpone, Warehouse logs stock-in date; 5B indefinite/cancel → "สรุปบันทึกวัน-เวลา / สรุปการประชุม" button & structured record inside the card.
  - [x] Sequential lock & per-group department ownership strictly enforced on server (`saveDealProgressStep`).
  - [x] Admin Flow Builder at `/system/flows` allows creating/editing templates & dropdown options without breaking active card snapshots (`configSnapshotJson`).
- [x] **Operations Board**:
  - [x] Sale's 4-Stage Kanban board is 100% unchanged (Admin gets optional preview toggle).
  - [x] Warehouse/Factory see Operations Board (`By Flow Status` + `By Timeline` toggle, Active & Archived) for member cards only.
  - [x] Zero leak of `activityLogs`, `value`, `currency`, Red/Yellow/Orange state, LTC, Quick Note, Due Date, `+ New`, Drag-and-Drop, Topic edit, or Card Actions — enforced at DB select (`operationsCardSelect`), WebSocket frame (`notifyPrivatePipelineUpdate` payload sanitization & permission filtering), and UI chrome.
- [x] **Design & Quality Gates**: Zero shadows across all new/edited components (`#252728`/`#3A3B3C`/`#4E4F50`/`#C7F33C`), `npx tsc --noEmit`, `flow-engine.test.ts` + `business-days.test.ts`, `npm run test:calendar`, `npm run test:contact`, `npm run test:product`, and `npm run build` all pass with 0 errors. *(Note: 3 pre-existing unrelated tests in `pipeline-card-dto.test.ts` remain untouched and reported transparently.)*
