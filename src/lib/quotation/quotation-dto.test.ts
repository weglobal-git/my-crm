import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_IMPORTANT_NOTES,
  DEFAULT_QUOTATION_LAYOUT_OPTIONS,
  FREE_KEY_CHARGE_PRESETS,
  QUOTATION_DOCUMENT_TYPE_META,
  SB_BANK_ACCOUNTS,
  SB_DOCUMENT_COMPANY_INFO,
  buildStepTierSnapshots,
  calculateFormalDocumentFinancials,
  calculateQuotationLineTotals,
  calculateQuotationTotals,
  compareCustomerVsExportPrice,
  convertThbToQuoteCurrency,
  formatDocumentNumber,
  formatQuotationMoney,
  formatQuoteNumber,
  formatSpacedDimension,
  getDocumentNumberPrefix,
  normalizeDiscountType,
  normalizeDocumentType,
  normalizeFreeKeyCategory,
  parseBankAccountSnapshot,
  parseImportantNotes,
  parseQuotationLayoutOptions,
  parseQuoteSequence,
  resolveAppliedStepTier,
  sanitizeDocumentNumber,
} from "./quotation-dto";
import {
  AiAliasMemoryEntry,
  AiCatalogProductSummary,
  extractOrderLinesDeterministically,
  matchExtractedLineAgainstMemoryAndCatalog,
  normalizeAliasPhrase,
} from "./quotation-ai-parser";
import { groupQuotationsByAccount } from "./quotation-history-tree";
import type { QuotationCustomerOptionDTO, QuotationListItemDTO } from "./quotation-dto";
import {
  applyAddressSelection,
  applyContactSelection,
  buildAccountSearchKeywords,
  buildCrmCustomerBaseline,
  buildInitialCustomerSelection,
  collectAccountChannelOptions,
  resolveSelectedAddressIdFromSnapshot,
} from "./customer-selection";

