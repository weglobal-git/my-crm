import { ContactStatus, ContactType } from "@prisma/client";
import { normalizeCountryName } from "@/lib/data/countries";
import { matchesSmartSearch } from "@/lib/smart-search";
import type { AccountTargetPaceSummary } from "@/lib/target-pace";

export interface AccountCardDTO {
  id: string;
  displayName: string | null;
  name: string;
  status: ContactStatus;
  type: ContactType;
  country: string | null;
  starRating: number;
  successRate: number;
  wonDealsCount: number;
  totalDealsCount: number;
  hasAiSummary?: boolean;
  targetPace?: AccountTargetPaceSummary | null;
  revision: string; // server-issued ordering token, updatedAt ISO string
}

export function calculateSuccessRate(wonDealsCount: number, totalDealsCount: number): number {
  if (totalDealsCount <= 0) return 0;
  return Math.round((wonDealsCount / totalDealsCount) * 100);
}

export function accountMatchesFilters(
  account: {
    displayName?: string | null;
    name: string;
    status: ContactStatus;
    type: ContactType;
    country?: string | null;
  },
  filters: {
    status?: ContactStatus | "ALL";
    type?: ContactType | "ALL";
    types?: (ContactType | string)[];
    country?: string;
    countries?: string[];
    search?: string;
  }
): boolean {
  if (filters.status && filters.status !== "ALL" && account.status !== filters.status) {
    return false;
  }

  // Multi-type selection handling
  if (filters.types && filters.types.length > 0) {
    if (filters.types.length === 1 && filters.types[0] === "__NONE__") {
      return false;
    }
    const match = filters.types.some(
      (t) => t.toLowerCase() === account.type.toLowerCase()
    );
    if (!match) return false;
  } else if (filters.type && filters.type !== "ALL" && account.type !== filters.type) {
    return false;
  }

  // Multi-country selection handling
  if (filters.countries && filters.countries.length > 0) {
    if (filters.countries.length === 1 && filters.countries[0] === "__NONE__") {
      return false;
    }
    const accCountry = (account.country || "").trim().toLowerCase();
    const accNorm = normalizeCountryName(account.country).toLowerCase();
    const match = filters.countries.some((c) => {
      const fc = c.trim().toLowerCase();
      const fn = normalizeCountryName(c).toLowerCase();
      return accCountry === fc || accNorm === fn;
    });
    if (!match) return false;
  } else if (filters.country && filters.country !== "ALL" && filters.country.trim()) {
    const accCountry = (account.country || "").trim().toLowerCase();
    const filterCountry = filters.country.trim().toLowerCase();
    const accNorm = normalizeCountryName(account.country).toLowerCase();
    const filterNorm = normalizeCountryName(filters.country).toLowerCase();
    if (accCountry !== filterCountry && accNorm !== filterNorm) {
      return false;
    }
  }

  if (filters.search && filters.search.trim()) {
    if (
      !matchesSmartSearch(
        [account.displayName, account.name, account.country, account.type],
        filters.search
      )
    ) {
      return false;
    }
  }
  return true;
}
