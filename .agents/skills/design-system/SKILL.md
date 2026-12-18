---
name: design-system
description: UI Design System guidelines for the CRM app. Use this skill whenever you are designing UI components, adding new styling, or modifying existing layouts.
---

# UI Design System: Global Rules

This document outlines the strict UI design system and guidelines for this CRM application.

## 🚫 CRITICAL RULE: NO SHADOWS
**Under NO circumstances should you add shadows to any UI element.** 
- Do not use Tailwind shadow classes (e.g., `shadow-sm`, `shadow-md`, `shadow-lg`, `shadow-xl`, `shadow-2xl`, `shadow-inner`, `shadow-none`, `shadow-[...]`).
- Do not use custom CSS `box-shadow` properties.
- Do not use drop-shadow filters (e.g., `drop-shadow-md`).

This applies to ALL components, including:
- Modals and Dialogs
- Floating menus (Dropdowns, Popovers)
- Cards and Containers
- Buttons and Inputs
- Sticky Headers and Sidebars

### Why?
The product design emphasizes a flat, ultra-clean, minimalist aesthetic. Depth is communicated through structural layout, subtle borders, and whitespace, NOT through shadows.

## Standard Practices
- **Borders over Shadows:** When you need separation, use subtle borders: `border-[#1C1C1D]` or `border-[#4E4F50]` (in Dark Mode).
- **Rounded Corners:** Continue to use generous rounded corners (`rounded-full`, `rounded-2xl`, `rounded-[2rem]`) for a soft, modern feel.

## 🌙 Dark Theme Palette & Conventions

The CRM is migrating to a custom Dark Theme. Use the following specific color mappings and Tailwind classes for all UI elements:

### 1. Backgrounds & Borders
- **App/Page Background**: `bg-[#252728]`
- **Cards, Panels, Modals, Message Bubbles, Searchboxes**: `bg-[#3A3B3C]`
- **Sub-elements (Avatars, inner containers, hover states)**: `bg-[#4E4F50]`
- **Major Layout Borders (Sidebars, Headers)**: `border-[#1C1C1D]`
- **Component Borders (Cards, Panels)**: `border-[#4E4F50]`

### 2. Accent & Interactive Elements
- **Primary Accent/Active State**: Lime Green `#C7F33C` (e.g., `bg-[#C7F33C] text-black`, `border-[#C7F33C]`).
- **Primary Hover**: `hover:bg-[#b0d635]`
- **Destructive/Danger**: `bg-red-900/30 text-red-400 border-red-900/50 hover:bg-red-900/50`
- **Pipeline Semantic Card Statuses (Single Source of Truth: `src/lib/pipeline/card-status-tokens.ts`):**
  - **Red Card (Overdue):** `#3A2326` surface + `#E05A5A` border/bar + `#F07171` counter (never use brand lime `#C7F33C` for Red Card).
  - **Yellow Card (Clear Today / Due Today):** `#352F21` surface + `#E5B84B` border/bar + `#F3D06B` pill.
  - **AI Pending Plan / AI Tracked:** `#A78BFA` violet border/badge (`#DDD6FE` text) — distinct from Red Card so combined Red + AI Plan cards display both signals cleanly.
  - **Brand / Positive / Revenue / Operations My-Turn:** `#C7F33C`.
- **Icon Buttons (default)**: `text-slate-400 hover:text-slate-200 hover:bg-[#4E4F50]`

### 3. Typography
- **Primary Text (Headers, Titles)**: `text-slate-100`
- **Secondary Text (Body, Descriptions)**: `text-slate-300`
- **Muted Text (Timestamps, placeholders, inactive icons)**: `text-slate-400` or `text-slate-500`
- **Active Text (on Accent)**: `text-black`

### 4. Input Fields & Search Boxes
- **Searchbox/Inputs**: `bg-[#3A3B3C] border border-transparent text-slate-200 placeholder-slate-500`
- **Input Focus State**: `focus:outline-none focus:border-[#C7F33C] focus:bg-[#3A3B3C]` or `focus-within:border-[#C7F33C]`

### 5. Miscellaneous
- Always favor flat colors. No gradients unless explicitly requested.
- Maintain adequate padding (`p-4`, `p-6`) to let the flat UI breathe.

---

## 🧭 Canonical Overlay Primitives (Enforced by `npm run verify:guards`)