describe("Formal Quotation / Invoice / Packing List DTO & Calculation Engine", () => {
  it("formats, parses, and sanitizes sequential PDF-format document numbers per document type", () => {
    assert.equal(getDocumentNumberPrefix("QUOTATION", 2026, 11), "QT112026-");
    assert.equal(getDocumentNumberPrefix("PROFORMA_INVOICE", 2026, 11), "PI112026-");
    assert.equal(getDocumentNumberPrefix("INVOICE", 2026, 11), "INV112026-");
    assert.equal(getDocumentNumberPrefix("PACKING_LIST", 2026, 3), "PL032026-");

    assert.equal(formatDocumentNumber("QUOTATION", 2026, 11, 1), "QT112026-001");
    assert.equal(formatDocumentNumber("INVOICE", 2026, 11, 6), "INV112026-006");
    assert.equal(formatDocumentNumber("PROFORMA_INVOICE", 2026, 3, 42), "PI032026-042");
    assert.equal(formatDocumentNumber("PACKING_LIST", 2026, 12, 1005), "PL122026-1005");
    assert.equal(formatQuoteNumber(2026, 11, 1), "QT112026-001");

    assert.equal(parseQuoteSequence("INV112026-006", "INV112026-"), 6);
    assert.equal(parseQuoteSequence("QT112026-089", "QT112026-"), 89);
    assert.equal(parseQuoteSequence("qt112026-014", "QT112026-"), 14);
    assert.equal(parseQuoteSequence("INV102026-006", "INV112026-"), 0);

    assert.equal(sanitizeDocumentNumber(" inv112026 006 "), "INV112026-006");
    assert.equal(normalizeDocumentType("proforma invoice"), "PROFORMA_INVOICE");
    assert.equal(normalizeDocumentType("packing_list"), "PACKING_LIST");
    assert.equal(normalizeDocumentType("invoice"), "INVOICE");
    assert.equal(normalizeDocumentType("unknown"), "QUOTATION");
    assert.equal(normalizeDiscountType("percent"), "PERCENT");
    assert.equal(normalizeDiscountType("fixed"), "FIXED");
    assert.equal(normalizeDiscountType(""), "NONE");

    assert.equal(QUOTATION_DOCUMENT_TYPE_META.PACKING_LIST.hidePricingByDefault, true);
    assert.equal(QUOTATION_DOCUMENT_TYPE_META.QUOTATION.hidePricingByDefault, false);
  });

  it("encodes verified SB Interlab corporate identity, sbinterlab logo.svg, brand green, and all 4 official bank accounts", () => {
    assert.match(SB_DOCUMENT_COMPANY_INFO.address, /9\/5 Moo 6/);
    assert.equal(SB_DOCUMENT_COMPANY_INFO.logoPath, "/sbinterlab%20logo.svg");
    assert.equal(SB_DOCUMENT_COMPANY_INFO.brandGreen, "#00C4B4");
    assert.equal(SB_DOCUMENT_COMPANY_INFO.taxId, "0135552007611");

    assert.equal(SB_BANK_ACCOUNTS.length, 4);
    const byId = Object.fromEntries(SB_BANK_ACCOUNTS.map((b) => [b.id, b]));
    assert.equal(byId.kbank.accountNumber, "100-1-05808-4");
    assert.equal(byId.kbank.swiftCode, "KASITHBK");
    assert.equal(byId.kbank.bankName, "Kasikorn Bank");

    assert.equal(byId.scb.accountNumber, "369-3-00434-8");
    assert.equal(byId.scb.swiftCode, "SICOTHBK");

    assert.equal(byId.bbl.accountNumber, "008-8-04595-0");
    assert.equal(byId.bbl.swiftCode, "BKKBTHBK");

    assert.equal(byId.ttb.accountNumber, "108-1-06080-6");
    assert.equal(byId.ttb.swiftCode, "TMBKTHBK");

    assert.equal(DEFAULT_IMPORTANT_NOTES.length, 4);
    assert.equal(formatSpacedDimension("23x42.7x33"), "23 x 42.7 x 33 CM");
  });

  it("converts THB to USD/THB cleanly and formats currency labels", () => {
    assert.equal(convertThbToQuoteCurrency(100, "THB", 34), 100);
    assert.equal(convertThbToQuoteCurrency(340, "USD", 34), 10);
    assert.equal(convertThbToQuoteCurrency(79, "USD", 34), 2.32);
    assert.equal(convertThbToQuoteCurrency(0, "USD", 34), 0);

    assert.equal(formatQuotationMoney(42500, "THB"), "฿42,500.00");
    assert.equal(formatQuotationMoney(1250.5, "USD"), "$1,250.50");
  });

  it("builds step tier snapshots with manual overrides and matches quantity tiers accurately", () => {
    const tiers = buildStepTierSnapshots(
      100,
      [
        { minQuantity: 8, maxQuantity: 11, discountPercent: 3 },
        { minQuantity: 12, maxQuantity: null, discountPercent: 5 },
      ],
      { 1: 92.5 }
    );

    assert.equal(tiers.length, 2);
    assert.equal(tiers[0].unitPrice, 97);
    assert.equal(tiers[1].unitPrice, 92.5);

    assert.equal(resolveAppliedStepTier(tiers, 5), null);
    const match1 = resolveAppliedStepTier(tiers, 10);
    assert.equal(match1?.tierIndex, 0);
    assert.equal(match1?.unitPrice, 97);

    const match2 = resolveAppliedStepTier(tiers, 20);
    assert.equal(match2?.tierIndex, 1);
    assert.equal(match2?.unitPrice, 92.5);
  });

  it("supports BOTH #CTN carton mode (with CTN-NW & CTN-GW) and direct Units / FREE_KEY mode", () => {
    const tiers = buildStepTierSnapshots(25, [
      { minQuantity: 8, maxQuantity: 11, discountPercent: 3 },
      { minQuantity: 12, maxQuantity: null, discountPercent: 5 },
    ]);

    // Mode 1: Carton mode (#CTN = 12, 72 pcs/ctn, 0.125 kg/pc -> CTN-NW = 12 * 72 * 0.125 = 108 kg)
    const cartonMode = calculateQuotationLineTotals({
      baseUnitPrice: 25,
      tiers,
      quantityCartons: 12,
      cartonQuantity: 72,
      productNetWeight: 0.125,
      cartonGrossWeight: 10.5,
      cbm: 0.04,
    });
    assert.equal(cartonMode.quantityCartons, 12);
    assert.equal(cartonMode.totalPieces, 864);
    assert.equal(cartonMode.appliedTierIndex, 1);
    assert.equal(cartonMode.appliedUnitPrice, 23.75);
    assert.equal(cartonMode.lineTotal, 20520);
    assert.equal(cartonMode.lineNetWeightKg, 108);
    assert.equal(cartonMode.lineWeightKg, 126);
    assert.equal(cartonMode.lineCbm, 0.48);

    // Manual CTN-NW override respected
    const manualNw = calculateQuotationLineTotals({
      baseUnitPrice: 37,
      tiers: [],
      quantityCartons: 2,
      cartonQuantity: 12,
      productNetWeight: 0.7,
      cartonGrossWeight: 9.5,
      cbm: 0.03,
      manualNetWeightOverride: 15.25,
    });
    assert.equal(manualNw.lineNetWeightKg, 15.25);
    assert.equal(manualNw.lineWeightKg, 19);

    // Mode 2: Direct Units mode (loose units < 1 carton -> Units × NW and Pro-rata GW, CBM stays 0)
    const looseRow1 = calculateQuotationLineTotals({
      baseUnitPrice: 103,
      tiers: [],
      quantityCartons: 0,
      directUnits: 2,
      cartonQuantity: 12,
      productNetWeight: 1,
      cartonGrossWeight: 14.07,
      cbm: 0.0324,
    });
    assert.equal(looseRow1.quantityCartons, 0);
    assert.equal(looseRow1.totalPieces, 2);
    assert.equal(looseRow1.lineTotal, 206);
    assert.equal(looseRow1.lineNetWeightKg, 2);
    assert.equal(looseRow1.lineWeightKg, 2.345);
    assert.equal(looseRow1.lineCbm, 0);

    // Exact Body Salt Scrub (700g) loose-unit check: 2 units of 12/ctn, NW=0.7kg, Carton GW=9.56kg
    const looseSaltScrub = calculateQuotationLineTotals({
      baseUnitPrice: 41,
      tiers: [],
      quantityCartons: 0,
      directUnits: 2,
      cartonQuantity: 12,
      productNetWeight: 0.7,
      cartonGrossWeight: 9.56,
      cbm: 0.0112,
    });
    assert.equal(looseSaltScrub.lineTotal, 82);
    assert.equal(looseSaltScrub.lineNetWeightKg, 1.4);
    assert.equal(looseSaltScrub.lineWeightKg, 1.593);
    assert.equal(looseSaltScrub.lineCbm, 0);

    const looseRow2 = calculateQuotationLineTotals({
      baseUnitPrice: 84,
      tiers: [],
      quantityCartons: 0,
      directUnits: 2,
      cartonQuantity: 12,
      productNetWeight: 1,
      cartonGrossWeight: 13.7,
      cbm: 0.03,
    });
    assert.equal(looseRow2.lineTotal, 168);

    const freeKeyRow = calculateQuotationLineTotals({
      baseUnitPrice: 350,
      tiers: [],
      quantityCartons: 0,
      directUnits: 1,
      cartonQuantity: 1,
      productNetWeight: null,
      cartonGrossWeight: null,
      cbm: null,
    });
    assert.equal(freeKeyRow.lineTotal, 350);

    // Totals + 50% Sample Discount matching INV112026-006.pdf (724 -> -362 -> 362)
    const pdfSummary = calculateQuotationTotals(
      [
        { quantity: 0, units: 2, totalPrice: looseRow1.lineTotal, totalNetWeight: 0, totalWeight: 0, totalCBM: 0 },
        { quantity: 0, units: 2, totalPrice: looseRow2.lineTotal, totalNetWeight: 0, totalWeight: 0, totalCBM: 0 },
        { quantity: 0, units: 1, totalPrice: freeKeyRow.lineTotal, totalNetWeight: 0, totalWeight: 0, totalCBM: 0 },
      ],
      { discountType: "PERCENT", discountValue: 50, vatRate: 0 }
    );
    assert.equal(pdfSummary.totalCartons, 0);
    assert.equal(pdfSummary.totalPieces, 5);
    assert.equal(pdfSummary.linesSum, 724);
    assert.equal(pdfSummary.discountAmount, 362);
    assert.equal(pdfSummary.subtotalAmount, 362);
    assert.equal(pdfSummary.totalAmount, 362);
    assert.equal(pdfSummary.totalNetWeight, 0);

    // Totals with CTN-NW summed across carton rows
    const cartonSummary = calculateQuotationTotals([
      {
        quantity: 12,
        units: 864,
        totalPrice: cartonMode.lineTotal,
        totalNetWeight: cartonMode.lineNetWeightKg,
        totalWeight: cartonMode.lineWeightKg,
        totalCBM: cartonMode.lineCbm,
      },
      {
        quantity: 2,
        units: 24,
        totalPrice: manualNw.lineTotal,
        totalNetWeight: manualNw.lineNetWeightKg,
        totalWeight: manualNw.lineWeightKg,
        totalCBM: manualNw.lineCbm,
      },
    ]);
    assert.equal(cartonSummary.totalCartons, 14);
    assert.equal(cartonSummary.totalNetWeight, 123.25);
    assert.equal(cartonSummary.totalWeight, 145);
  });

  it("calculates fixed cash discount and optional VAT 7% accurately", () => {
    const fixedOnly = calculateFormalDocumentFinancials({
      linesSum: 724,
      discountType: "FIXED",
      discountValue: 100,
      vatRate: 0,
    });
    assert.equal(fixedOnly.discountAmount, 100);
    assert.equal(fixedOnly.subtotalAfterDiscount, 624);
    assert.equal(fixedOnly.vatAmount, 0);
    assert.equal(fixedOnly.grandTotal, 624);

    const withVat = calculateFormalDocumentFinancials({
      linesSum: 10000,
      discountType: "PERCENT",
      discountValue: 10,
      vatRate: 7,
    });
    assert.equal(withVat.discountAmount, 1000);
    assert.equal(withVat.subtotalAfterDiscount, 9000);
    assert.equal(withVat.vatAmount, 630);
    assert.equal(withVat.grandTotal, 9630);

    const clamped = calculateFormalDocumentFinancials({
      linesSum: 500,
      discountType: "FIXED",
      discountValue: 900,
      vatRate: 0,
    });
    assert.equal(clamped.discountAmount, 500);
    assert.equal(clamped.grandTotal, 0);
  });

  it("safely parses stored layout options, bank snapshots, and important notes", () => {
    const fallback = parseQuotationLayoutOptions(null);
    assert.deepEqual(fallback, DEFAULT_QUOTATION_LAYOUT_OPTIONS);
    assert.equal(fallback.layoutMode, "list");
    assert.equal(fallback.groupByCategory, true);
    assert.equal(fallback.showFormulas, false);
    assert.equal(fallback.showStepPrice, true);
    assert.equal(fallback.showBankAccount, true);
    assert.equal(fallback.showFeaturedBrands, true);

    const parsed = parseQuotationLayoutOptions({
      showPricingColumns: false,
      showBankAccount: false,
    });
    assert.equal(parsed.showPricingColumns, false);
    assert.equal(parsed.showBankAccount, false);
    assert.equal(parsed.showShipmentDetails, true);

    const bank = parseBankAccountSnapshot({
      id: "scb",
      accountNumber: "369-3-00434-8",
      bankName: "Siam Commercial Bank",
      swiftCode: "SICOTHBK",
      bankAddress: "9 Ratchadaphisek Road, Chatuchak, Bangkok 10900",
    });
    assert.equal(bank?.accountNumber, "369-3-00434-8");
    assert.equal(parseBankAccountSnapshot(null), null);

    assert.deepEqual(parseImportantNotes(null), DEFAULT_IMPORTANT_NOTES);
    assert.deepEqual(parseImportantNotes(["  Note 1  ", "", "Note 2"]), ["Note 1", "Note 2"]);
  });

  it("compares legacy CompanyPrice vs Export + Step Price and normalizes Free-Key categories & presets", () => {
    // Legacy CompanyPrice (103) > Export + Step (95) -> flags overpriced legacy rate
    const higher = compareCustomerVsExportPrice(103, 95);
    assert.ok(higher);
    assert.equal(higher.isSavedHigherThanExport, true);
    assert.equal(higher.isSavedLowerThanExport, false);
    assert.equal(higher.delta, 8);
    assert.equal(higher.percentDiff, 8.4);

    // Special customer discount CompanyPrice (80.03) < Export + Step (90.25)
    const lower = compareCustomerVsExportPrice(80.03, 90.25);
    assert.ok(lower);
    assert.equal(lower.isSavedHigherThanExport, false);
    assert.equal(lower.isSavedLowerThanExport, true);
    assert.equal(lower.delta, -10.22);

    // Equal prices
    const equal = compareCustomerVsExportPrice(95, 95);
    assert.ok(equal);
    assert.equal(equal.isSavedHigherThanExport, false);
    assert.equal(equal.isSavedLowerThanExport, false);
    assert.equal(equal.delta, 0);

    // Invalid / missing inputs return null
    assert.equal(compareCustomerVsExportPrice(null, 95), null);
    assert.equal(compareCustomerVsExportPrice(0, 95), null);
    assert.equal(compareCustomerVsExportPrice(95, 0), null);

    // Free-Key categories & presets
    assert.equal(normalizeFreeKeyCategory("shipping"), "SHIPPING");
    assert.equal(normalizeFreeKeyCategory("SAMPLE"), "SAMPLE");
    assert.equal(normalizeFreeKeyCategory("fee"), "FEE");
    assert.equal(normalizeFreeKeyCategory("other"), "CUSTOM");
    assert.equal(normalizeFreeKeyCategory(null), "CUSTOM");
    assert.ok(FREE_KEY_CHARGE_PRESETS.length >= 6);
    assert.ok(
      FREE_KEY_CHARGE_PRESETS.some(
        (p) => p.category === "SHIPPING" && /Lalamove/i.test(p.title)
      )
    );
  });

  it("parses shorthand Thai/English orders and resolves learned Global & Customer-Specific aliases", () => {
    assert.equal(normalizeAliasPhrase("1. ปิดผมขาว 5 ลัง"), "ปิดผมขาว");
    assert.equal(normalizeAliasPhrase("- แชมพูเคราติน x 10 ลัง"), "แชมพูเคราติน");

    const extracted = extractOrderLinesDeterministically(
      [
        "สวัสดีครับ ขอใบเสนอราคา",
        "1. ปิดผมขาว สีดำ 5 ลัง",
        "2. แชมพูเคราติน 10 ลัง",
        "3. สครับมะพร้าว 700g 2 ชิ้น",
        "ค่าส่ง Lalamove 350",
      ].join("\n")
    );
    assert.equal(extracted.length, 4);
    assert.equal(extracted[0].quantity, 5);
    assert.equal(extracted[0].unitType, "CARTON");
    assert.equal(extracted[1].quantity, 10);
    assert.equal(extracted[1].unitType, "CARTON");
    assert.equal(extracted[2].sizeHint, "700g");
    assert.equal(extracted[2].quantity, 2);
    assert.equal(extracted[2].unitType, "UNIT");
    assert.equal(extracted[3].itemIntent, "FREE_KEY");
    assert.equal(extracted[3].freeKeyCategory, "SHIPPING");
    assert.equal(extracted[3].unitPriceOverride, 350);

    const mockCatalog: AiCatalogProductSummary[] = [
      {
        id: "prod_color",
        name: "Carebeau Hair Color Shampoo (30ml)",
        brand: "Carebeau",
        category: "Hair Color",
        description: "แชมพูปิดผมขาว",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          {
            id: "var_black",
            formula: "Black",
            fullName: "Carebeau Hair Color Shampoo - Black",
            thaiName: "สีดำ",
            price: 35,
            imageUrl: null,
          },
          {
            id: "var_brown",
            formula: "Dark Brown",
            fullName: "Carebeau Hair Color Shampoo - Dark Brown",
            thaiName: "สีน้ำตาลเข้ม",
            price: 35,
            imageUrl: null,
          },
        ],
      },
      {
        id: "prod_keratin",
        name: "Carebeau Hair Keratin Shampoo (400ml)",
        brand: "Carebeau",
        category: "Shampoo",
        description: "แชมพูเคราติน",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          {
            id: "var_ker_std",
            formula: "Standard",
            fullName: "Carebeau Hair Keratin Shampoo (400ml)",
            thaiName: "แชมพูเคราติน",
            price: 85,
            imageUrl: null,
          },
        ],
      },
    ];

    const learnedAliases: AiAliasMemoryEntry[] = [
      {
        id: "alias_global_color",
        scopeKey: "GLOBAL",
        companyId: null,
        normalizedPhrase: "ปิดผมขาว",
        rawExamples: ["ปิดผมขาว 5 ลัง"],
        productId: "prod_color",
        variantId: null,
        defaultUnitType: "CARTON",
        usageCount: 3,
        rejectCount: 0,
        lastUsedAt: "2026-11-28T00:00:00.000Z",
      },
      {
        id: "alias_cust_color",
        scopeKey: "comp_vip",
        companyId: "comp_vip",
        normalizedPhrase: "ปิดผมขาว",
        rawExamples: ["ปิดผมขาว"],
        productId: "prod_color",
        variantId: "var_brown",
        defaultUnitType: "CARTON",
        usageCount: 2,
        rejectCount: 0,
        lastUsedAt: "2026-11-28T00:00:00.000Z",
      },
      {
        id: "alias_bad_rejected",
        scopeKey: "GLOBAL",
        companyId: null,
        normalizedPhrase: "แชมพูเคราติน",
        rawExamples: ["แชมพูเคราติน"],
        productId: "prod_color",
        variantId: "var_black",
        defaultUnitType: "CARTON",
        usageCount: 1,
        rejectCount: 3,
        lastUsedAt: "2026-11-28T00:00:00.000Z",
      },
    ];

    // Global learned product alias + Thai color hint "สีดำ" => instant MATCHED with Black variant
    const withColor = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "l1",
      extracted: {
        ...extracted[0],
        productPhrase: "ปิดผมขาว",
        formulaHint: "สีดำ",
      },
      companyId: "comp_other",
      aliases: learnedAliases,
      catalog: mockCatalog,
    });
    assert.equal(withColor.status, "MATCHED");
    assert.equal(withColor.selectedProductId, "prod_color");
    assert.equal(withColor.selectedVariantId, "var_black");
    assert.equal(withColor.matchedAliasScope, "GLOBAL");

    // Global learned product alias WITHOUT formula hint => NEEDS_FORMULA
    const noColor = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "l2",
      extracted: {
        ...extracted[0],
        rawLine: "ปิดผมขาว 5 ลัง",
        productPhrase: "ปิดผมขาว",
        formulaHint: null,
      },
      companyId: "comp_other",
      aliases: learnedAliases,
      catalog: mockCatalog,
    });
    assert.equal(noColor.status, "NEEDS_FORMULA");
    assert.equal(noColor.selectedProductId, "prod_color");
    assert.equal(noColor.selectedVariantId, null);

    // Customer-specific alias overrides Global alias for comp_vip => instant MATCHED Dark Brown
    const vipMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "l3",
      extracted: {
        ...extracted[0],
        rawLine: "ปิดผมขาว 5 ลัง",
        productPhrase: "ปิดผมขาว",
        formulaHint: null,
      },
      companyId: "comp_vip",
      aliases: learnedAliases,
      catalog: mockCatalog,
    });
    assert.equal(vipMatch.status, "MATCHED");
    assert.equal(vipMatch.selectedVariantId, "var_brown");
    assert.equal(vipMatch.matchedAliasScope, "CUSTOMER");

    // Rejected bad alias (rejectCount > usageCount) is ignored, falling back cleanly to real Keratin Shampoo
    const keratinMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "l4",
      extracted: extracted[1],
      companyId: "comp_other",
      aliases: learnedAliases,
      catalog: mockCatalog,
    });
    assert.equal(keratinMatch.matchedAliasId, null);
    assert.equal(keratinMatch.candidates[0]?.productId, "prod_keratin");
  });

  it("handles bare cosmetic pack sizes (450/500/1000), all-formulas 'ทุกสูตร อย่างละ N ลัง', and rate-only no-qty lines", () => {
    assert.equal(
      normalizeAliasPhrase("น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง"),
      "น้ำมันนวด 450"
    );
    assert.equal(
      normalizeAliasPhrase("ชุดคู่ ทุกสูตร อย่างละ 2 ลัง"),
      "ชุดคู่"
    );

    const lines = extractOrderLinesDeterministically(
      [
        "ครีมยืด 5 ลัง",
        "น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง",
        "ชุดคู่ ทุกสูตร อย่างละ 2 ลัง",
        "อาบน้ำโกทมิล 1000",
        "ดีย่าเจล 1000",
        "วิตามินอีครีม 500",
      ].join("\n")
    );
    assert.equal(lines.length, 6);

    // 1. ครีมยืด 5 ลัง
    assert.equal(lines[0].quantity, 5);
    assert.equal(lines[0].unitType, "CARTON");
    assert.equal(lines[0].selectAllFormulas, false);

    // 2. น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง
    assert.equal(lines[1].sizeHint, "450");
    assert.equal(lines[1].selectAllFormulas, true);
    assert.equal(lines[1].quantity, 2);
    assert.equal(lines[1].unitType, "CARTON");

    // 3. ชุดคู่ ทุกสูตร อย่างละ 2 ลัง
    assert.equal(lines[2].selectAllFormulas, true);
    assert.equal(lines[2].quantity, 2);
    assert.equal(lines[2].unitType, "CARTON");

    // 4-6. Bare pack sizes without order quantity => NONE (rate-only quote, #CTN blank!)
    assert.equal(lines[3].sizeHint, "1000");
    assert.equal(lines[3].quantity, 0);
    assert.equal(lines[3].unitType, "NONE");

    assert.equal(lines[4].sizeHint, "1000");
    assert.equal(lines[4].quantity, 0);
    assert.equal(lines[4].unitType, "NONE");

    assert.equal(lines[5].sizeHint, "500");
    assert.equal(lines[5].quantity, 0);
    assert.equal(lines[5].unitType, "NONE");

    const catalog: AiCatalogProductSummary[] = [
      {
        id: "oil_450",
        name: "Carebeau Body Massage Oil (450ml)",
        brand: "Carebeau",
        category: "Massage Oil",
        description: "น้ำมันนวดตัว",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_pep", formula: "Peppermint", fullName: "Peppermint", thaiName: null, price: 55, imageUrl: null },
          { id: "v_lav", formula: "Lavender", fullName: "Lavender", thaiName: null, price: 55, imageUrl: null },
          { id: "v_rose", formula: "Rose", fullName: "Rose", thaiName: null, price: 55, imageUrl: null },
        ],
      },
      {
        id: "oil_1000",
        name: "Carebeau Body Massage Oil (1000ml)",
        brand: "Carebeau",
        category: "Massage Oil",
        description: "น้ำมันนวดตัว",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_1000_pep", formula: "Peppermint", fullName: "Peppermint", thaiName: null, price: 104.5, imageUrl: null },
        ],
      },
      {
        id: "goat_1000",
        name: "Carebeau Goat Milk Body Shower Cream (1000g)",
        brand: "Carebeau",
        category: "Shower Gel",
        description: "ครีมอาบน้ำ",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_gm_w", formula: "White", fullName: "White", thaiName: null, price: 95, imageUrl: null },
          { id: "v_gm_p", formula: "Pink", fullName: "Pink", thaiName: null, price: 95, imageUrl: null },
        ],
      },
      {
        id: "deya_1000",
        name: "Deya Shower Gel (1000g)",
        brand: "Deya",
        category: "Shower Gel",
        description: "ครีมอาบน้ำ",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_deya_q10", formula: "Q10", fullName: "Q10", thaiName: null, price: 88, imageUrl: null },
        ],
      },
      {
        id: "vite_500",
        name: "Carebeau Vitamin E Moisturizing Cream With Apricot Kernel Oil (500ml)",
        brand: "Carebeau",
        category: "Body Lotion",
        description: "ครีมทาผิว",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_ve_w", formula: "White", fullName: "White", thaiName: null, price: 65, imageUrl: null },
          { id: "v_ve_g", formula: "Green", fullName: "Green", thaiName: null, price: 65, imageUrl: null },
        ],
      },
      {
        id: "vite_600",
        name: "Carebeau Vitamin E Moisturizing Cream With Apricot Kernel Oil (600ml)",
        brand: "Carebeau",
        category: "Body Lotion",
        description: "ครีมทาผิว",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_ve6_w", formula: "White", fullName: "White", thaiName: null, price: 75, imageUrl: null },
        ],
      },
    ];

    // น้ำมันนวด 450 ทุกสูตร อย่างละ 2 ลัง => auto-matches oil_450 with ALL 3 variants & qty=2 CTN!
    const oilMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "m2",
      extracted: lines[1],
      companyId: null,
      aliases: [],
      catalog,
    });
    assert.equal(oilMatch.status, "MATCHED");
    assert.equal(oilMatch.selectedProductId, "oil_450");
    assert.deepEqual(oilMatch.selectedVariantIds, ["v_pep", "v_lav", "v_rose"]);
    assert.equal(oilMatch.quantity, 2);
    assert.equal(oilMatch.unitType, "CARTON");

    // อาบน้ำโกทมิล 1000 => matches goat_1000 with qty=0 NONE (rate quote)
    const goatMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "m4",
      extracted: lines[3],
      companyId: null,
      aliases: [],
      catalog,
    });
    assert.equal(goatMatch.candidates[0]?.productId, "goat_1000");
    assert.equal(goatMatch.quantity, 0);
    assert.equal(goatMatch.unitType, "NONE");

    // ดีย่าเจล 1000 => matches deya_1000 with qty=0 NONE
    const deyaMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "m5",
      extracted: lines[4],
      companyId: null,
      aliases: [],
      catalog,
    });
    assert.equal(deyaMatch.candidates[0]?.productId, "deya_1000");
    assert.equal(deyaMatch.quantity, 0);
    assert.equal(deyaMatch.unitType, "NONE");

    // วิตามินอีครีม 500 => matches vite_500 (NOT vite_600!) with qty=0 NONE
    const viteMatch = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "m6",
      extracted: lines[5],
      companyId: null,
      aliases: [],
      catalog,
    });
    assert.equal(viteMatch.candidates[0]?.productId, "vite_500");
    assert.equal(viteMatch.quantity, 0);
    assert.equal(viteMatch.unitType, "NONE");

    // Precision Alias Guard:
    // 1) Broad short alias "เคราติน" -> Hair Shampoo Keratin (400g) MUST match exact "เคราติน 5 ลัง",
    //    but MUST NOT hijack "ออยล์เคราติน 58ml"!
    // 2) Size-conflicting alias "ครีมอาบน้ำโกทมิล" -> 1000g MUST NOT hijack "ครีมอาบน้ำโกทมิล 270"!
    const guardCatalog: AiCatalogProductSummary[] = [
      ...catalog,
      {
        id: "goat_270",
        name: "Carebeau Goat Milk Body Shower Cream (270g)",
        brand: "Carebeau",
        category: "Shower Gel",
        description: "ครีมอาบน้ำ",
        primaryImageUrl: null,
        cartonQuantity: 72,
        variants: [
          { id: "v_gm270_w", formula: "White", fullName: "White", thaiName: null, price: 32, imageUrl: null },
        ],
      },
      {
        id: "keratin_shampoo",
        name: "Carebeau Hair Shampoo Keratin (400g)",
        brand: "Carebeau",
        category: "Shampoo",
        description: "แชมพูเคราติน",
        primaryImageUrl: null,
        cartonQuantity: 12,
        variants: [
          { id: "v_ks_1", formula: "Formula 1", fullName: "Formula 1", thaiName: null, price: 85, imageUrl: null },
        ],
      },
      {
        id: "keratin_oil",
        name: "Carebeau Silky Hair Oil Keratin 58ml",
        brand: "Carebeau",
        category: "Hair Oil",
        description: "น้ำมันใส่ผม",
        primaryImageUrl: null,
        cartonQuantity: 72,
        variants: [
          { id: "v_ko_1", formula: "Standard", fullName: "Standard", thaiName: null, price: 45, imageUrl: null },
        ],
      },
    ];
    const broadAliases: AiAliasMemoryEntry[] = [
      {
        id: "al_keratin",
        scopeKey: "GLOBAL",
        companyId: null,
        normalizedPhrase: "เคราติน",
        rawExamples: ["เคราติน"],
        productId: "keratin_shampoo",
        variantId: "v_ks_1",
        defaultUnitType: "CARTON",
        usageCount: 2,
        rejectCount: 0,
        lastUsedAt: "2026-11-28T00:00:00.000Z",
      },
      {
        id: "al_goat1000",
        scopeKey: "GLOBAL",
        companyId: null,
        normalizedPhrase: "ครีมอาบน้ำโกทมิล",
        rawExamples: ["ครีมอาบน้ำโกทมิล"],
        productId: "goat_1000",
        variantId: null,
        defaultUnitType: null,
        usageCount: 2,
        rejectCount: 0,
        lastUsedAt: "2026-11-28T00:00:00.000Z",
      },
    ];

    const exactKeratin = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "g1",
      extracted: extractOrderLinesDeterministically("เคราติน 5 ลัง")[0],
      companyId: null,
      aliases: broadAliases,
      catalog: guardCatalog,
    });
    assert.equal(exactKeratin.matchedAliasId, "al_keratin");
    assert.equal(exactKeratin.selectedProductId, "keratin_shampoo");

    const oilKeratin = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "g2",
      extracted: extractOrderLinesDeterministically("ออยล์เคราติน 58ml 3 ลัง")[0],
      companyId: null,
      aliases: broadAliases,
      catalog: guardCatalog,
    });
    assert.equal(oilKeratin.matchedAliasId, null);
    assert.equal(oilKeratin.candidates[0]?.productId, "keratin_oil");

    const goat270 = matchExtractedLineAgainstMemoryAndCatalog({
      lineId: "g3",
      extracted: extractOrderLinesDeterministically("ครีมอาบน้ำโกทมิล 270")[0],
      companyId: null,
      aliases: broadAliases,
      catalog: guardCatalog,
    });
    assert.equal(goat270.matchedAliasId, null);
    assert.equal(goat270.candidates[0]?.productId, "goat_270");
  });

  it("enforces flat zero-shadow CRM UI, zero native selects, screen-only iOS input font rule, FG lock, wider table proportions, and smooth DnD", () => {
    const files = [
      "../../components/quotation/QuotationCustomerPicker.tsx",
      "../../components/quotation/QuotationCustomerInfoSection.tsx",
      "../../components/quotation/QuotationInlineComboField.tsx",
      "../../components/quotation/QuotationFormalDocument.tsx",
      "../../components/quotation/QuotationSidebarControls.tsx",
      "../../components/quotation/QuotationPreviewModal.tsx",
      "../../components/quotation/QuotationHistoryView.tsx",
      "../../components/quotation/QuotationDocumentSelect.tsx",
      "../../components/quotation/QuotationFgProductPicker.tsx",
      "../../components/quotation/QuotationAiQuickQuoteModal.tsx",
      "../../components/quotation/QuotationAiQuickQuoteWorkspace.tsx",
      "../../components/quotation/QuotationDrawerHistoryList.tsx",
      "../../components/quotation/QuotationHistorySidebar.tsx",
      "../../components/quotation/QuotationHistoryActionBar.tsx",
      "../../components/quotation/QuotationQuickToolsPill.tsx",
      "../../components/product/ProductAiQuickQuoteDrawer.tsx",
    ];
    for (const rel of files) {
      const src = readFileSync(new URL(rel, import.meta.url), "utf8");
      assert.doesNotMatch(
        src,
        /\bshadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)\b/,
        `Expected zero Tailwind shadows in ${rel}`
      );
      assert.doesNotMatch(
        src,
        /<select\b/,
        `Expected standard CRM FlatSelect/QuotationDocumentSelect instead of native <select> in ${rel}`
      );
      // Enforce English-only UI prose across quotation components (excluding currency symbol ฿)
      assert.doesNotMatch(
        src,
        /[\u0E01-\u0E3A\u0E40-\u0E5B]/,
        `Expected English-only UI text in ${rel}`
      );
    }

    // Ensure mobile 16px input zoom rule never inflates fonts on A4 print viewport (~718px)
    const globalsCss = readFileSync(
      new URL("../../app/globals.css", import.meta.url),
      "utf8"
    );
    assert.match(globalsCss, /@media screen and \(max-width:\s*767px\)/);

    // Verify table header column order: No. -> Product Descriptions -> #CTN -> CTN-NW -> CTN-GW -> CBM -> Units -> Unit Price -> Total
    const docSrc = readFileSync(
      new URL("../../components/quotation/QuotationFormalDocument.tsx", import.meta.url),
      "utf8"
    );
    const theadMatch = docSrc.match(/<thead>([\s\S]*?)<\/thead>/);
    assert.ok(theadMatch, "Expected <thead> in QuotationFormalDocument.tsx");
    const thead = theadMatch[1];
    const idxNo = thead.indexOf("No.");
    const idxProd = thead.indexOf("Product Descriptions");
    const idxCtn = thead.indexOf("#CTN");
    const idxNw = thead.indexOf("CTN-NW");
    const idxGw = thead.indexOf("CTN-GW");
    const idxCbm = thead.indexOf("CBM");
    const idxUnits = thead.indexOf("Units");
    const idxUnitPrice = thead.indexOf("Unit Price");
    const idxTotal = thead.indexOf("Total");
    assert.ok(idxNo > 0 && idxNo < idxProd, "No. column must precede Product Descriptions");
    assert.ok(idxProd < idxCtn, "#CTN must appear to the right of Product Descriptions");
    assert.ok(idxCtn < idxNw && idxNw < idxGw, "CTN-NW must appear between #CTN and CTN-GW");
    assert.ok(idxGw < idxCbm && idxCbm < idxUnits, "CTN-GW -> CBM -> Units order");
    assert.ok(idxUnits < idxUnitPrice && idxUnitPrice < idxTotal, "Units -> Unit Price -> Total order");
    assert.match(docSrc, /table-fixed/);
    assert.match(docSrc, /w-\[39%\]/);
    assert.match(docSrc, /w-\[9\.5%\]/);
    assert.match(docSrc, /w-\[11%\]/);
    assert.match(docSrc, /w-\[60px\] h-\[68px\]/);
    assert.match(docSrc, /CalendarDatePicker/);
    assert.doesNotMatch(docSrc, /type="date"/);
    assert.match(docSrc, /Add FG Product/);
    assert.match(docSrc, /Add Free-Key Row/);
    assert.match(docSrc, /onEditRowFgProduct/);
    assert.match(docSrc, /bg-amber-100/);
    assert.doesNotMatch(docSrc, /ariaLabel="Select formula"/);
    assert.match(docSrc, /@dnd-kit\/sortable/);
    assert.match(docSrc, /rounded-full.*bg-red-50/);
    assert.match(docSrc, /text-\[10\.5px\] font-extrabold/);

    const pickerSrc = readFileSync(
      new URL("../../components/quotation/QuotationFgProductPicker.tsx", import.meta.url),
      "utf8"
    );
    assert.match(pickerSrc, /col-span-7/);
    assert.match(pickerSrc, /col-span-5/);
    assert.match(pickerSrc, /border-b border-/);
    assert.doesNotMatch(pickerSrc, /All In-Stock Formulas/);
    assert.doesNotMatch(pickerSrc, /product\.minPrice/);
    assert.match(pickerSrc, /Select All/);
    assert.match(pickerSrc, /Select Item/);
    assert.match(pickerSrc, /Add Selected/);
    assert.doesNotMatch(docSrc, /Switch SB Interlab bank account/);

    // Verify FG rows cannot have free-typed product name/formula overrides in state layer
    const composerSrc = readFileSync(
      new URL("../../components/quotation/useFormalQuotationComposer.ts", import.meta.url),
      "utf8"
    );
    assert.match(composerSrc, /if \(r\.itemType !== "FREE_KEY"\) return r;/);

    const customerInfoSrc = readFileSync(
      new URL("../../components/quotation/QuotationCustomerInfoSection.tsx", import.meta.url),
      "utf8"
    );
    // Verify data integrity locks on Formal Document & Server Actions
    for (const src of [docSrc, customerInfoSrc]) {
      assert.doesNotMatch(
        src,
        /onChangeCustomerField\?\.\("companyName"/,
        "Company field must be locked to CRM Account / Address (no free-typing companyName)"
      );
      assert.doesNotMatch(
        src,
        /onChangeCustomerField\?\.\("contactName"/,
        "Customer field must be bound to CRM Contact ID (no free-typing contactName)"
      );
    }
    assert.match(docSrc, /QuotationCustomerInfoSection/);
    assert.match(customerInfoSrc, /onSelectCustomer/);
    assert.match(customerInfoSrc, /ariaLabel="Account Scope"/);
    assert.match(customerInfoSrc, /ariaLabel="Company Account"/);
    assert.match(customerInfoSrc, /onSelectAddressId/);
    assert.match(customerInfoSrc, /onSelectContactId/);
    assert.match(docSrc, /ariaLabel="Shipping mark"/);
    assert.match(docSrc, /ariaLabel="Term of Delivery"/);
    assert.match(docSrc, /ariaLabel="Payment Terms"/);
    assert.match(docSrc, /ariaLabel="Bank Account"/);
    assert.match(docSrc, /onSelectSalesOwnerId/);
    assert.match(docSrc, /onUseExportStepPrice/);
    assert.match(docSrc, /onApplyLastQuotedPrice/);
    assert.match(docSrc, /FREE_KEY_CHARGE_PRESETS/);

    // Verify decluttered sidebar removes duplicated document controls while keeping standalone AI Quick Quote
    const sidebarSrc = readFileSync(
      new URL("../../components/quotation/QuotationSidebarControls.tsx", import.meta.url),
      "utf8"
    );
    assert.doesNotMatch(sidebarSrc, /QuotationCustomerPicker/);
    assert.doesNotMatch(sidebarSrc, /Document Type/);
    assert.doesNotMatch(sidebarSrc, /Document No\./);
    assert.doesNotMatch(sidebarSrc, /Prepared By \(Sales Export\)/);
    assert.doesNotMatch(sidebarSrc, /Trade &amp; Bank Details/);
    assert.doesNotMatch(sidebarSrc, /\+ FG Product/);
    assert.doesNotMatch(sidebarSrc, /\+ Free-Key/);
    assert.match(sidebarSrc, /AI Quick Quote \(Paste Text\)/);

    const actionsSrc = readFileSync(
      new URL("../actions/quotation.ts", import.meta.url),
      "utf8"
    );
    assert.match(actionsSrc, /export async function updateQuotation/);
    assert.doesNotMatch(
      actionsSrc,
      /[\u0E01-\u0E3A\u0E40-\u0E5B]/,
      "Expected English-only messages in quotation server actions"
    );
    const customerServerSrc = readFileSync(
      new URL("./quotation-customer-server.ts", import.meta.url),
      "utf8"
    );
    assert.match(actionsSrc, /resolveVerifiedCustomerSnapshot/);
    assert.match(actionsSrc, /recordAccountShippingMarkUsage/);
    assert.match(customerServerSrc, /companyName:\s*canonicalCompanyName/);
    assert.match(actionsSrc, /getQuotationSalesReps/);
    assert.match(actionsSrc, /getCustomerLastQuotedPrices/);
    assert.match(actionsSrc, /syncQuotationPricesToCompanyPrice/);
    assert.match(actionsSrc, /currency:\s*"THB"/);
    assert.match(actionsSrc, /status:\s*QuoteStatus\.INVOICED/);
    assert.match(actionsSrc, /PRODUCT_DELETED/);
    assert.match(actionsSrc, /VARIANT_UNAVAILABLE/);

    const previewSrc = readFileSync(
      new URL("../../components/quotation/QuotationPreviewModal.tsx", import.meta.url),
      "utf8"
    );
    assert.match(previewSrc, /@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*10mm 0;\s*\}/);
    assert.match(previewSrc, /padding:\s*0 10mm !important;/);
    assert.match(previewSrc, /#quotation-preview-overlay header\.sb-header/);
    assert.match(previewSrc, /syncQuotationPricesToCompanyPrice/);
    assert.match(previewSrc, /linkedChildren/);

    const historySrc = readFileSync(
      new URL("../../components/quotation/QuotationHistoryView.tsx", import.meta.url),
      "utf8"
    );
    assert.match(historySrc, /item\.salesOwnerId !== actorId/);
    assert.match(historySrc, /q\.linkedChildren/);

    const catalogModalSrc = readFileSync(
      new URL("../../components/product/ProductCatalogPrintModal.tsx", import.meta.url),
      "utf8"
    );
    assert.match(
      catalogModalSrc,
      /#catalog-print-overlay \.formal-quotation-sheet header\.sb-header\s*\{\s*display:\s*flex !important;/
    );
    assert.match(catalogModalSrc, /Re-quote Catalog Alert/);
    assert.match(catalogModalSrc, /Sync to Customer Price List/);
    assert.match(catalogModalSrc, /Unsaved Quotation Changes/);
    assert.match(catalogModalSrc, /Save Draft &amp; Close/);
    assert.match(catalogModalSrc, /QuotationAiQuickQuoteModal/);
    assert.match(catalogModalSrc, /QuotationHistorySidebar/);
    assert.match(catalogModalSrc, /QuotationHistoryActionBar/);
    assert.match(catalogModalSrc, /View in History/);
  });

  it("groups quotation history into Account folders sorted by latest activity and supports search", () => {
    const makeDoc = (
      id: string,
      companyId: string,
      companyName: string,
      quoteNumber: string,
      documentDate: string,
      previewProductNames: string[] = []
    ): QuotationListItemDTO => ({
      id,
      quoteNumber,
      documentType: "QUOTATION",
      documentDate,
      title: null,
      status: "SENT",
      currency: "THB",
      incoterm: "FACTORY EX-WORK",
      includeOrderQty: true,
      totalCartons: 10,
      totalPieces: 120,
      subtotalAmount: 10000,
      discountAmount: 0,
      vatAmount: 0,
      totalAmount: 10000,
      totalNetWeight: 50,
      totalWeight: 60,
      totalCBM: 0.2,
      companyId,
      companyName,
      contactId: null,
      contactName: null,
      country: "Laos",
      opportunityId: null,
      opportunityTopic: null,
      creatorId: "u1",
      creatorName: "Light",
      creatorImage: null,
      salesOwnerId: "u1",
      salesOwnerName: "Light",
      revisionOfId: null,
      revisionOfQuoteNumber: null,
      linkedChildren: [],
      validUntil: null,
      sentAt: null,
      createdAt: documentDate,
      updatedAt: documentDate,
      itemCount: 1,
      previewProductNames,
    });

    const records = [
      makeDoc("d1", "c_anna", "Anna Trading", "QT112026-001", "2026-11-10T00:00:00.000Z", ["Goat Milk 1000g"]),
      makeDoc("d2", "c_bopha", "Bopha Co.", "QT112026-002", "2026-11-25T00:00:00.000Z", ["Keratin Shampoo"]),
      makeDoc("d3", "c_anna", "Anna Trading", "QT112026-007", "2026-11-28T00:00:00.000Z", ["Salt Scrub"]),
    ];

    const folders = groupQuotationsByAccount(records);
    assert.equal(folders.length, 2);
    // Anna Trading has the newest document (Nov 28), so its folder comes first
    assert.equal(folders[0].companyId, "c_anna");
    assert.deepEqual(
      folders[0].documents.map((d) => d.quoteNumber),
      ["QT112026-007", "QT112026-001"]
    );
    assert.equal(folders[1].companyId, "c_bopha");

    // Search by document number narrows cleanly to matching account folder
    const filteredByDoc = groupQuotationsByAccount(records, "002");
    assert.equal(filteredByDoc.length, 1);
    assert.equal(filteredByDoc[0].companyName, "Bopha Co.");

    // Search by product name inside quotation
    const filteredByProduct = groupQuotationsByAccount(records, "goat milk");
    assert.equal(filteredByProduct.length, 1);
    assert.equal(filteredByProduct[0].documents[0].quoteNumber, "QT112026-001");
  });

  it("scopes multi-company addresses, people, multi-value channels, and default shipping marks under a single Account Display Name", () => {
    const account: QuotationCustomerOptionDTO = {
      id: "acc_namwhan",
      name: "Namwhan Official Co., Ltd.",
      displayName: "Namwhan",
      country: "Russia",
      email: "info@namwhan.ru",
      emails: ["info@namwhan.ru", "billing@namwhan.ru"],
      phone: "+7 495 111 2222",
      phones: ["+7 495 111 2222", "+66 81 000 9999"],
      address: "Legacy address",
      taxId: "0105550000001",
      addresses: [
        {
          id: "addr_hq",
          title: "Headquarters",
          companyName: "Namwhan Official Co., Ltd.",
          type: "HEADQUARTERS",
          isDefault: true,
          address: "16/68 Banglamung, Chonburi 20150, Thailand",
          country: "Thailand",
          taxId: "0105550000001",
          branchNumber: "00000",
        },
        {
          id: "addr_ru",
          title: "Moscow Import Hub",
          companyName: "Namwhan Logistics (RU) LLC",
          type: "SHIPPING",
          isDefault: false,
          address: "10 Tverskaya St, Moscow, Russia",
          country: "Russia",
          taxId: "RU-7707083893",
          branchNumber: "00002",
        },
      ],
      shippingMarks: [
        {
          id: "sm_1",
          mark: "SB-NAMWHAN-MOSCOW / C/NO. 1-UP",
          isDefault: true,
          usageCount: 4,
          lastUsedAt: "2026-12-10T00:00:00.000Z",
        },
        {
          id: "sm_2",
          mark: "NW-AIR-EXPRESS",
          isDefault: false,
          usageCount: 1,
          lastUsedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      contacts: [
        {
          id: "ct_olga",
          name: "Olga Ivanova",
          role: "Purchasing",
          email: "olga@namwhan.ru",
          emails: ["olga@namwhan.ru", "INFO@NAMWHAN.RU"],
          phone: "+7 916 555 0101",
          phones: ["+7 916 555 0101"],
        },
        {
          id: "ct_ivan",
          name: "Ivan Petrov",
          role: "Logistics",
          email: null,
          emails: [],
          phone: "+7 916 555 0202",
          phones: ["+7 916 555 0202"],
        },
      ],
      openOpportunities: [],
      lastQuotedAt: null,
      lastQuoteNumber: null,
      lastQuoteItemCount: 0,
      quoteCount: 2,
    };

    // 1) 1-click Account selection auto-fills default company/address, primary person, channels, and default shipping mark
    const init = buildInitialCustomerSelection(account);
    assert.equal(init.addressId, "addr_hq");
    assert.equal(init.contactId, "ct_olga");
    assert.equal(init.fields.accountDisplayName, "Namwhan");
    assert.equal(init.fields.companyName, "Namwhan Official Co., Ltd.");
    assert.equal(init.fields.contactName, "Olga Ivanova");
    assert.equal(init.fields.email, "olga@namwhan.ru");
    assert.equal(init.fields.phone, "+7 916 555 0101");
    assert.equal(init.fields.taxId, "0105550000001");
    assert.equal(init.shippingMark, "SB-NAMWHAN-MOSCOW / C/NO. 1-UP");

    // 2) 1-click Company/Address bundle switch updates Company Name + Address + Tax ID + Country atomically
    const switchedEntity = applyAddressSelection(account, "addr_ru", init.fields);
    assert.equal(switchedEntity.addressId, "addr_ru");
    assert.equal(switchedEntity.accountDisplayName, "Namwhan");
    assert.equal(switchedEntity.companyName, "Namwhan Logistics (RU) LLC");
    assert.equal(switchedEntity.address, "10 Tverskaya St, Moscow, Russia");
    assert.equal(switchedEntity.taxId, "RU-7707083893");
    assert.equal(switchedEntity.country, "Russia");
    assert.equal(switchedEntity.contactName, "Olga Ivanova");

    // 3) Switching Contact Person updates Customer + Phone and falls back to Account email when contact has no email
    const switchedPerson = applyContactSelection(account, "ct_ivan", switchedEntity);
    assert.equal(switchedPerson.contactName, "Ivan Petrov");
    assert.equal(switchedPerson.phone, "+7 916 555 0202");
    assert.equal(switchedPerson.email, "info@namwhan.ru");

    // 4) Deduplicated channel options prioritize Selected Contact -> Account -> Other Contacts
    const channels = collectAccountChannelOptions(account, "ct_olga");
    assert.deepEqual(
      channels.emailOptions.map((e) => e.value),
      ["olga@namwhan.ru", "INFO@NAMWHAN.RU", "billing@namwhan.ru"]
    );
    assert.deepEqual(
      channels.phoneOptions.map((p) => p.value),
      ["+7 916 555 0101", "+7 495 111 2222", "+66 81 000 9999", "+7 916 555 0202"]
    );
    assert.equal(channels.emailOptions[0].isFromSelectedContact, true);
    assert.equal(channels.phoneOptions[1].sourceLabel, "Account");

    // 5) CRM baseline reflects selected Address + Contact accurately
    const baseline = buildCrmCustomerBaseline(account, "addr_ru", "ct_ivan");
    assert.equal(baseline?.companyName, "Namwhan Logistics (RU) LLC");
    assert.equal(baseline?.taxId, "RU-7707083893");
    assert.equal(baseline?.phone, "+7 916 555 0202");

    // 6) Re-quote restores addressId from snapshot
    assert.equal(
      resolveSelectedAddressIdFromSnapshot(account, {
        addressId: null,
        companyName: "Namwhan Logistics (RU) LLC",
        address: "10 Tverskaya St, Moscow, Russia",
      }),
      "addr_ru"
    );

    // 7) Account search keywords include subsidiary company names and contact people
    const keywords = buildAccountSearchKeywords(account);
    assert.ok(keywords.includes("Namwhan Logistics (RU) LLC"));
    assert.ok(keywords.includes("Olga Ivanova"));
  });
});
