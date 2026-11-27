import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";
import { getQuotations } from "@/lib/actions/quotation";
import { getProductBrands, getProductCategories } from "@/lib/actions/product";
import { QuotationHistoryView } from "@/components/quotation/QuotationHistoryView";

export const dynamic = "force-dynamic";

export default async function QuotationPage() {
  const session = await getServerSession(authOptions);

  if (!session?.user) {
    redirect("/");
  }

  const { id: userId, role } = session.user as { id: string; role: string };

  if (role !== "ADMIN") {
    const visibleKeys = await getUserVisibleMenuKeys(userId);
    if (!visibleKeys.includes("quotation")) {
      redirect("/");
    }
  }

  const [historyData, categories, brands] = await Promise.all([
    getQuotations({ limit: 200 }),
    getProductCategories().catch(() => []),
    getProductBrands().catch(() => []),
  ]);

  return (
    <QuotationHistoryView
      initialQuotations={historyData.quotations}
      initialStats={historyData.stats}
      initialCustomerFilters={historyData.customerFilters}
      availableCategories={categories}
      availableBrands={brands}
      actorId={userId}
      actorRole={role}
    />
  );
}
