import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { invalidateCrmExportPlanTags } from "@/lib/cache/crm-cache";
import { requirePlanAdmin } from "@/lib/plan/auth";
import { getResolvedExportApiSecrets } from "@/lib/plan/config";
import { normalizeCountryCode } from "@/lib/plan/constants";
import { extractRegistrableDomain, isPrivateOrLoopbackHost } from "@/lib/plan/core/domain-extractor";
import { recomputeExportEntityRollups } from "@/lib/plan/core/rollup-recomputer";
import {
  mergeEntityFields,
  type ExportEntityMutableState,
  type FieldProvenanceMap,
} from "@/lib/plan/core/survivorship-merger";
import {
  heuristicQualifyImporter,
  type ImporterBusinessRole,
  type ImporterQualification,
} from "@/lib/plan/importer-qualifier";
import {
  pickPrimarySourceType,
  resolveImporterEntityById,
  type ResolvedImporterEntity,
} from "@/lib/plan/plan-snapshot";

export const dynamic = "force-dynamic";

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&quot;|&#39;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWebsiteSampleSafe(urlStr: string): Promise<{
  text: string;
  homeSucceeded: boolean;
}> {
  const normalizedUrl = /^https?:\/\//i.test(urlStr) ? urlStr : `https://${urlStr}`;
  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    return { text: "", homeSucceeded: false };
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    isPrivateOrLoopbackHost(parsed.hostname)
  ) {
    return { text: "", homeSucceeded: false };
  }

  const snippets: string[] = [];
  const fetchOne = async (target: string): Promise<{ text: string; ok: boolean }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const res = await fetch(target, {
        signal: controller.signal,
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; SBInterlabCRM/1.0)" },
        cache: "no-store",
      });
      if (!res.ok) return { text: "", ok: false };
      if (res.url) {
        try {
          const finalHost = new URL(res.url).hostname;
          if (isPrivateOrLoopbackHost(finalHost)) return { text: "", ok: false };
        } catch {
          return { text: "", ok: false };
        }
      }
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("text/html") && !ct.includes("text/plain")) {
        return { text: "", ok: true };
      }
      const html = (await res.text()).slice(0, 90_000);
      return { text: stripHtmlToText(html).slice(0, 3_000), ok: true };
    } catch {
      return { text: "", ok: false };
    } finally {
      clearTimeout(timer);
    }
  };

  const home = await fetchOne(parsed.toString());
  if (home.text) snippets.push(home.text);

  if (home.ok) {
    for (const sub of ["/about", "/about-us", "/brands"]) {
      if (snippets.join(" ").length >= 4_500) break;
      const subRes = await fetchOne(`${parsed.origin}${sub}`);
      if (subRes.text.length > 200) snippets.push(subRes.text.slice(0, 1_800));
    }
  }

  return {
    text: snippets.join("\n---\n").slice(0, 5_500),
    homeSucceeded: home.ok,
  };
}

