import React from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getPublicCatalogSheetById } from "@/lib/plan/outreach-tracking-server";
import { PublicCarebeauCatalogView } from "@/components/plan/public/PublicCarebeauCatalogView";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await props.params;
  const sheet = await getPublicCatalogSheetById(id);
  if (!sheet) {
    return { title: "Carebeau Partner Sheet — SB Interlab Thailand" };
  }
  return {
    title: `Carebeau for ${sheet.companyName} | SB Interlab Thailand`,
    description: `Factory-direct Thai body, spa & personal care distribution overview prepared for ${sheet.companyName} (${sheet.countryName}).`,
    robots: { index: false, follow: false },
  };
}

export default async function PublicCatalogSheetPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await props.params;
  const sheet = await getPublicCatalogSheetById(id);
  if (!sheet) {
    notFound();
  }
  return <PublicCarebeauCatalogView catalogId={id} sheet={sheet} />;
}
