import { getCachedServerSession } from "@/lib/auth";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Quotation History now lives directly inside /product (Quotation -> History tab).
 * Keep /quotations as a clean redirect so old links and bookmarks continue to work.
 */
export default async function QuotationPage() {
  const session = await getCachedServerSession();

  if (!session?.user) {
    redirect("/");
  }

  redirect("/product?quotation=history");
}
