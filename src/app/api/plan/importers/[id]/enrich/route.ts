import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets, incrementSearchApiUsage } from "@/lib/plan/config";
import { getCountryConfig } from "@/lib/plan/constants";
import {
  enrichEntityContactsWaterfall,
  type EnrichEntityContactsResult,
} from "@/lib/plan/core/contact-enrichment";
import {
  doesEmailMatchRootDomain,
  extractRegistrableDomain,
  isPrivateOrLoopbackHost,
  isRoleInboxEmail,
} from "@/lib/plan/core/domain-extractor";
import {
  isLocationStrictlyInCountry,
  isPlaceholderContactName,
  normalizeEntityName,
} from "@/lib/plan/core/entity-normalizer";
import { upsertEntityContact } from "@/lib/plan/core/entity-resolver";
import { recomputeExportEntityRollups } from "@/lib/plan/core/rollup-recomputer";
import {
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
} from "@/lib/plan/core/survivorship-merger";
import {
  extractCleanEmailFromHtml,
  extractDistinctiveCompanyTokens,
  isParkedOrExpiredSite,
  parseCleanLinkedInContact,
  verifyLinkedInProfileMatch,
} from "@/lib/plan/importer-connectors";
import {
  resolveImporterEntityById,
  type ResolvedImporterEntity,
} from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

const PHONE_HTML_REGEX = /(?:tel:|phone|whatsapp|call)[^\d+]{0,12}(\+?\d[\d\s\-()]{8,18}\d)/i;
const ISO_DATE_LOOKALIKE = /^\d{4}[-/]\d{2}[-/]\d{2}$/;

function cleanExtractedPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 28);
  if (ISO_DATE_LOOKALIKE.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 16) return null;
  if (/^20[12]\d\d{4}$/.test(digits)) return null;
  return trimmed;
}

async function probeSinglePageSafe(urlStr: string): Promise<{
  reachable: boolean;
  statusCode: number;
  email: string | null;
  phone: string | null;
}> {
  const normalizedUrl = /^https?:\/\//i.test(urlStr) ? urlStr : `https://${urlStr}`;
  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return { reachable: false, statusCode: 0, email: null, phone: null };
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    isPrivateOrLoopbackHost(parsed.hostname)
  ) {
    return { reachable: false, statusCode: 0, email: null, phone: null };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(parsed.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; SBInterlabCRM/1.0)" },
      cache: "no-store",
    });
    if (!res.ok) return { reachable: false, statusCode: res.status, email: null, phone: null };
    const finalUrl = res.url || parsed.toString();
    try {
      if (isPrivateOrLoopbackHost(new URL(finalUrl).hostname)) {
        return { reachable: false, statusCode: 0, email: null, phone: null };
      }
    } catch {
      return { reachable: false, statusCode: 0, email: null, phone: null };
    }
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("text/html") && !ct.includes("text/plain")) {
      return {
        reachable: !isParkedOrExpiredSite(finalUrl, ""),
        statusCode: res.status,
        email: null,
        phone: null,
      };
    }
    const html = (await res.text()).slice(0, 140_000);
    if (isParkedOrExpiredSite(finalUrl, html)) {
      return { reachable: false, statusCode: 410, email: null, phone: null };
    }
    const email = extractCleanEmailFromHtml(html, finalUrl);
    const phoneMatch = PHONE_HTML_REGEX.exec(html);
    const phone = cleanExtractedPhone(phoneMatch?.[1]);
    return { reachable: true, statusCode: res.status, email, phone };
  } catch {
    return { reachable: false, statusCode: 0, email: null, phone: null };
  } finally {
    clearTimeout(timeout);
  }
}

