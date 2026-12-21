import "server-only";

import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { getResolvedExportApiSecrets } from "./config";

export type ImporterBusinessRole =
  | "IMPORTER_DISTRIBUTOR"
  | "RETAIL_CHAIN"
  | "WHOLESALER"
  | "SALON_EQUIPMENT"
  | "BRAND_OWNER"
  | "UNCLEAR";

export interface ImporterQualification {
  businessRole: ImporterBusinessRole;
  importExperience: "PROVEN" | "LIKELY" | "LOW";
  factoryFit: "HIGH" | "MEDIUM" | "LOW";
  obmFit: boolean;
  oemFit: boolean;
  carriedOriginCountries: string[];
  estimatedBrandCount: number | null;
  summaryTh: string;
  verifiedAt: string;
  method: "GOV_REGISTRY" | "AI_WEBSITE" | "HEURISTIC";
}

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

async function fetchWebsiteTextSample(urlStr: string): Promise<string> {
  const snippets: string[] = [];
  const fetchOne = async (target: string): Promise<string> => {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(target, {
        signal: controller.signal,
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; SBInterlabCRM/1.0)" },
        cache: "no-store",
      });
      if (!res.ok) return "";
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("text/html") && !ct.includes("text/plain")) return "";
      const html = (await res.text()).slice(0, 90_000);
      return stripHtmlToText(html).slice(0, 3_000);
    } catch {
      return "";
    } finally {
      clearTimeout(t);
    }
  };

  const homeText = await fetchOne(urlStr);
  if (homeText) snippets.push(homeText);

  try {
    const origin = new URL(urlStr).origin;
    for (const sub of ["/about", "/about-us", "/brands"]) {
      if (snippets.join(" ").length >= 4_500) break;
      const txt = await fetchOne(`${origin}${sub}`);
      if (txt.length > 200) snippets.push(txt.slice(0, 1_800));
    }
  } catch {
    // ignore malformed URL
  }

  return snippets.join("\n---\n").slice(0, 5_500);
}

/** Deterministic rule-based classifier (used as instant baseline or when Gemini key is absent) */
export function heuristicQualifyImporter(args: {
  companyName: string;
  source: string;
  shipmentCount: number | null;
  brands: string[];
  websiteText: string;
}): ImporterQualification {
  const now = new Date().toISOString();
  const hay = `${args.companyName} ${args.brands.join(" ")} ${args.websiteText}`.toLowerCase();

  // Official government FDA / B/L registries are 100% proven cross-border importers!
  if (["MY_NPRA", "SG_HSA", "BL_API", "BL_CSV"].includes(args.source)) {
    const skuCount = args.shipmentCount || args.brands.length || 1;
    return {
      businessRole: "IMPORTER_DISTRIBUTOR",
      importExperience: "PROVEN",
      factoryFit: skuCount >= 5 ? "HIGH" : "MEDIUM",
      obmFit: true,
      oemFit: skuCount >= 10,
      carriedOriginCountries: ["Thailand"],
      estimatedBrandCount: Math.max(1, Math.min(30, Math.ceil(skuCount / 4))),
      summaryTh: `ผู้นำเข้าที่ยืนยันจากฐานข้อมูลรัฐ/ศุลกากร (${args.source}) จดแจ้งนำเข้าสินค้ากลุ่มเครื่องสำอางจากไทยแล้ว ${skuCount} รายการ พร้อมเจรจาขายระดับโรงงาน`,
      verifiedAt: now,
      method: "GOV_REGISTRY",
    };
  }

  // Detect salon machinery/equipment dealers so sales doesn't waste time pitching bath salt to chair dealers!
  const equipmentHits = (
    hay.match(/\b(hydraulic\s+chair|facial\s+machine|rf\s+machine|ipl\s+machine|slimming\s+machine|salon\s+furniture|spa\s+bed|sterilizer|aesthetic\s+equipment|clinic\s+machine)\b/gi) || []
  ).length;
  const fmcgHits = (
    hay.match(/\b(shampoo|hair\s+mask|keratin|shower\s+cream|body\s+wash|body\s+scrub|lotion|skincare|cosmetics|personal\s+care|distributor|sole\s+agent|official\s+distributor|importer|wholesale)\b/gi) || []
  ).length;

  if (equipmentHits >= 2 && equipmentHits >= fmcgHits) {
    return {
      businessRole: "SALON_EQUIPMENT",
      importExperience: "LIKELY",
      factoryFit: "LOW",
      obmFit: false,
      oemFit: false,
      carriedOriginCountries: [],
      estimatedBrandCount: null,
      summaryTh: "เน้นจำหน่ายเครื่องมือ/เฟอร์นิเจอร์ซาลอนและคลินิกความงาม ไม่ใช่ผู้นำเข้ากลุ่มสินค้าอุปโภค (FMCG) โดยตรง",
      verifiedAt: now,
      method: "HEURISTIC",
    };
  }

  const origins: string[] = [];
  if (/\b(thailand|thai\s+beauty|thai\s+cosmetic|mistine|yoko|carebeau|a\s*bonne|cathy\s*doll)\b/i.test(hay)) origins.push("Thailand");
  if (/\b(k-beauty|korean|korea|cosrx|skin1004|whoo|ohui)\b/i.test(hay)) origins.push("South Korea");
  if (/\b(j-beauty|japan|japanese|hatomugi|shiseido|kose|pelican)\b/i.test(hay)) origins.push("Japan");
  if (/\b(europe|european|france|french|italy|italian|uk|usa|american)\b/i.test(hay)) origins.push("EU/US");

  const hasOfficialImportTerms = /\b(official\s+distributor|exclusive\s+distributor|sole\s+agent|importer|general\s+trading|b2b\s+wholesale|nhập\s+khẩu|phân\s+phối)\b/i.test(hay);
  const hasOwnBrandTerms = /\b(our\s+brands|in-house\s+brand|private\s+label|own\s+brand)\b/i.test(hay);
  const hasB2bNameSignal =
    /(?:wholesale|wholesaler|distributor|distribution|importer)/i.test(args.companyName) ||
    /\b(trading|supply|supplies|agency|agencies|warehouse|cash\s*&\s*carry|b2b|dealer|enterprise|enterprises|corp|corporation|inc|ltd|llc|pte|sdn\s+bhd|co\.?,?\s*ltd|gmbh|j\.?s\.?c\.?)\b/i.test(
      args.companyName
    );
  const hasB2bSignal =
    hasOfficialImportTerms ||
    hasB2bNameSignal ||
    args.websiteText.trim().length >= 200 ||
    args.brands.length > 0;

  if (!hasB2bSignal) {
    return {
      businessRole: "UNCLEAR",
      importExperience: "LOW",
      factoryFit: "LOW",
      obmFit: false,
      oemFit: false,
      carriedOriginCountries: origins,
      estimatedBrandCount: null,
      summaryTh:
        "ไม่มีเว็บไซต์องค์กรและไม่พบสัญญาณค้าส่ง/ผู้นำเข้า B2B — อาจเป็นร้านปลีกท้องถิ่น ควรตรวจสอบหรือคัดออก",
      verifiedAt: now,
      method: "HEURISTIC",
    };
  }

  return {
    businessRole: hasOfficialImportTerms ? "IMPORTER_DISTRIBUTOR" : "WHOLESALER",
    importExperience: origins.length > 0 || hasOfficialImportTerms ? "PROVEN" : "LIKELY",
    factoryFit: hasOfficialImportTerms && fmcgHits >= 2 ? "HIGH" : "MEDIUM",
    obmFit: true,
    oemFit: hasOwnBrandTerms,
    carriedOriginCountries: origins,
    estimatedBrandCount: origins.length > 0 ? origins.length * 4 : null,
    summaryTh: hasOfficialImportTerms
      ? `ผู้จัดจำหน่าย/ผู้นำเข้าเครื่องสำอาง B2B${origins.length > 0 ? ` (มีสินค้านำเข้าจาก ${origins.join(", ")})` : ""} เหมาะสำหรับเสนอขายระดับโรงงาน`
      : "ผู้ค้าส่งเครื่องสำอางท้องถิ่น ควรสอบถามประสบการณ์จด อย. และปริมาณสั่งซื้อขั้นต่ำ (MOQ) เพิ่มเติม",
    verifiedAt: now,
    method: "HEURISTIC",
  };
}

