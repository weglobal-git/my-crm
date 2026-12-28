import { redirect } from "next/navigation";
import { getCachedServerSession } from "@/lib/auth";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";
import {
  getCachedInitialCompanies,
  getContactActor,
  getCompanyTypes,
  getCompanyCountries,
} from "@/lib/actions/contact";
import { ContactView } from "@/components/contact/ContactView";
import { getStoredAccountCardDensityServer } from "@/lib/contact/account-card-density-server";

// Preload and render Account & Person view with lightweight SSR
export const dynamic = "force-dynamic";

export default async function ContactPage({
  searchParams,
}: {
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await getCachedServerSession();

  if (!session?.user) {
    redirect("/");
  }

  // Preload actor first to avoid duplicate user lookup in companies query
  const actor = await getContactActor(session);

  if (actor.role !== "ADMIN") {
    const visibleKeys = await getUserVisibleMenuKeys(actor.id);
    if (!visibleKeys.includes("contact")) {
      redirect("/");
    }
  }

  // Preload companies, types, countries, density preference, and searchParams concurrently
  const [companiesResult, initialTypes, initialCountries, initialCardDensity, resolvedSearchParams] =
    await Promise.all([
      getCachedInitialCompanies(actor),
      getCompanyTypes(),
      getCompanyCountries(),
      getStoredAccountCardDensityServer(actor.id),
      searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
    ]);

  const rawAccountId = resolvedSearchParams.accountId;
  const rawTab = resolvedSearchParams.tab;
  const rawContactId = resolvedSearchParams.contactId;
  const initialDeepLink =
    typeof rawAccountId === "string" && rawAccountId.trim()
      ? {
          accountId: rawAccountId.trim(),
          tab: typeof rawTab === "string" && rawTab.trim() ? rawTab.trim() : undefined,
          contactId:
            typeof rawContactId === "string" && rawContactId.trim()
              ? rawContactId.trim()
              : undefined,
        }
      : null;

  const { companies, stats, total } = companiesResult;

  return (
    <ContactView
      initialCompanies={companies}
      initialStats={stats}
      initialTotal={total}
      initialTypes={initialTypes}
      initialCountries={initialCountries}
      initialCardDensity={initialCardDensity}
      initialDeepLink={initialDeepLink}
      actorId={actor.id}
    />
  );
}

