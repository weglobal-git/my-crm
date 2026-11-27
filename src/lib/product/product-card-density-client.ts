import {
  DEFAULT_PRODUCT_CARD_DENSITY,
  PRODUCT_CARD_DENSITY_COOKIE_PREFIX,
  PRODUCT_CARD_DENSITY_MAX_AGE,
  getProductCardDensityStorageKey,
  parseExplicitProductCardDensity,
  parseProductCardDensity,
  type ProductCardDensity,
} from "./product-card-density-shared";

export {
  DEFAULT_PRODUCT_CARD_DENSITY,
  PRODUCT_CARD_DENSITY_COOKIE_PREFIX,
  PRODUCT_CARD_DENSITY_MAX_AGE,
  getProductCardDensityStorageKey,
  parseExplicitProductCardDensity,
  parseProductCardDensity,
  type ProductCardDensity,
};

/**
 * Synchronous client helper to read user's product row density preference
 * from localStorage or document.cookie, defaulting to "compact".
 */
export function getStoredProductCardDensityClient(userId: string): ProductCardDensity {
  if (typeof window === "undefined" || !userId) return DEFAULT_PRODUCT_CARD_DENSITY;

  const key = getProductCardDensityStorageKey(userId);

  // 1. Try reading from localStorage (fastest)
  try {
    const rawLocal = localStorage.getItem(key);
    const parsedLocal = parseExplicitProductCardDensity(rawLocal);
    if (parsedLocal) return parsedLocal;
  } catch {
    // Ignore localStorage access errors
  }

  // 2. Fallback to document.cookie
  try {
    const cookies = document.cookie ? document.cookie.split("; ") : [];
    const prefix = `${key}=`;
    const cookieMatch = cookies.find((row) => row.startsWith(prefix));
    if (cookieMatch) {
      const rawCookie = cookieMatch.substring(prefix.length);
      const parsedCookie = parseExplicitProductCardDensity(rawCookie);
      if (parsedCookie) return parsedCookie;
    }
  } catch {
    // Ignore cookie access errors
  }

  return DEFAULT_PRODUCT_CARD_DENSITY;
}

/**
 * Synchronous client helper to persist user's product row density preference
 * in both localStorage and document.cookie (for 0ms SSR hydration).
 */
export function saveStoredProductCardDensityClient(
  userId: string,
  density: ProductCardDensity
): void {
  if (typeof window === "undefined" || !userId) return;

  const key = getProductCardDensityStorageKey(userId);
  const sanitized: ProductCardDensity = density === "standard" ? "standard" : "compact";

  try {
    localStorage.setItem(key, sanitized);
  } catch {
    // Ignore localStorage write errors
  }

  try {
    document.cookie = `${key}=${encodeURIComponent(sanitized)}; path=/; max-age=${PRODUCT_CARD_DENSITY_MAX_AGE}; SameSite=Lax`;
  } catch {
    // Ignore cookie write errors
  }
}

