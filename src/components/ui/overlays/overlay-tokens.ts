export const OVERLAY_EXIT_DURATION_MS = 220;

export type OverlayLayer =
  | "drawer"
  | "subDrawer"
  | "modal"
  | "nestedModal"
  | "confirm"
  | "lightbox"
  | "modalOverlay";

export const OVERLAY_Z_INDEX: Record<
  OverlayLayer,
  { backdrop: string; panel: string }
> = {
  drawer: { backdrop: "z-[100]", panel: "z-[101]" },
  subDrawer: { backdrop: "z-[120]", panel: "z-[121]" },
  modal: { backdrop: "z-[150]", panel: "z-[151]" },
  nestedModal: { backdrop: "z-[180]", panel: "z-[181]" },
  confirm: { backdrop: "z-[200]", panel: "z-[201]" },
  lightbox: { backdrop: "z-[210]", panel: "z-[211]" },
  modalOverlay: { backdrop: "z-[250]", panel: "z-[251]" },
};

export const OVERLAY_TOAST_Z_INDEX = "z-[260]";

/**
 * Strictly 2 right-side Drawer widths across the entire CRM:
 * - compact (480px): filters, pickers, quick actions, notifications, sub-drawers, dashboard breakdowns
 * - default (640px): main detail workspaces (deals, accounts, products, tracking, AI queue)
 */
export type DrawerSize = "compact" | "default";

export const DRAWER_WIDTH_BY_SIZE: Record<DrawerSize, string> = {
  compact: "md:w-[480px]",
  default: "md:w-[640px]",
};

/** Fixed width for left-side mobile/tablet navigation drawer only (side="left"). */
export const DRAWER_LEFT_NAV_WIDTH = "md:w-64";

export function resolveDrawerWidthClass(
  size: DrawerSize = "default",
  side: "right" | "left" = "right"
): string {
  if (side === "left") return DRAWER_LEFT_NAV_WIDTH;
  return DRAWER_WIDTH_BY_SIZE[size];
}

/**
 * Strictly 2 standard Modal widths + 1 allowlisted full-canvas workspace size:
 * - compact (480px): confirm dialogs, short forms, rename/save prompts
 * - default (960px): pickers, AI quick quote, AI memory, executive brief, commercial report, preview, expanded maps
 * - workspace (1400px): ONLY for the 5 allowlisted Report / Print / 3D / Matrix screens (enforced by verify-repo-guards)
 */
export type ModalSize = "compact" | "default" | "workspace";

export const MODAL_SIZE_CLASSES: Record<ModalSize, string> = {
  compact: "max-w-[480px] max-h-[90vh]",
  default: "max-w-[960px] max-h-[90vh]",
  workspace: "w-[96vw] max-w-[1400px] h-[94vh]",
};