async function probeWebsiteContactsSafe(urlStr: string): Promise<{
  reachable: boolean;
  statusCode: number;
  resolvedUrl: string | null;
  email: string | null;
  phone: string | null;
}> {
  let effectiveUrl = /^https?:\/\//i.test(urlStr) ? urlStr : `https://${urlStr}`;
  let main = await probeSinglePageSafe(effectiveUrl);

  if (!main.reachable && main.statusCode === 404) {
    try {
      const originUrl = `${new URL(effectiveUrl).origin}/`;
      if (originUrl !== effectiveUrl) {
        const rootProbe = await probeSinglePageSafe(originUrl);
        if (rootProbe.reachable) {
          main = rootProbe;
          effectiveUrl = originUrl;
        }
      }
    } catch {
      // ignore
    }
  }

  if (!main.reachable || main.email) {
    return { ...main, resolvedUrl: main.reachable ? effectiveUrl : null };
  }

  try {
    const origin = new URL(effectiveUrl).origin;
    for (const suffix of ["/contact", "/contact-us"]) {
      const sub = await probeSinglePageSafe(`${origin}${suffix}`);
      if (sub.reachable && (sub.email || sub.phone)) {
        return {
          reachable: true,
          statusCode: main.statusCode,
          resolvedUrl: effectiveUrl,
          email: sub.email || main.email,
          phone: main.phone || sub.phone,
        };
      }
    }
  } catch {
    // ignore
  }

  return { ...main, resolvedUrl: effectiveUrl };
}

async function runSerpGoogleQuery(
  query: string,
  gl: string
): Promise<Array<Record<string, unknown>>> {
  const secrets = await getResolvedExportApiSecrets();
  if (!secrets.searchApiKey) {
    return [];
  }
  if (secrets.searchApiUsedCount >= secrets.searchApiMonthlyBudget) {
    throw new Error(
      "Market Search monthly credit cap reached. Increase EXPORT_SEARCH_MONTHLY_BUDGET in .env."
    );
  }
  const base =
    secrets.searchProvider === "serpapi"
      ? "https://serpapi.com/search.json"
      : "https://www.searchapi.io/api/v1/search";
  const url = new URL(base);
  url.searchParams.set("api_key", secrets.searchApiKey);
  url.searchParams.set("engine", "google");
  url.searchParams.set("q", query);
  url.searchParams.set("gl", gl);
  url.searchParams.set("hl", "en");
  url.searchParams.set("num", "10");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 18_000);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`Search HTTP ${res.status}`);
    const json = (await res.json()) as Record<string, unknown>;
    if (typeof json.error === "string" && json.error) throw new Error(json.error);
    await incrementSearchApiUsage(1);
    return (Array.isArray(json.organic_results) ? json.organic_results : []) as Record<
      string,
      unknown
    >[];
  } finally {
    clearTimeout(timeout);
  }
}

