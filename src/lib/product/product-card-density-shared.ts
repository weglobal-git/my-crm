export type ProductCardDensity = "compact" | "standard";

export const DEFAULT_PRODUCT_CARD_DENSITY: ProductCardDensity = "compact";
export const PRODUCT_CARD_DENSITY_COOKIE_PREFIX = "crm_product_card_density_";
export const PRODUCT_CARD_DENSITY_MAX_AGE = 31536000; // 1 year in seconds

export function getProductCardDensityStorageKey(userId: string): string {
  return `${PRODUCT_CARD_DENSITY_COOKIE_PREFIX}${userId || "default"}`;
}

export function parseExplicitProductCardDensity(
  raw: string | null | undefined
): ProductCardDensity | null {
  if (!raw) return null;
  try {
    const decoded = raw.includes("%") ? decodeURIComponent(raw) : raw;
    const normalized = decoded.trim().replace(/^"|"$/g, "").toLowerCase();
    if (normalized === "standard") return "standard";
    if (normalized === "compact") return "compact";
  } catch {
    const normalized = raw.trim().replace(/^"|"$/g, "").toLowerCase();
    if (normalized === "standard") return "standard";
    if (normalized === "compact") return "compact";
  }
  return null;
}

export function parseProductCardDensity(
  raw: string | null | undefined
): ProductCardDensity {
  return parseExplicitProductCardDensity(raw) ?? DEFAULT_PRODUCT_CARD_DENSITY;
}

