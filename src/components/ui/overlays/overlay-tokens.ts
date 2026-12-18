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

export type DrawerSize = "sm" | "md" | "lg" | "xl" | "2xl";

export const DRAWER_WIDTH_BY_SIZE: Record<DrawerSize, string> = {
  sm: "md:w-[450px]",
  md: "md:w-[520px]",
  lg: "md:w-[600px]",
  xl: "md:w-[650px]",
  "2xl": "md:w-[750px]",
};

const LEGACY_DRAWER_WIDTH_MAP: Record<string, string> = {
  "w-[450px]": "md:w-[450px]",
  "w-[500px]": "md:w-[500px]",
  "w-[520px]": "md:w-[520px]",
  "w-[560px]": "md:w-[560px]",
  "w-[600px]": "md:w-[600px]",
  "w-[620px]": "md:w-[620px]",
  "w-[650px]": "md:w-[650px]",
  "w-[700px]": "md:w-[700px]",
  "w-[720px]": "md:w-[720px]",
  "w-[740px]": "md:w-[740px]",
  "w-[750px]": "md:w-[750px]",
  "w-[800px]": "md:w-[800px]",
};

export function resolveDrawerWidthClass(
  size?: DrawerSize,
  legacyWidthClass?: string
): string {
  if (size) return DRAWER_WIDTH_BY_SIZE[size];
  if (legacyWidthClass) {
    if (LEGACY_DRAWER_WIDTH_MAP[legacyWidthClass]) {
      return LEGACY_DRAWER_WIDTH_MAP[legacyWidthClass];
    }
    if (legacyWidthClass.startsWith("md:")) return legacyWidthClass;
  }
  return DRAWER_WIDTH_BY_SIZE["2xl"];
}

export type ModalSize = "sm" | "md" | "lg" | "xl" | "fullscreen";

export const MODAL_SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-md",
  md: "max-w-2xl max-h-[88vh]",
  lg: "max-w-4xl h-[84vh] max-h-[760px]",
  xl: "max-w-5xl h-[92vh]",
  fullscreen: "w-[96vw] max-w-[1440px] h-[94vh]",
};