function toMutableState(
  entity: Pick<
    ResolvedImporterEntity,
    | "countryCode"
    | "canonicalName"
    | "normalizedName"
    | "rootDomain"
    | "verificationStatus"
    | "importExperience"
    | "entityRole"
    | "factoryFit"
    | "obmFit"
    | "oemFit"
    | "website"
    | "phone"
    | "whatsappDigits"
    | "generalEmail"
    | "address"
    | "city"
    | "qualificationSummaryTh"
    | "aiOriginsJson"
    | "aiPitchesByProductJson"
    | "provenOriginsJson"
    | "fieldProvenanceJson"
    | "lockedFields"
  >
): ExportEntityMutableState {
  const derivedRootDomain =
    entity.rootDomain ??
    (entity.website ? extractRegistrableDomain(entity.website).domain : null);
  return {
    countryCode: entity.countryCode,
    canonicalName: entity.canonicalName,
    normalizedName: entity.normalizedName,
    rootDomain: derivedRootDomain,
    verificationStatus: entity.verificationStatus,
    importExperience: entity.importExperience,
    entityRole: entity.entityRole,
    factoryFit: entity.factoryFit,
    obmFit: entity.obmFit,
    oemFit: entity.oemFit,
    website: entity.website,
    phone: entity.phone,
    whatsappDigits: entity.whatsappDigits,
    generalEmail: entity.generalEmail,
    address: entity.address,
    city: entity.city,
    qualificationSummaryTh: entity.qualificationSummaryTh,
    aiOriginsJson: Array.isArray(entity.aiOriginsJson) ? (entity.aiOriginsJson as string[]) : [],
    aiPitchesByProductJson:
      entity.aiPitchesByProductJson &&
      typeof entity.aiPitchesByProductJson === "object" &&
      !Array.isArray(entity.aiPitchesByProductJson)
        ? (entity.aiPitchesByProductJson as Record<string, unknown>)
        : null,
    provenOriginsJson: Array.isArray(entity.provenOriginsJson)
      ? (entity.provenOriginsJson as string[])
      : [],
    fieldProvenanceJson:
      entity.fieldProvenanceJson &&
      typeof entity.fieldProvenanceJson === "object" &&
      !Array.isArray(entity.fieldProvenanceJson)
        ? (entity.fieldProvenanceJson as unknown as FieldProvenanceMap)
        : {},
    lockedFields: entity.lockedFields,
  };
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePlanAdmin();
    const { id } = await context.params;
    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer entity not found" }, { status: 404 });
    }

    const now = new Date();
    const cfg = getCountryConfig(entity.countryCode);
    const distinctiveTokens = extractDistinctiveCompanyTokens(entity.canonicalName);
    const secrets = await getResolvedExportApiSecrets();

    // Step 1 (PRIMARY): 4-Stage Contact Enrichment Waterfall (Website -> Hunter 90d -> Apollo 180d)
    // Runs BEFORE falling back to Google Places / SerpApi!
    let waterfallResult: EnrichEntityContactsResult = await enrichEntityContactsWaterfall(
      prisma,
      entity.id,
      {
        hunterApiKey: secrets.hunterApiKey,
        apolloApiKey: secrets.apolloApiKey,
        actorUserId: ctx.userId,
        now,
      }
    );

    const refreshedAfterWaterfall = await prisma.exportEntity.findUnique({
      where: { id: entity.id },
    });
    const currentEntity = refreshedAfterWaterfall ?? entity;
    const hadDomainBeforeFallback = Boolean(currentEntity.rootDomain || currentEntity.website);

    let state = toMutableState(currentEntity);
    let nextWebsiteFailCount = currentEntity.websiteFailCount;
    let fallbackMutatedEntity = false;

    // Step 2 (FALLBACK): Google Places lookup (T6_GOOGLE_PLACES) ONLY if phone/address/website still missing
    if ((!state.phone || !state.address || !state.website) && secrets.googlePlacesKey) {
      try {
        const cleanName = entity.canonicalName
          .replace(/\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?)\b/gi, "")
          .trim();
        const queries = [
          `${entity.canonicalName} ${cfg.name}`,
          `${cleanName} ${cfg.majorCity} ${cfg.name}`,
        ];
        for (const q of queries) {
          if (state.phone && state.website && state.address) break;
          const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
            q
          )}&key=${encodeURIComponent(secrets.googlePlacesKey)}`;
          const res = await fetch(url, { cache: "no-store" });
          if (!res.ok) continue;
          const j = (await res.json()) as { results?: Array<Record<string, unknown>> };
          const top = (j.results || []).find((cand) => {
            const candName = String(cand.name || "").toLowerCase();
            const candAddr = String(cand.formatted_address || "");
            if (cand.business_status === "CLOSED_PERMANENTLY") return false;
            if (!isLocationStrictlyInCountry(entity.countryCode, { address: candAddr })) {
              return false;
            }
            if (distinctiveTokens.length === 0) {
              const normTarget = normalizeEntityName(entity.canonicalName);
              return normTarget.length >= 4 && candName.includes(normTarget);
            }
            return distinctiveTokens.every((tok) => candName.includes(tok));
          });

          if (top) {
            let candAddress: string | undefined;
            if (top.formatted_address) {
              const addrStr = String(top.formatted_address);
              const firstSeg = addrStr.split(",")[0] || "";
              const startsWithOtherEntity =
                /\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|holding|inc\.?|corp\.?)\b/i.test(firstSeg) &&
                distinctiveTokens.length > 0 &&
                !distinctiveTokens.some((tok) => firstSeg.toLowerCase().includes(tok));
              if (!startsWithOtherEntity) candAddress = addrStr;
            }

            let candPhone: string | undefined;
            let candWebsite: string | undefined;
            if (top.place_id) {
              const detUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
                String(top.place_id)
              )}&fields=international_phone_number,website&key=${encodeURIComponent(
                secrets.googlePlacesKey
              )}`;
              const detRes = await fetch(detUrl, { cache: "no-store" });
              if (detRes.ok) {
                const det = (await detRes.json()) as {
                  result?: { international_phone_number?: string; website?: string };
                };
                const rawPhone = det.result?.international_phone_number || null;
                const rawWeb = det.result?.website || null;
                if (
                  isLocationStrictlyInCountry(entity.countryCode, {
                    address: String(top.formatted_address || ""),
                    phone: rawPhone,
                    website: rawWeb,
                  })
                ) {
                  if (rawPhone) candPhone = rawPhone;
                  if (rawWeb && extractRegistrableDomain(rawWeb).domain) candWebsite = rawWeb;
                }
              }
            }

            const placesMerge = mergeEntityFields(
              state,
              {
                ...(candAddress ? { address: candAddress } : {}),
                ...(candPhone ? { phone: candPhone } : {}),
                ...(candWebsite ? { website: candWebsite } : {}),
              },
              "T6_GOOGLE_PLACES",
              now,
              { sourceLabel: "GOOGLE_PLACES" }
            );
            state = placesMerge.merged;
            fallbackMutatedEntity = true;
            break;
          }
        }
      } catch {
        // Non-fatal; continue waterfall
      }
    }

    // Step 3 (FALLBACK): Official website search via SerpApi ONLY if still missing
    let discoveredWebEmail: string | null = null;
    if (!state.website && secrets.searchApiKey) {
      try {
        const webResults = await runSerpGoogleQuery(
          `"${entity.canonicalName}" ${cfg.name}`,
          cfg.gl
        );
        for (const r of webResults.slice(0, 5)) {
          const link = String(r.link || "").trim();
          const title = String(r.title || "");
          if (!link || !extractRegistrableDomain(link).domain) continue;
          if (!isLocationStrictlyInCountry(entity.countryCode, { address: cfg.name, website: link })) {
            continue;
          }
          const hay = `${title} ${link}`.toLowerCase();
          if (distinctiveTokens.length > 0 && !distinctiveTokens.some((t) => hay.includes(t))) {
            continue;
          }
          const probe = await probeWebsiteContactsSafe(link);
          if (!probe.reachable) continue;
          nextWebsiteFailCount = 0;
          discoveredWebEmail = discoveredWebEmail || probe.email;
          const serpMerge = mergeEntityFields(
            state,
            {
              website: probe.resolvedUrl || link,
              ...(probe.email ? { generalEmail: probe.email } : {}),
              ...(probe.phone ? { phone: probe.phone } : {}),
            },
            "T7_AI_AGENT",
            now,
            { sourceLabel: "SERP_WEBSITE_PROBE" }
          );
          state = serpMerge.merged;
          fallbackMutatedEntity = true;
          break;
        }
      } catch {
        // Continue waterfall
      }
    }

    if (fallbackMutatedEntity) {
      await prisma.exportEntity.update({
        where: { id: entity.id },
        data: {
          website: state.website ?? null,
          rootDomain: state.rootDomain ?? null,
          phone: state.phone ?? null,
          whatsappDigits: state.whatsappDigits ?? null,
          generalEmail: state.generalEmail ?? null,
          address: state.address ?? null,
          city: state.city ?? null,
          fieldProvenanceJson: (state.fieldProvenanceJson ?? {}) as unknown as Prisma.InputJsonValue,
          websiteFailCount: nextWebsiteFailCount,
          enrichedAt: now,
        },
      });
    }

    // If fallback newly discovered a domain that was absent in Step 1, run the contact waterfall on it!
    const newlyDiscoveredDomain = !hadDomainBeforeFallback && Boolean(state.rootDomain || state.website);
    if (newlyDiscoveredDomain) {
      waterfallResult = await enrichEntityContactsWaterfall(prisma, entity.id, {
        hunterApiKey: secrets.hunterApiKey,
        apolloApiKey: secrets.apolloApiKey,
        actorUserId: ctx.userId,
        now,
      });
      const postFollowup = await prisma.exportEntity.findUnique({ where: { id: entity.id } });
      if (postFollowup) {
        state = toMutableState(postFollowup);
      }
    }

    const effectiveRootDomain = state.rootDomain ?? null;

    // Persist discovered corporate role inbox contact via upsertEntityContact (respects survivorship + lockedFields)
    if (
      discoveredWebEmail &&
      effectiveRootDomain &&
      doesEmailMatchRootDomain(discoveredWebEmail, effectiveRootDomain) &&
      isRoleInboxEmail(discoveredWebEmail)
    ) {
      await upsertEntityContact(
        prisma,
        entity.id,
        {
          contactType: "ROLE_INBOX",
          email: discoveredWebEmail,
          emailStatus: "UNVERIFIED",
          sourceProvider: "WEBSITE_SCRAPE",
          confidence: 65,
        },
        "T7_AI_AGENT",
        {
          entityRootDomain: effectiveRootDomain,
          countryCode: entity.countryCode,
          fetchedAt: now,
        }
      );
      fallbackMutatedEntity = true;
    }

    const existingActivePersons = await prisma.exportEntityContact.count({
      where: { entityId: entity.id, contactType: "PERSON", employmentStatus: "ACTIVE" },
    });

    // Step 4 (FALLBACK): Strict Exact-Company + Country-Locked LinkedIn X-Ray via SerpApi
    // ONLY runs when Stage A/B/C waterfall found 0 active PERSON decision-makers!
    let upsertedBuyers = 0;
    if (existingActivePersons === 0 && secrets.searchApiKey) {
      try {
        const cleanCompany = entity.canonicalName
          .replace(/\b(sdn\.?\s*bhd\.?|pte\.?\s*ltd\.?|co\.?,?\s*ltd\.?|inc\.?|llc|corp\.?)\b/gi, "")
          .trim();
        const liSub =
          entity.countryCode.toLowerCase() === "gb" ? "uk" : entity.countryCode.toLowerCase();
        const liQuery = `(site:${liSub}.linkedin.com/in OR site:www.linkedin.com/in) "${cleanCompany}" ("Import" OR "Buyer" OR "Procurement" OR "Purchasing" OR "Brand Manager" OR "Managing Director" OR "Director" OR "Manager")`;
        const liResults = await runSerpGoogleQuery(liQuery, cfg.gl);

        for (const r of liResults.slice(0, 6)) {
          const link = String(r.link || "").trim();
          const rawTitle = String(r.title || "")
            .replace(/\s*\|\s*LinkedIn.*$/i, "")
            .trim();
          const snippet = String(r.snippet || "").trim();

          if (
            !verifyLinkedInProfileMatch({
              companyName: entity.canonicalName,
              countryCode: entity.countryCode,
              linkedinUrl: link,
              title: rawTitle,
              snippet,
            })
          ) {
            continue;
          }

          const parsed = parseCleanLinkedInContact(rawTitle, snippet, link);
          if (isPlaceholderContactName(parsed.name)) continue;

          const contactRes = await upsertEntityContact(
            prisma,
            entity.id,
            {
              contactType: "PERSON",
              fullName: parsed.name,
              jobTitle: parsed.title,
              linkedinUrl: link,
              sourceProvider: "SERP_LINKEDIN",
              confidence: 70,
              providerSignalsJson: parsed.snippet ? { snippet: parsed.snippet } : undefined,
            },
            "T7_AI_AGENT",
            {
              entityRootDomain: effectiveRootDomain,
              countryCode: entity.countryCode,
              fetchedAt: now,
            }
          );
          if (contactRes.action !== "SKIPPED") {
            upsertedBuyers++;
            fallbackMutatedEntity = true;
          }
        }
      } catch {
        // Allow partial enrichment
      }
    }

    // Recompute baseFitScore & rollups transactionally if fallback modified entity/contacts
    if (fallbackMutatedEntity) {
      await recomputeExportEntityRollups(prisma, [entity.id]);
    }

    const activeBuyersCount = await prisma.exportEntityContact.count({
      where: { entityId: entity.id, contactType: "PERSON", employmentStatus: "ACTIVE" },
    });

    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      entityId: entity.id,
      website: state.website ?? null,
      phone: state.phone ?? null,
      email: state.generalEmail ?? null,
      whatsappDigits: state.whatsappDigits ?? null,
      decisionMakersCount: Math.max(activeBuyersCount, upsertedBuyers),
      waterfall: {
        stagesRun: waterfallResult.stagesRun,
        websitePagesChecked: Number(waterfallResult.websitePagesChecked),
        websiteBlockedCaptcha: Boolean(waterfallResult.websiteBlockedCaptcha),
        hunterCacheHit: Boolean(waterfallResult.hunterCacheHit),
        apolloCacheHit: Boolean(waterfallResult.apolloCacheHit),
        contactsCreated: Number(waterfallResult.contactsCreated),
        contactsUpdated: Number(waterfallResult.contactsUpdated),
        verifiedEmailsCount: Number(waterfallResult.verifiedEmailsCount),
        departedContactsMarked: Number(waterfallResult.departedContactsMarked),
        estimatedCostUsd: Number(waterfallResult.estimatedCostUsd),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Enrichment failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : msg.includes("not configured") || msg.includes("cap reached")
            ? 400
            : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
