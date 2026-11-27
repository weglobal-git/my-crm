import "server-only";
import { cookies } from "next/headers";
import {
  DEFAULT_PRODUCT_CARD_DENSITY,
  getProductCardDensityStorageKey,
  parseProductCardDensity,
  type ProductCardDensity,
} from "./product-card-density-shared";

/**
 * Server-side helper to read user's product row density preference from cookies.
 * Defaults to "compact" when unset.
 */
export async function getStoredProductCardDensityServer(
  userId: string
): Promise<ProductCardDensity> {
  if (!userId) return DEFAULT_PRODUCT_CARD_DENSITY;
  try {
    const cookieStore = await cookies();
    const cookieKey = getProductCardDensityStorageKey(userId);
    const raw = cookieStore.get(cookieKey)?.value;
    return parseProductCardDensity(raw);
  } catch {
    return DEFAULT_PRODUCT_CARD_DENSITY;
  }
}

