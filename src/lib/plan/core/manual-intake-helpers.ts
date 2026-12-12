import {
  extractRegistrableDomain,
  isFreeEmailDomain,
  normalizeEmail,
} from "./domain-extractor";

export interface DerivedManualIntakeHints {
  companyName: string | null;
  website: string | null;
  derivedFromEmailOrWebsite: boolean;
  errorReason: string | null;
}

function titleCaseDomainLabel(domain: string): string {
  const stem = domain.split(".")[0] || domain;
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Resolves manual company intake when Sales only knows a corporate email (e.g. `info@nirvasian.com`)
 * or a website domain without knowing the full legal company name yet.
 * Rejects free personal webmail domains (gmail/yahoo/hotmail) if company name is omitted.
 */
export function deriveManualIntakeHints(input: {
  companyName?: string | null;
  email?: string | null;
  website?: string | null;
}): DerivedManualIntakeHints {
  const cleanName = (input.companyName || "").trim().replace(/\s+/g, " ");
  const cleanWebsite = (input.website || "").trim();
  const normEmail = normalizeEmail(input.email);

  let derivedWebsite: string | null = cleanWebsite || null;
  let corporateDomain: string | null = null;

  if (cleanWebsite) {
    const dom = extractRegistrableDomain(cleanWebsite).domain;
    if (dom) corporateDomain = dom;
  }

  if (!corporateDomain && normEmail) {
    if (!isFreeEmailDomain(normEmail)) {
      const atIdx = normEmail.indexOf("@");
      if (atIdx > 0) {
        const dom = extractRegistrableDomain(normEmail.slice(atIdx + 1)).domain;
        if (dom) {
          corporateDomain = dom;
          if (!derivedWebsite) {
            derivedWebsite = `https://${dom}`;
          }
        }
      }
    }
  }

  if (cleanName.length >= 2) {
    return {
      companyName: cleanName,
      website: derivedWebsite,
      derivedFromEmailOrWebsite: false,
      errorReason: null,
    };
  }

  if (corporateDomain) {
    const guessedName = titleCaseDomainLabel(corporateDomain);
    if (guessedName.length >= 2) {
      return {
        companyName: guessedName,
        website: derivedWebsite || `https://${corporateDomain}`,
        derivedFromEmailOrWebsite: true,
        errorReason: null,
      };
    }
  }

  if (normEmail && isFreeEmailDomain(normEmail)) {
    return {
      companyName: null,
      website: derivedWebsite,
      derivedFromEmailOrWebsite: false,
      errorReason:
        "Please enter Company Name (personal webmail like Gmail cannot identify the company automatically).",
    };
  }

  return {
    companyName: null,
    website: derivedWebsite,
    derivedFromEmailOrWebsite: false,
    errorReason:
      "Please enter a Company Name, corporate Email (e.g. info@company.com), or Website.",
  };
}
