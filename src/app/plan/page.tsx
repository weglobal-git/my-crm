import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Legacy /plan route — permanently forwards to /radar while preserving query params
 * so existing bookmarks, OAuth redirects, and deep links never 404.
 */
export default async function LegacyExportPlanRedirectPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const qs = new URLSearchParams();
  if (resolved) {
    for (const [key, value] of Object.entries(resolved)) {
      if (typeof value === "string") {
        qs.set(key, value);
      } else if (Array.isArray(value)) {
        for (const v of value) qs.append(key, v);
      }
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  redirect(`/radar${suffix}`);
}
