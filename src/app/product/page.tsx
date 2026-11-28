import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";
import {
  getCachedInitialProducts,
  getProductCategories,
  getProductBrands,
} from "@/lib/actions/product";
import { ProductView } from "@/components/product/ProductView";
import { getStoredProductCardDensityServer } from "@/lib/product/product-card-density-server";

export const dynamic = "force-dynamic";

export default async function ProductPage() {
  const session = await getServerSession(authOptions);

  if (!session?.user) {
    redirect("/");
  }

  const { id: userId, role } = session.user as { id: string; role: string };

  // Enforce permission BEFORE querying product data so unauthorized users redirect cleanly instead of throwing Forbidden
  if (role !== "ADMIN") {
    const visibleKeys = await getUserVisibleMenuKeys(userId);
    if (
      !visibleKeys.includes("product") &&
      !visibleKeys.includes("quotation") &&
      !visibleKeys.includes("pipeline.information")
    ) {
      redirect("/");
    }
  }

  // Run taxonomy preload and density preference in parallel
  const [categories, brands, initialCardDensity] = await Promise.all([
    getProductCategories(),
    getProductBrands(),
    getStoredProductCardDensityServer(userId),
  ]);

  const defaultCategories = categories.filter((c) => c.isDefault).map((c) => c.category);
  const defaultBrands = brands.filter((b) => b.isDefault).map((b) => b.brand);

  const productsResult = await getCachedInitialProducts({
    categories: defaultCategories.length > 0 ? defaultCategories : undefined,
    brands: defaultBrands.length > 0 ? defaultBrands : undefined,
  });

  const { products, stats, total } = productsResult;

  return (
    <ProductView
      initialProducts={products}
      initialStats={stats}
      initialTotal={total}
      initialCategories={categories}
      initialBrands={brands}
      initialCardDensity={initialCardDensity}
      actorId={userId}
    />
  );
}
