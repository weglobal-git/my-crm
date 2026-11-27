"use server";

import prisma from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";

export async function getCompanies() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  if (session.user.role !== "ADMIN") {
    const visibleKeys = await getUserVisibleMenuKeys(session.user.id);
    if (!visibleKeys.includes("contact") && !visibleKeys.includes("pipeline.information")) {
      return [];
    }
  }

  const companies = await prisma.company.findMany({
    select: {
      id: true,
      name: true,
      displayName: true,
      contacts: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  return companies.sort((a, b) => {
    const nameA = (a.displayName || a.name || "").trim();
    const nameB = (b.displayName || b.name || "").trim();
    return nameA.localeCompare(nameB, undefined, { sensitivity: "base" });
  });
}