Read `src/components/ui/design-system.manifest.json` before building any overlay. **Raw `fixed inset-0` or `role="dialog"` markup outside `src/components/ui/overlays/` is blocked by CI.**

- **Right / Left Drawers & Sub-Drawers:** Import `<SlideOverPanel>` from `@/components/ui/overlays` (`size="compact" (480px) | "default" (640px)`, `layer="drawer" | "subDrawer" | "modalOverlay"`). Left nav drawers (`side="left"`) automatically use `256px`. Keep mounted with a `hasOpened` flag after first open so the Airbnb exit animation completes before unmounting.
- **Center Modals & Confirm Dialogs:** Import `<ModalShell>` from `@/components/ui/overlays` (`size="compact" (480px) | "default" (960px)`, `layer="modal" | "nestedModal" | "confirm"`). `size="workspace"` (`1400px`) is strictly reserved and guard-allowlisted to the 5 full-canvas Report/Print/3D/Matrix modals.
- **Mobile Picker Sheets:** Import `<MobileSheetShell>` from `@/components/ui/overlays`.
- **Image / Media Lightboxes:** Import `<LightboxShell>` from `@/components/ui/overlays`.
- **Motion Standard:** All canonical overlays automatically apply Airbnb asymmetric fade+slide in/out + GPU-composited `blur(8px)` backdrop + LIFO `Escape` + ref-counted body scroll lock. Never use `animate-in` / `slide-in-from-*` / `zoom-in-*` (dead classes — `tailwindcss-animate` is not installed).

---

## 🧭 Unified Drawer Design Standard (`/radar` Baseline)

All slide-over drawers across `/radar`, `/pipeline`, and `/contact` MUST follow this single cohesive visual language so every tab and sub-tab feels like one product (**no inconsistent nested boxes / "ไม่แบ่งเป็นก้อนๆ"**):

1. **One Continuous Flat Canvas (`bg-[#252728]`):**
   - Left icon rail: `w-16 bg-[#202223]` (or `#1E2021`) with `border-r border-[#333538]`, active circular icon `bg-[#C7F33C] text-black`.
   - Main body: continuous flat `bg-[#252728]` with `px-4 py-3.5`. **Do NOT wrap every form group, list, or email thread inside rounded `#1F2023` card boxes.**
2. **Hairline Section Rhythm (Instead of Boxes):**
   - Separate logical sections directly on the `#252728` canvas using a single 1px top hairline:
     `section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5"` (first section omits `pt-3.5 border-t`).
   - Section headings: uppercase micro-labels `text-[11px] font-semibold uppercase tracking-wider text-slate-400`.
   - Vertical lists (email threads, email messages, people, deals, targets, logs): `divide-y divide-[#3A3B3C]/60` directly on the `#252728` canvas.
3. **Only 3 Allowed Surface Containers Inside a Drawer:**
   - **AI Overview Card:** `rounded-2xl bg-[#1F2023] border border-[#323438] px-4 py-3.5` (matches `TrackingAiOverviewCard` & `DealAiOverviewCard`).
   - **Interactive Form Inputs & Composers:** `bg-[#2C2E30] border border-[#3A3B3C]/80 focus:border-[#C7F33C] rounded-lg` (flat, zero shadow).
   - **Conversational Message Bubbles:** WhatsApp / LINE / Activity chat items (`bg-[#1F2023]` inbound, `bg-[#2A331C]` outbound staff).
4. **44px Sub-Bar (`EditDealSubBar`):**
   - Text-only flat pills on `h-11 border-b border-[#333538]` (no icons inside sub-tab pills). Active pill: `bg-[#303235] text-[#C7F33C]`, inactive: `text-slate-400 hover:text-slate-200`.
5. **Restrained Action Pills (Matching `/radar` Gmail & Intel):**
   - Secondary action pill: `rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-xs font-medium text-slate-200` (e.g. `Reply`).
   - AI action pill: `rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 hover:bg-[#C7F33C]/20 text-xs font-medium text-[#C7F33C]` with `<GeminiIcon />` (e.g. `Help me reply`).
   - Solid lime CTA (`bg-[#C7F33C] text-black font-semibold`): max 1 primary submit/save button per view.
   - **Zero shadows (`shadow-*` forbidden)**, **Zero native `<select>`** (always use `FlatSelect`), **100% English UI**.