function toMutableState(entity: ResolvedImporterEntity): ExportEntityMutableState {
  return {
    countryCode: entity.countryCode,
    canonicalName: entity.canonicalName,
    normalizedName: entity.normalizedName,
    rootDomain: entity.rootDomain,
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
    await requirePlanAdmin();
    const { id } = await context.params;
    const entity = await resolveImporterEntityById(id);
    if (!entity) {
      return NextResponse.json({ error: "Importer entity not found" }, { status: 404 });
    }

    const now = new Date();
    const primarySource = pickPrimarySourceType(entity.sources, entity.verificationStatus);
    const brands = Array.isArray(entity.carriedBrandsJson)
      ? (entity.carriedBrandsJson as string[])
      : [];
    const shipmentCount = entity.totalBlShipments || entity.totalActiveFdaSkus || null;

    const isProvenGovOrBl =
      entity.verificationStatus === "VERIFIED_GOV" ||
      entity.verificationStatus === "VERIFIED_BL" ||
      ["MY_NPRA", "SG_HSA", "BL_API", "BL_CSV", "VOLZA_API", "SEAIR_CSV", "EXIMNEXT_CSV"].includes(
        primarySource
      );

    let qualification: ImporterQualification;
    let usedGemini = false;
    let nextWebsiteFailCount = entity.websiteFailCount;

    if (isProvenGovOrBl) {
      qualification = heuristicQualifyImporter({
        companyName: entity.canonicalName,
        source: primarySource,
        shipmentCount,
        brands,
        websiteText: "",
      });
    } else {
      let websiteText = "";
      if (entity.website) {
        const sample = await fetchWebsiteSampleSafe(entity.website);
        websiteText = sample.text;
        // Law 2: NEVER null-clobber website on 403/5xx/timeout — track websiteFailCount instead!
        nextWebsiteFailCount = sample.homeSucceeded ? 0 : entity.websiteFailCount + 1;
      }

      const secrets = await getResolvedExportApiSecrets();
      if (secrets.geminiApiKey && websiteText.length >= 120) {
        try {
          const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");
          const schema = {
            type: "OBJECT",
            properties: {
              businessRole: {
                type: "STRING",
                enum: [
                  "IMPORTER_DISTRIBUTOR",
                  "RETAIL_CHAIN",
                  "WHOLESALER",
                  "SALON_EQUIPMENT",
                  "BRAND_OWNER",
                  "UNCLEAR",
                ],
              },
              importExperience: { type: "STRING", enum: ["PROVEN", "LIKELY", "LOW"] },
              factoryFit: { type: "STRING", enum: ["HIGH", "MEDIUM", "LOW"] },
              obmFit: { type: "BOOLEAN" },
              oemFit: { type: "BOOLEAN" },
              carriedOriginCountries: { type: "ARRAY", items: { type: "STRING" } },
              estimatedBrandCount: { type: "INTEGER" },
              summaryTh: { type: "STRING" },
            },
            required: [
              "businessRole",
              "importExperience",
              "factoryFit",
              "obmFit",
              "oemFit",
              "carriedOriginCountries",
              "summaryTh",
            ],
          };

          const prompt = [
            `Evaluate if this company is a real, experienced cosmetics/personal-care IMPORTER capable of ordering container/MOQ shipments (3,000+ pcs) from SB Interlab Thailand (OBM 80% Carebeau/Enjoy/Homm + OEM 20% cosmetics factory).`,
            `Company: ${entity.canonicalName} (${entity.countryCode})`,
            `Website: ${entity.website || "None"}`,
            `Address: ${entity.address || "None"}`,
            `Live Website Text Sample:`,
            websiteText,
            `STRICT RULES:`,
            `- If they mainly sell salon furniture, hydraulic chairs, IPL/RF/slimming clinic machines, classify businessRole="SALON_EQUIPMENT", factoryFit="LOW".`,
            `- If they are an official/exclusive distributor or B2B importer carrying multiple international beauty/hair/body brands, classify businessRole="IMPORTER_DISTRIBUTOR", importExperience="PROVEN", factoryFit="HIGH".`,
            `- If they own in-house brands too, set oemFit=true.`,
            `- Write summaryTh as ONE concise, zero-bias Thai sentence (max 140 chars) stating the exact evidence found on their website.`,
          ].join("\n");

          const aiRes = await adapter.generateStructured<{
            businessRole: ImporterBusinessRole;
            importExperience: "PROVEN" | "LIKELY" | "LOW";
            factoryFit: "HIGH" | "MEDIUM" | "LOW";
            obmFit: boolean;
            oemFit: boolean;
            carriedOriginCountries: string[];
            estimatedBrandCount?: number;
            summaryTh: string;
          }>({
            providerKey: "GOOGLE_GEMINI",
            modelId: "gemini-2.5-flash",
            usageFeature: "radar_importer_ai",
            secretKey: secrets.geminiApiKey,
            systemInstruction:
              "You are a ruthless B2B export sales qualification auditor for a Thai cosmetics factory. Base verdicts strictly on the provided live website text.",
            prompt,
            schema,
            temperature: 0.1,
            maxOutputTokens: 500,
            timeoutMs: 18_000,
          });

          usedGemini = true;
          qualification = {
            businessRole: aiRes.data.businessRole,
            importExperience: aiRes.data.importExperience,
            factoryFit: aiRes.data.factoryFit,
            obmFit: Boolean(aiRes.data.obmFit),
            oemFit: Boolean(aiRes.data.oemFit),
            carriedOriginCountries: Array.isArray(aiRes.data.carriedOriginCountries)
              ? aiRes.data.carriedOriginCountries.slice(0, 6)
              : [],
            estimatedBrandCount:
              typeof aiRes.data.estimatedBrandCount === "number" &&
              aiRes.data.estimatedBrandCount > 0
                ? aiRes.data.estimatedBrandCount
                : null,
            summaryTh: aiRes.data.summaryTh.slice(0, 180),
            verifiedAt: now.toISOString(),
            method: "AI_WEBSITE",
          };
        } catch {
          qualification = heuristicQualifyImporter({
            companyName: entity.canonicalName,
            source: primarySource,
            shipmentCount,
            brands,
            websiteText,
          });
        }
      } else {
        qualification = heuristicQualifyImporter({
          companyName: entity.canonicalName,
          source: primarySource,
          shipmentCount,
          brands,
          websiteText,
        });
      }
    }

    const normalizedAiOrigins = Array.from(
      new Set(
        qualification.carriedOriginCountries
          .map((o) => normalizeCountryCode(o) || o.trim().toUpperCase())
          .filter(Boolean)
      )
    );

    const mergeRes = mergeEntityFields(
      toMutableState(entity),
      {
        entityRole: qualification.businessRole,
        // Law 4: T7 AI Agent caps at LIKELY (never overwrites PROVEN_FDA/PROVEN_BL)
        importExperience: qualification.importExperience === "LOW" ? "LOW" : "LIKELY",
        factoryFit: qualification.factoryFit,
        obmFit: qualification.obmFit,
        oemFit: qualification.oemFit,
        qualificationSummaryTh: qualification.summaryTh,
        ...(normalizedAiOrigins.length > 0 ? { aiOriginsJson: normalizedAiOrigins } : {}),
      },
      "T7_AI_AGENT",
      now,
      { sourceLabel: usedGemini ? "WEB_GEMINI_API" : "HEURISTIC_QUALIFY" }
    );

    const validCitationUrl =
      entity.website && extractRegistrableDomain(entity.website).domain ? entity.website : null;

    await prisma.exportEntity.update({
      where: { id: entity.id },
      data: {
        entityRole: mergeRes.merged.entityRole,
        importExperience: mergeRes.merged.importExperience,
        factoryFit: mergeRes.merged.factoryFit,
        obmFit: mergeRes.merged.obmFit,
        oemFit: mergeRes.merged.oemFit,
        qualificationSummaryTh: mergeRes.merged.qualificationSummaryTh ?? null,
        aiOriginsJson: (mergeRes.merged.aiOriginsJson ?? []) as Prisma.InputJsonValue,
        fieldProvenanceJson: mergeRes.fieldProvenanceJson as unknown as Prisma.InputJsonValue,
        qualifiedAt: now,
        websiteFailCount: nextWebsiteFailCount,
      },
    });

    // Only log PENDING_REVIEW AI Research Artifact for live website/AI audits (never on deterministic Gov/B/L fast-path!)
    if (!isProvenGovOrBl) {
      await prisma.exportResearchArtifact.create({
        data: {
          entityId: entity.id,
          countryCode: entity.countryCode,
          hsCode: entity.primaryHs6,
          researchType: "WEBSITE_DEEP_AUDIT",
          sourceChannel: "WEB_GEMINI_API",
          agentRunId: null,
          promptOrQuery: `qualify:${entity.canonicalName} (${entity.countryCode})`,
          summaryTh: qualification.summaryTh.slice(0, 1500),
          structuredFindingsJson: {
            qualification,
            changedFields: mergeRes.changedFields,
            conflicts: mergeRes.conflicts.slice(0, 10),
          } as unknown as Prisma.InputJsonValue,
          citationsJson: validCitationUrl ? [validCitationUrl] : [],
          reviewStatus: "PENDING_REVIEW",
          modelUsed: usedGemini ? "gemini-2.5-flash" : "heuristic-local",
          costUsd: 0,
        },
      });
    }

    // Recompute baseFitScore & rollups transactionally so SALON_EQUIPMENT / HIGH fit changes apply immediately
    await recomputeExportEntityRollups(prisma, [entity.id]);
    invalidateCrmExportPlanTags();

    return NextResponse.json({
      success: true,
      entityId: entity.id,
      qualification,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Qualification failed";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("Unauthorized")
        ? 401
        : msg.includes("not found")
          ? 404
          : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