/**
 * Qualifies an ExportImporterLead by inspecting its official registry proof OR live website content,
 * classifying whether it is a real factory-ready FMCG cosmetics importer vs salon equipment / small retailer.
 */
export async function qualifyImporterLead(importerId: string): Promise<ImporterQualification> {
  const lead = await prisma.exportImporterLead.findUnique({ where: { id: importerId } });
  if (!lead) throw new Error("Importer lead not found");

  const brands = Array.isArray(lead.brandsOrProductsJson) ? (lead.brandsOrProductsJson as string[]) : [];
  const existingAi =
    lead.aiAnalysisJson && typeof lead.aiAnalysisJson === "object"
      ? (lead.aiAnalysisJson as Record<string, unknown>)
      : {};

  // Official government FDA/B/L registries already prove real importing — fast-path at $0 AI cost!
  if (["MY_NPRA", "SG_HSA", "BL_API", "BL_CSV"].includes(lead.source)) {
    const qual = heuristicQualifyImporter({
      companyName: lead.companyName,
      source: lead.source,
      shipmentCount: lead.shipmentCount,
      brands,
      websiteText: "",
    });
    await prisma.exportImporterLead.update({
      where: { id: lead.id },
      data: { aiAnalysisJson: { ...existingAi, qualification: qual } as unknown as object },
    });
    return qual;
  }

  const websiteText = lead.website ? await fetchWebsiteTextSample(lead.website) : "";
  const secrets = await getResolvedExportApiSecrets();

  let qualification: ImporterQualification;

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
        `Company: ${lead.companyName} (${lead.countryCode})`,
        `Website: ${lead.website || "None"}`,
        `Address: ${lead.address || "None"}`,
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
          typeof aiRes.data.estimatedBrandCount === "number" && aiRes.data.estimatedBrandCount > 0
            ? aiRes.data.estimatedBrandCount
            : null,
        summaryTh: aiRes.data.summaryTh.slice(0, 180),
        verifiedAt: new Date().toISOString(),
        method: "AI_WEBSITE",
      };
    } catch {
      qualification = heuristicQualifyImporter({
        companyName: lead.companyName,
        source: lead.source,
        shipmentCount: lead.shipmentCount,
        brands,
        websiteText,
      });
    }
  } else {
    qualification = heuristicQualifyImporter({
      companyName: lead.companyName,
      source: lead.source,
      shipmentCount: lead.shipmentCount,
      brands,
      websiteText,
    });
  }

  await prisma.exportImporterLead.update({
    where: { id: lead.id },
    data: { aiAnalysisJson: { ...existingAi, qualification } as unknown as object },
  });

  return qualification;
}
