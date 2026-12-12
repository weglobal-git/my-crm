import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { decryptPlanSecret, encryptPlanSecret, maskSecretKey } from "./config";
import {
  buildExportPitchPrompt,
  buildFallbackExportPitch,
  detectPortfolioPositioning,
  extractCleanFirstName,
  formatThbToUsdRange,
  pickBestPitchContact,
} from "./core/pitch-builder";
import { computeComtradeMarketShare, getUnM49Code } from "./comtrade-client";
import { heuristicQualifyImporter } from "./importer-qualifier";
import { classifyGooglePlaceNoiseReason } from "./country-enrichment-runner";
import { hasPlanWorkspaceAccess, isPlanAdminRole } from "./auth";
import { inferMarketHsForProduct, matchesHsFilter, normalizeCountryCode, normalizeHs6 } from "./constants";
import { cleanTradeOrbitHsCode, parseTradeOrbitCsvToMocRecords } from "./moc-client";
import {
  aggregateShipmentRecords,
  classifyCosmeticHs6,
  extractBrandStemKey,
  extractCleanEmailFromHtml,
  extractRootCompanyKey,
  isLocationStrictlyInCountry,
  isNonTargetMncOrNoise,
  isParkedOrExpiredSite,
  parseCleanLinkedInContact,
  verifyLinkedInProfileMatch,
} from "./importer-connectors";
import {
  calculateReverseExWork,
  computeRobustMedian,
  evaluateSkuMarketPriceFit,
  extractPackSizeGramsOrMl,
  getDefaultChannelPresetForCountry,
} from "./pricing-waterfall";
import {
  buildMarketSearchRequestUrl,
  detectMultiPackCount,
  extractLocalPriceFromText,
  hasShopeeCarouselPriceLeak,
  isAllowedLocalRetailUrl,
  isAmazonSponsoredOrSalonKit,
  isDropshipperNoise,
  isWrongCategoryOrMiniForHs,
  resolveListingBrandAndNormalized,
} from "./searchapi-client";

test("plan auth: allows ADMIN and departments granted export_plan menu permission", () => {
  assert.equal(isPlanAdminRole("ADMIN"), true);
  assert.equal(isPlanAdminRole("MANAGEMENT"), false);
  assert.equal(isPlanAdminRole("GENERAL"), false);
  assert.equal(isPlanAdminRole(null), false);
  assert.equal(isPlanAdminRole(undefined), false);

  assert.equal(hasPlanWorkspaceAccess({ role: "ADMIN", hasExportPlanPermission: false }), true);
  assert.equal(hasPlanWorkspaceAccess({ role: "MANAGEMENT", hasExportPlanPermission: true }), true);
  assert.equal(hasPlanWorkspaceAccess({ role: "GENERAL", hasExportPlanPermission: true }), true);
  assert.equal(hasPlanWorkspaceAccess({ role: "GENERAL", hasExportPlanPermission: false }), false);
  assert.equal(hasPlanWorkspaceAccess({ role: null, hasExportPlanPermission: true }), false);
});

test("plan constants: normalizes Thai, formal MOC, and ISO-2 country labels", () => {
  assert.equal(normalizeCountryCode("ฟิลิปปินส์"), "PH");
  assert.equal(normalizeCountryCode("สหรัฐอาหรับเอมิเรตส์"), "AE");
  assert.equal(normalizeCountryCode("สปป. ลาว"), "LA");
  assert.equal(normalizeCountryCode("U.S.A."), "US");
  assert.equal(normalizeCountryCode("S. KOREA"), "KR");
  assert.equal(normalizeCountryCode("Russian Federation"), "RU");
  assert.equal(normalizeCountryCode("VN"), "VN");
});

test("moc-client: cleans Excel-escaped TradeOrbit HS code and parses live CSV accurately", () => {
  assert.equal(cleanTradeOrbitHsCode('="3304"'), "3304");
  assert.equal(cleanTradeOrbitHsCode('=""3305.90""'), "330590");

  const samplePath = path.join(
    process.cwd(),
    "FTI TradeOrbit",
    "pivot-hscode-3304-—-สิ่งปรุงแต่งที่ใช้แต่งเสริมความงามหรือแต่งหน้า-และสิ่-ทั่วโลก-202601-202610.csv"
  );
  if (fs.existsSync(samplePath)) {
    const csv = fs.readFileSync(samplePath, "utf-8");
    const parsed = parseTradeOrbitCsvToMocRecords(csv);
    assert.ok(parsed.length > 100, `Expected >100 export countries, got ${parsed.length}`);
    const ph = parsed.find((r) => r.countryCode === "PH");
    assert.ok(ph, "Philippines must be parsed from TradeOrbit CSV");
    assert.ok(ph.accValueThb > 1_700_000_000, "Philippines HS 3304 YTD must exceed 1.7B THB");
    assert.ok(ph.accQty > 9_000_000, "Philippines HS 3304 YTD KG must exceed 9,000 tons");
  }
});

test("importer-connectors: aggregates EximRadars/B/L shipment rows into frequency and avg value", () => {
  const rows = [
    {
      importer_name: "Manila Beauty Trading Corp.",
      destination_country: "Philippines",
      hs_code: "330590",
      value_usd: "24000",
      weight_kg: "3200",
      exporter_name: "Lolane Thailand",
      product_description: "Keratin Hair Mask 500ml",
      shipment_date: "2026-08-12",
    },
    {
      importer_name: "Manila Beauty Trading Corp",
      destination_country: "Philippines",
      hs_code: "330590",
      value_usd: "36000",
      weight_kg: "4800",
      exporter_name: "Karmarts Public Co Ltd",
      product_description: "Hair Serum Keratin",
      shipment_date: "2026-10-05",
    },
    {
      importer_name: "TO ORDER",
      destination_country: "Philippines",
      hs_code: "330590",
      value_usd: "10000",
    },
  ];

  const grouped = aggregateShipmentRecords(rows, "PH", "3305");
  assert.equal(grouped.length, 1, "Should skip TO ORDER and merge normalized company variants");
  assert.equal(grouped[0].shipmentCount, 2);
  assert.equal(grouped[0].totalValueUsd, 60000);
  assert.equal(grouped[0].avgShipmentUsd, 30000);
  assert.equal(grouped[0].totalWeightKg, 8000);
  assert.equal(grouped[0].suppliers.length, 2);
  assert.equal(grouped[0].lastDate, "2026-10-05");
});

test("searchapi-client: builds accurate endpoints & params for both SerpApi and SearchAPI.io", () => {
  const serpAmazon = buildMarketSearchRequestUrl({
    provider: "serpapi",
    apiKey: "test-key",
    countryCode: "AE",
    platform: "amazon",
    query: "keratin hair mask",
  });
  assert.equal(serpAmazon.origin + serpAmazon.pathname, "https://serpapi.com/search.json");
  assert.equal(serpAmazon.searchParams.get("engine"), "amazon");
  assert.equal(serpAmazon.searchParams.get("k"), "keratin hair mask");
  assert.equal(serpAmazon.searchParams.get("amazon_domain"), "amazon.ae");

  const serpShopping = buildMarketSearchRequestUrl({
    provider: "serpapi",
    apiKey: "test-key",
    countryCode: "PH",
    platform: "google_shopping",
    query: "keratin hair mask",
  });
  assert.equal(serpShopping.searchParams.get("engine"), "google_shopping");
  assert.equal(serpShopping.searchParams.get("q"), "keratin hair mask");
  assert.equal(serpShopping.searchParams.get("gl"), "ph");

  const serpLazada = buildMarketSearchRequestUrl({
    provider: "serpapi",
    apiKey: "test-key",
    countryCode: "PH",
    platform: "lazada",
    query: "keratin hair mask",
  });
  assert.equal(serpLazada.searchParams.get("engine"), "google");
  assert.ok(serpLazada.searchParams.get("q")?.includes("site:lazada.com.ph"));

  const serpTiktok = buildMarketSearchRequestUrl({
    provider: "serpapi",
    apiKey: "test-key",
    countryCode: "PH",
    platform: "tiktok_ads",
    query: "keratin hair mask",
  });
  assert.equal(serpTiktok.searchParams.get("engine"), "tiktok_shop");

  const searchApiLazada = buildMarketSearchRequestUrl({
    provider: "searchapi",
    apiKey: "test-key",
    countryCode: "PH",
    platform: "lazada",
    query: "keratin hair mask",
  });
  assert.equal(searchApiLazada.origin + searchApiLazada.pathname, "https://www.searchapi.io/api/v1/search");
  assert.equal(searchApiLazada.searchParams.get("engine"), "lazada_search");
  assert.equal(searchApiLazada.searchParams.get("lazada_domain"), "lazada.com.ph");
});

test("pricing-waterfall: calculates exact Reverse Ex-Work from Shelf -> GP -> Dist -> Import -> CBM Freight -> Factory", () => {
  // 0.024 CBM/carton, 12 pcs/carton => floor(28 / 0.024) = 1166 cartons => 13,992 pcs/20ft
  // Freight 38,000 / 13,992 = 2.72 THB/pc, TH export 15,000 / 13,992 = 1.07 THB/pc
  const out = calculateReverseExWork({
    shelfPriceThb: 180,
    vatPct: 12,
    platformGpPct: 22,
    distributorMarginPct: 25,
    localMarketingPct: 5,
    importDutyPct: 0,
    importClearancePct: 5,
    containerType: "20ft",
    freightContainerThb: 38000,
    thExportClearanceThb: 15000,
    cbmPerCarton: 0.024,
    unitsPerCarton: 12,
    currentExWorkPriceThb: 75,
    currentFactoryCostThb: 35,
  });

  assert.equal(out.cartonsPerContainer, 1166);
  assert.equal(out.unitsPerContainer, 13992);
  assert.ok(out.seaFreightPerUnitThb > 2.5 && out.seaFreightPerUnitThb < 2.9);
  assert.ok(out.thExportPerUnitThb > 1.0 && out.thExportPerUnitThb < 1.2);
  // 180/1.12 = 160.71 -> *0.78 = 125.36 -> *0.70 = 87.75 -> /1.05 = 83.57 -> -2.72 = 80.85 FOB -> -1.07 = 79.78 Ex-Work
  assert.ok(out.targetExWorkThb > 78 && out.targetExWorkThb < 81, `Unexpected targetExWorkThb: ${out.targetExWorkThb}`);
  assert.equal(out.verdict, "GO");
  assert.equal(evaluateSkuMarketPriceFit(110, 145), "STRONG");
  assert.equal(evaluateSkuMarketPriceFit(630, 145), "STRETCH");
});

test("constants & importer-connectors: 6-digit HS matching and cosmetic HS6 classifier", () => {
  assert.equal(normalizeHs6("3305.90.00"), "330590");
  assert.equal(normalizeHs6("330610"), "330610");
  assert.equal(matchesHsFilter("3305.90.00", "330590"), true);
  assert.equal(matchesHsFilter("3305.10.90", "330590"), false);
  assert.equal(matchesHsFilter("3401.30.00", "3401"), true); // Legacy 4-digit URL compatibility
  assert.equal(classifyCosmeticHs6("Carebeau Goat Milk Shower Cream 500ml"), "340130");
  assert.equal(classifyCosmeticHs6("Bennett Vitamin C Whitening Soap"), "340111");
  assert.equal(classifyCosmeticHs6("Lolane Keratin Hair Treatment Mask"), "330590");
  assert.equal(classifyCosmeticHs6("Khaokho Herbal Hair Shampoo"), "330510");
  assert.equal(classifyCosmeticHs6("Twin Lotus Herbal Toothpaste"), "330610");
  assert.equal(classifyCosmeticHs6("Taoyeablok Deodorant Powder"), "330720");
});

test("Product-First dual-HS mapper, local currency price extractor, MNC filter, and exact LinkedIn verifier", () => {
  // Dual-HS mapping for Body Salt Scrub (CRM 3304.99.90 -> Market 330730) & Shower Cream (3401.11.50 -> 340130)
  const saltHs = inferMarketHsForProduct({
    name: "Carebeau Spa Lightening Salt (700g)",
    category: "Body Scrub",
    hsCode: "3304.99.90",
  });
  assert.equal(saltHs.primaryMarketHs6, "330730");
  assert.ok(saltHs.relatedHs6.includes("330499"));

  const showerHs = inferMarketHsForProduct({
    name: "Carebeau Goat Milk Body Shower Cream (540g)",
    category: "Shower Gel",
    hsCode: "3401.11.50",
  });
  assert.equal(showerHs.primaryMarketHs6, "340130");
  assert.ok(showerHs.relatedHs6.includes("340111"));

  // Local multi-currency price extraction + bundle unit division
  const phSingle = extractLocalPriceFromText("A BONNE SPA MILK SALT REFILL 300G ₱89.00", "PHP");
  assert.equal(phSingle?.unitPrice, 89);
  const phBundle = extractLocalPriceFromText("( SET OF 3 ) A Bonne Milk Salt Spa 350g ₱168.00", "PHP");
  assert.equal(phBundle?.bundleCount, 3);
  assert.equal(phBundle?.unitPrice, 56);
  const myPrice = extractLocalPriceFromText("Watsons Goat Milk Shower Cream RM 14.90", "MYR");
  assert.equal(myPrice?.unitPrice, 14.9);
  const vnPrice = extractLocalPriceFromText("Kem ủ tóc Keratin 145.000₫ Hasaki", "VND");
  assert.equal(vnPrice?.unitPrice, 145000);

  // Dropshipper filter
  assert.equal(isDropshipperNoise("Desertcart.ae", "https://desertcart.ae/item"), true);
  assert.equal(isDropshipperNoise("Watsons", "https://www.watsons.com.ph/item"), false);

  // MNC blacklist filter
  assert.equal(isNonTargetMncOrNoise("UNILEVER SINGAPORE PTE. LIMITED"), true);
  assert.equal(isNonTargetMncOrNoise("PROCTER & GAMBLE (SINGAPORE ) PTE LTD"), true);
  assert.equal(isNonTargetMncOrNoise("MARINA BAY SANDS PTE. LTD."), true);
  assert.equal(isNonTargetMncOrNoise("HARESH ENTERPRISES SDN. BHD."), false);
  assert.equal(isNonTargetMncOrNoise("Vibelle Distribution, Inc."), false);

  // Strict LinkedIn exact-company + country verification (must reject Baseline #0 hallucinations!)
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "HARESH ENTERPRISES SDN. BHD.",
      countryCode: "MY",
      linkedinUrl: "https://ae.linkedin.com/in/suresh-hari",
      title: "Suresh Hari - Supply Chain Planning",
      snippet: "Dubai UAE supply chain manager",
    }),
    false
  );
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "Vibelle Distribution, Inc.",
      countryCode: "PH",
      linkedinUrl: "https://ph.linkedin.com/in/juan-dela-cruz",
      title: "Juan Dela Cruz - Import Manager - Vibelle Distribution, Inc.",
      snippet: "Purchasing and import operations at Vibelle Distribution in Makati, Philippines",
    }),
    true
  );
});

test("Iteration #2 guards: strict local retail allowlist, Amazon outlier/multipack filter, clean HTML email, root dedupe & NaN-safe pricing", () => {
  // 1. Strict destination-country retail allowlist
  const vnDomains = ["hasaki.vn", "watsons.vn", "shopee.vn", "lazada.vn"];
  assert.equal(
    isAllowedLocalRetailUrl("https://shopee.vn/Sua-tam-Goat-Milk-i.123.456", vnDomains, "Sữa tắm Goat Milk 500ml"),
    true
  );
  assert.equal(
    isAllowedLocalRetailUrl("https://za.pinterest.com/pin/892064/", vnDomains, "Goat Milk Shower Gel"),
    false
  );
  assert.equal(
    isAllowedLocalRetailUrl("https://shopee.sg/800ml-Goat-Milk-i.123.456", vnDomains, "Goat Milk"),
    false
  );
  assert.equal(
    isAllowedLocalRetailUrl("https://shopee.com.my/list/goat%20milk/body%20wash", ["shopee.com.my"], "Buy goat milk body wash Online With Best Price"),
    false
  );

  // 2. Amazon sponsored & salon kit filter + multipack division
  assert.equal(
    isAmazonSponsoredOrSalonKit({
      title: "GK HAIR Global Keratin The Best 1000 ml Professional Straightening Kit",
      link: "https://www.amazon.sa/-/en/sspa/click?url=abc",
    }),
    true
  );
  assert.equal(
    isAmazonSponsoredOrSalonKit({
      title: "TRESemme Hair Mask Keratin Smooth 180Ml",
      link: "https://www.amazon.sa/-/en/TRESemme/dp/B07MV1SZ6F",
    }),
    false
  );
  assert.equal(detectMultiPackCount("Keratin Hair Mask (500ml x 2 Pack) Deep Conditioner"), 2);

  // 3. Robust median strips extreme salon blowout outliers & computes true even median
  assert.equal(computeRobustMedian([184, 192, 248, 276, 13790]), 220);
  assert.equal(extractPackSizeGramsOrMl("A Bonne Spa Milk Salt 350g"), 350);
  assert.equal(extractPackSizeGramsOrMl("Advanced Clinicals Keratin Mask (12oz)"), 355);
  assert.equal(getDefaultChannelPresetForCountry("SA"), "amazon_fba");
  assert.equal(getDefaultChannelPresetForCountry("PH"), "ecom");

  // 4. NaN-safe Reverse Ex-Work (never returns NaN even with undefined fields cast at runtime)
  const safeRes = calculateReverseExWork({
    shelfPriceThb: 180,
    vatPct: 12,
    platformGpPct: 22,
    distributorMarginPct: 25,
    importDutyPct: undefined as unknown as number,
    freightContainerThb: undefined as unknown as number,
  });
  assert.equal(Number.isFinite(safeRes.targetExWorkThb), true);
  assert.ok(safeRes.targetExWorkThb > 50);

  // 5. Clean HTML email extraction (never concatenates adjacent tags like "vina@bestbuyworld.phCall")
  const dirtyHtml = `<div><span>vina@bestbuyworld.ph</span><button>Call us</button></div>`;
  assert.equal(extractCleanEmailFromHtml(dirtyHtml), "vina@bestbuyworld.ph");

  // 6. Multi-branch & bilingual Arabic/English company deduplication
  assert.equal(
    extractRootCompanyKey("Nazih Cosmetics (Arouba Showroom)", "http://www.nazih.com/"),
    extractRootCompanyKey("Nazih Cosmetics (Rawdah Showroom)", "https://nazih.com/")
  );
  assert.equal(
    extractRootCompanyKey("Al Awarid Cosmetics Trading", "http://ae.awarid.com/"),
    extractRootCompanyKey("عوارض للتجميل Awarid cosmetics", "https://www.awarid.com/")
  );

  // 7. Iteration #3 Pivot guards: OEM/packaging/chemical/food/MLM noise + strict country lock + VN category URL block + template email filter
  assert.equal(isNonTargetMncOrNoise("DSM Packaging Sdn.Bhd."), true);
  assert.equal(isNonTargetMncOrNoise("Biocoslab | OEM Skin Care Manufacturing"), true);
  assert.equal(isNonTargetMncOrNoise("DXN Distributor"), true);
  assert.equal(isNonTargetMncOrNoise("Noda Trading Company. Food Goods Wholesale & Retail"), true);
  assert.equal(isNonTargetMncOrNoise("Acme Cosmetics OEM Factory Corp"), true);
  assert.equal(isNonTargetMncOrNoise("Companies Chemicals Nguyen Ba"), true);
  assert.equal(isNonTargetMncOrNoise("Binondo Beauty Supply"), false);
  assert.equal(isNonTargetMncOrNoise("Glam House Dubai – B2B Arabia Beauty Hub, Distributor & Wholesaler UAE"), false);

  assert.equal(
    isLocationStrictlyInCountry({
      targetCountryCode: "SA",
      address: "Sharjah - Al Majaz 2 - United Arab Emirates",
      phone: "+971 6 550 8890",
      website: "http://ae.awarid.com/",
    }),
    false
  );
  assert.equal(
    isLocationStrictlyInCountry({
      targetCountryCode: "SA",
      address: "King Abdulaziz Rd, Al Mursilat, Riyadh 12463, Saudi Arabia",
      phone: "+966 11 269 6001",
      website: "https://unipharma.sa/",
    }),
    true
  );

  assert.equal(
    isAllowedLocalRetailUrl("https://hasaki.vn/danh-muc/sua-tam-xa-bong-tam-c26.html", vnDomains, "Mua Sữa Tắm Chính Hãng 100% Tại Hasaki.vn"),
    false
  );
  assert.equal(
    isAllowedLocalRetailUrl("https://www.watsons.vn/vi/cham-soc/sua-tam/c/0403001", vnDomains, "Sữa/Gel Tắm | Watsons Việt Nam"),
    false
  );
  assert.equal(
    extractCleanEmailFromHtml(`<a href="mailto:info@brighthems.com">demo</a><span>sales@realdist.com</span>`, "https://realdist.com"),
    "sales@realdist.com"
  );
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "Binondo Beauty Supply",
      countryCode: "PH",
      linkedinUrl: "https://ph.linkedin.com/in/someone-other",
      title: "Other Person - Unrelated Corp",
      snippet: "Maipapakilala ka ni Someone sa 3 tao sa Binondo Beauty Supply",
    }),
    false
  );

  // 8. Iteration #4 guards: Vietnamese LinkedIn boilerplate, non-buyer role filter, inverted title parse, 340130 bar soap/carton/mini filter & dual-key stem dedupe
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "HASAKI VIETNAM",
      countryCode: "VN",
      linkedinUrl: "https://vn.linkedin.com/in/nguyen-thanh-phong-966871a3",
      title: "Nguyễn Thanh Phong - Digital Marketing Manager at ...",
      snippet: "Digital Marketing Manager ... Xem kết nối lẫn nhau với Nguyễn Thanh. Nguyễn Thanh có thể giới thiệu bạn với 4 người tại Hasaki Vietnam Joint",
    }),
    false
  );
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "HASAKI VIETNAM",
      countryCode: "VN",
      linkedinUrl: "https://vn.linkedin.com/in/onghiepcuong",
      title: "Ông Hiệp Cường - Human Resources Director at Hasaki.vn",
      snippet: "Human Resources Director at Hasaki.vn",
    }),
    false
  );
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "HASAKI VIETNAM",
      countryCode: "VN",
      linkedinUrl: "https://vn.linkedin.com/in/khuong-huynh-84663871",
      title: "Khuong Huynh - Commercial Director at Hasaki.vn",
      snippet: "Commercial Director at Hasaki.vn",
    }),
    true
  );
  const parsedExec = parseCleanLinkedInContact(
    "CEO at Fakhruddin General Trading LLC - Dubai",
    "CEO at Fakhruddin General Trading LLC · Mohammed Fakhruddin, alongside his brothers...",
    "https://ae.linkedin.com/in/mohdibhai"
  );
  assert.equal(parsedExec.name, "Mohammed Fakhruddin");
  assert.equal(parsedExec.title, "CEO at Fakhruddin General Trading LLC");

  assert.equal(detectMultiPackCount("Goat Milk Cream Body Wash 1000mlx12s"), 12);
  assert.equal(detectMultiPackCount("Guardian essential goat milk shower cream (1liter-600ml-600ml)"), 3);
  assert.equal(isWrongCategoryOrMiniForHs("BENNETT SOAP NATURAL EXTRACTS VITAMIN C&E", "340130"), true);
  assert.equal(isWrongCategoryOrMiniForHs("Mannings Goat Milk Shower Cream 100ml", "340130"), true);
  assert.equal(isWrongCategoryOrMiniForHs("Yagishi Goat Milk Body Wash 500mL", "340130"), false);
  assert.equal(isWrongCategoryOrMiniForHs("Himalayan Body Scrub 60G", "330730"), true);

  assert.equal(
    isWrongCategoryOrMiniForHs(
      "Foaming Salt Scrub with Tea Tree & Aloe Vera",
      "330730",
      "https://shopee.com.my/Himalayan-Body-Scrub-60G-Foaming-Salt-Scrub-i.1.2"
    ),
    true
  );
  assert.equal(isWrongCategoryOrMiniForHs("SCRUB BY CAREBEAU ORIGINAL", "340130"), true);
  assert.equal(
    extractLocalPriceFromText(
      "CANMER Shower Cream 400ml. Related Products 12. 2 PCS Goat Milk Black Soap 100gm RM8.48",
      "MYR"
    ),
    null
  );
  const parsedLocExec = parseCleanLinkedInContact(
    "Zainab Fakhruddin - Dubai",
    "Zainab Fakhruddin. COO Fakhruddin General Trading | CEO of Retail Division & Board Member",
    "https://ae.linkedin.com/in/zainab-fakhruddin"
  );
  assert.ok(parsedLocExec.title.includes("COO Fakhruddin General Trading"));

  assert.equal(
    extractBrandStemKey("NANA BEAUTY - THIÊN ĐƯỜNG MỸ PHẨM"),
    extractBrandStemKey("MỸ PHẨM NANABEAUTY - CHI NHÁNH 2")
  );

  // 9. Iteration #5 guards: real Shopee truncated carousel price leaks, "(354ml / 1L)" non-multipack,
  // hybrid shower cream scrub, separate-entity/Admin LinkedIn guard, parked domains & generic Maps pins
  assert.equal(detectMultiPackCount("Body Wash Fragrance Free (354ml / 1L)"), 1);
  assert.equal(detectMultiPackCount("Carebeau Goat Milk Shower Cream 540/1000g"), 1);
  assert.equal(
    extractLocalPriceFromText(
      "Soap, shower cream Mix Carebeau Goat Milk Shower Cream 540/1000 g ... Dettol Shower Gel Body Wash Fresh 500MLRM13.39 · 4.BIOSHIELD",
      "MYR"
    ),
    null
  );
  assert.equal(
    extractLocalPriceFromText(
      "... A Bonne' Whip Shower Cream - 2 Variations to Choose ( ... Body Wash Fragrance Free (354ml / 1L)RM44.82 · 5.SHIFA HERB",
      "MYR"
    ),
    null
  );
  assert.equal(
    extractLocalPriceFromText(
      "Buy A Bonne Spa Milk Salt Scrub (320G) online today! ... Perfect Beauty Snail 24K Gold Spa Salt Scrub 350g₱59 · 3.A Bonne Spa",
      "PHP"
    ),
    null
  );
  assert.equal(
    extractLocalPriceFromText(
      "SPA Salt 1 Kg FOOT SPA SALT. 1/5. Sold Out. RM26.95. SPA Salt 1 Kg.",
      "MYR"
    )?.unitPrice,
    26.95
  );
  assert.equal(
    hasShopeeCarouselPriceLeak(
      "JOJI MILKY SPA SALT SCRUB+SABUN GLUTARM13.50 · 4.Epsom Salt",
      "https://shopee.com.my/KIKIS-i.1.2"
    ),
    true
  );
  assert.equal(isWrongCategoryOrMiniForHs("A Bonne' Shower Cream Scrub - 2 Variants to Choose (250g)", "340130"), true);
  assert.equal(
    verifyLinkedInProfileMatch({
      companyName: "Fakhruddin General Trading LLC",
      countryCode: "AE",
      linkedinUrl: "https://ae.linkedin.com/in/ishtiaq-aziz",
      title: "ishtiaq aziz - Assistant Manager Administration at Akbar Ali ...",
      snippet: "Assistant Manager Administration at Akbar Ali Fakhruddin General Trading LLC ... Purchasing Officer. Fakhruddin General Trading LLC.",
    }),
    false
  );
  assert.equal(
    isParkedOrExpiredSite(
      "https://www.expireddomains.com/domain/durratannoor.com",
      "<title>durratannoor.com is for sale</title>"
    ),
    true
  );
  assert.equal(isNonTargetMncOrNoise("Louis Vuitton (Malaysia) Sdn Bhd"), true);
  assert.equal(isNonTargetMncOrNoise("salon supplies wholesale"), true);
  assert.equal(isNonTargetMncOrNoise("Provincial Distributor"), true);
});

test("Phase 1 & 2: UN Comtrade market share math and Importer Website Qualifier heuristics", () => {
  // 1. UN Comtrade market share math
  assert.equal(getUnM49Code("PH"), 608);
  assert.equal(getUnM49Code("FR"), 251);
  assert.equal(getUnM49Code("NO"), 579);
  assert.equal(getUnM49Code("FI"), 246);

  const share = computeComtradeMarketShare({
    countryCode: "PH",
    hsCode: "330590",
    year: 2024,
    source: "UN_COMTRADE_LIVE",
    rows: [
      { partnerCode: 0, primaryValue: 40_000_000, netWgt: 16_000_000 },
      { partnerCode: 156, primaryValue: 15_200_000, netWgt: 10_000_000 }, // China
      { partnerCode: 764, primaryValue: 14_800_000, netWgt: 3_333_333 }, // Thailand
      { partnerCode: 410, primaryValue: 4_000_000, netWgt: 500_000 }, // South Korea
    ],
  });
  assert.ok(share);
  assert.equal(share.totalImportUsd, 40_000_000);
  assert.equal(share.thailandSharePct, 37);
  assert.equal(share.thailandRank, 2);
  assert.equal(share.avgWorldUsdPerKg, 2.5);
  assert.ok(share.thailandUsdPerKg && share.thailandUsdPerKg > 4.4 && share.thailandUsdPerKg < 4.5);
  assert.equal(share.topCompetitors[1]?.isThailand, true);

  // 2. Official FDA gov registry fast-path qualification
  const myGov = heuristicQualifyImporter({
    companyName: "HARESH ENTERPRISES SDN. BHD.",
    source: "MY_NPRA",
    shipmentCount: 22,
    brands: ["YOKO SPA MILK SALT 300G"],
    websiteText: "",
  });
  assert.equal(myGov.businessRole, "IMPORTER_DISTRIBUTOR");
  assert.equal(myGov.importExperience, "PROVEN");
  assert.equal(myGov.factoryFit, "HIGH");
  assert.equal(myGov.obmFit, true);
  assert.equal(myGov.method, "GOV_REGISTRY");

  // 3. Salon equipment dealer rejection (low factory fit for FMCG cosmetics)
  const equip = heuristicQualifyImporter({
    companyName: "MTN Esthetique Equipment Inc",
    source: "GOOGLE_PLACES",
    shipmentCount: null,
    brands: [],
    websiteText:
      "We supply hydraulic chair, facial machine, IPL machine, RF machine, slimming machine, salon furniture, and spa bed for aesthetic clinics.",
  });
  assert.equal(equip.businessRole, "SALON_EQUIPMENT");
  assert.equal(equip.factoryFit, "LOW");
  assert.equal(equip.obmFit, false);

  // 4. Multi-origin B2B cosmetics importer detection
  const dist = heuristicQualifyImporter({
    companyName: "Fakhruddin General Trading LLC",
    source: "GOOGLE_PLACES",
    shipmentCount: null,
    brands: [],
    websiteText:
      "Official distributor and B2B wholesale importer of cosmetics, shampoo, hair mask, shower cream and personal care brands from Thailand, South Korea and Europe. We also carry our own in-house brand.",
  });
  assert.equal(dist.businessRole, "IMPORTER_DISTRIBUTOR");
  assert.equal(dist.importExperience, "PROVEN");
  assert.equal(dist.factoryFit, "HIGH");
  assert.equal(dist.obmFit, true);
  assert.equal(dist.oemFit, true);
  assert.ok(dist.carriedOriginCountries.includes("Thailand"));
  assert.ok(dist.carriedOriginCountries.includes("South Korea"));
});

test("DB-3 Web hardening: maskSecretKey never leaks short keys, encryption fails closed without dedicated secret, and listing brand normalization strips noise", () => {
  // 1. maskSecretKey strict masking
  assert.equal(maskSecretKey(null), null);
  assert.equal(maskSecretKey(""), null);
  assert.equal(maskSecretKey("   "), null);
  assert.equal(maskSecretKey("1234567"), "••••••••");
  assert.equal(maskSecretKey("12345678"), "••••••••");
  assert.equal(maskSecretKey("123456789012345"), "••••••••"); // 15 chars -> fully masked
  assert.equal(maskSecretKey("1234567890123456"), "••••3456"); // 16 chars -> last 4 only
  assert.equal(maskSecretKey("hk_live_1234567890abcd"), "••••abcd");

  // 2. Encryption fails closed when only DATABASE_URL is present (never derives key from DATABASE_URL)
  const savedEnv = {
    AI_SECRET_KEY_RING: process.env.AI_SECRET_KEY_RING,
    AI_SECRET_ACTIVE_VERSION: process.env.AI_SECRET_ACTIVE_VERSION,
    EXPORT_CONFIG_ENCRYPTION_KEY: process.env.EXPORT_CONFIG_ENCRYPTION_KEY,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    AUTH_SECRET: process.env.AUTH_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
  };
  try {
    delete process.env.AI_SECRET_KEY_RING;
    delete process.env.AI_SECRET_ACTIVE_VERSION;
    delete process.env.EXPORT_CONFIG_ENCRYPTION_KEY;
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.AUTH_SECRET;
    process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/testdb";

    assert.throws(
      () => encryptPlanSecret("hunter_secret_key_1234567890"),
      /Server encryption secret is not configured/
    );

    // Succeeds & round-trips with dedicated EXPORT_CONFIG_ENCRYPTION_KEY
    process.env.EXPORT_CONFIG_ENCRYPTION_KEY = "unit-test-dedicated-encryption-secret-32b";
    const plaintext = "hunter_secret_key_1234567890";
    const encrypted = encryptPlanSecret(plaintext);
    assert.ok(encrypted.startsWith("env1:"));
    assert.equal(encrypted.includes(plaintext), false);
    assert.equal(decryptPlanSecret(encrypted), plaintext);
    const encParts = encrypted.split(":");
    const tamperedCipher = `${encParts[0]}:${encParts[1]}:${encParts[2]}:${encParts[3].startsWith("A") ? "B" : "A"}${encParts[3].slice(1)}`;
    assert.equal(decryptPlanSecret(tamperedCipher), null);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // 3. Listing brand & normalizedBrand extraction (carousel noise stripped, stopwords rejected)
  assert.deepEqual(
    resolveListingBrandAndNormalized({ rawBrand: null, title: "Carebeau Spa Milk Salt 700g" }),
    { brand: null, normalizedBrand: "carebeau" }
  );
  assert.deepEqual(
    resolveListingBrandAndNormalized({
      rawBrand: null,
      title: "Generic Exfoliating Scrub 300g",
      snippet: "Nice scrub ... Related Products · 3. A Bonne Spa Milk Salt",
    }),
    { brand: null, normalizedBrand: null }
  );
  assert.deepEqual(
    resolveListingBrandAndNormalized({ rawBrand: "Official Store", title: "Moisturizing Body Cream" }),
    { brand: "Official Store", normalizedBrand: null }
  );
  assert.deepEqual(
    resolveListingBrandAndNormalized({ rawBrand: "A Bonne'", title: "Spa Milk Salt" }),
    { brand: "A Bonne'", normalizedBrand: "a bonne" }
  );
});

test("Hybrid Importer-First Pitch Builder: personalizes executive greeting, avoids A Bonne cannibalization, uses USD-only + 40+ countries + Carebeau portfolio + WhatsApp opener", () => {
  // 1. Contact prioritization & first-name extraction
  assert.equal(extractCleanFirstName("Ms. Beatriz Pineda-Siy"), "Beatriz");
  assert.equal(extractCleanFirstName("Dr. Somchai Prasert"), "Somchai");
  const picked = pickBestPitchContact([
    { contactType: "ROLE_INBOX", fullName: "Customer Care", email: "customercare@vanityconnections.com" },
    { contactType: "PERSON", fullName: "Anne Manarang", jobTitle: "Partner", email: null },
    { contactType: "PERSON", fullName: "Beatriz Pineda-Siy", jobTitle: "Founder, Owner & CEO", email: "beatriz@vanityconnections.com" },
  ]);
  assert.ok(picked);
  assert.equal(picked.firstName, "Beatriz");
  assert.equal(picked.fullName, "Beatriz Pineda-Siy");

  // 2. Anti-cannibalization: A Bonne overlaps with Health & Spa (salt scrub), so Hair Care & Body Care lead!
  const pos = detectPortfolioPositioning({
    carriedBrands: ["A Bonne"],
    researchSummary: "Authorized distributor of A Bonne Spa Milk Salt in Philippines",
  });
  assert.ok(pos.overlappingCategories.includes("Health & Spa"));
  assert.equal(pos.recommendedCategories[0].label, "Hair Care");
  assert.equal(pos.recommendedCategories[1].label, "Body Care");

  // 3. USD-only price range helper (never quotes Thai Baht)
  const usdRange = formatThbToUsdRange([41, 69], 34.5);
  assert.equal(usdRange, "~$1.19–$2.00/unit FOB Thailand");
  assert.equal(usdRange?.includes("฿"), false);

  // 4. Prompt & Fallback Pitch contain 40+ countries, Carebeau portfolio URL, Beatriz greeting, USD, and WhatsApp opener — ZERO Thai Baht!
  const ctx = {
    companyName: "Vanity Connections",
    countryCode: "PH",
    countryName: "Philippines",
    currency: "PHP",
    ftaDutyPct: 0,
    regSummary: "PH FDA LTO + Cosmetic Notification (ASEAN ACD PIF)",
    primarySource: "ANTIGRAVITY_LOCAL_AGENT",
    verificationStatus: "UNVERIFIED_AI",
    entityRole: "IMPORTER_DISTRIBUTOR",
    obmFit: true,
    oemFit: true,
    shipmentCount: 1,
    avgValuedUsd: null,
    totalBlValueUsd: null,
    carriedBrands: ["A Bonne"],
    topSuppliers: [],
    website: "https://vanityconnections.com",
    researchSummary: "Distributor of A Bonne in the Philippines",
    bestContact: picked,
    nearestPortName: "Port of Manila",
    nearestPortDistanceKm: 18,
    fobUsdRangeLabel: usdRange,
    medianShelfLocalLabel: "Median online shelf ~95 PHP",
    positioning: pos,
    preferredSkuName: null,
    sampleSkuLinesUsd: ["Carebeau Keratin Hair Treatment (~$1.45 FOB)"],
  };

  const prompt = buildExportPitchPrompt(ctx);
  assert.ok(prompt.includes("Hi Beatriz,"));
  assert.ok(prompt.includes("40+ countries"));
  assert.ok(prompt.includes("300+ products"));
  assert.ok(prompt.includes("www.carebeau-enjoy.com"));
  assert.ok(prompt.includes("Port of Manila"));
  assert.ok(prompt.includes("ZERO UNIT PRICE NUMBERS"));
  assert.ok(prompt.includes("STRICT OBM-ONLY MODE"));
  assert.ok(prompt.includes("BILINGUAL OUTPUT"));
  assert.ok(prompt.includes("STRICT SENDER NAME & FACT LOCK"));
  assert.ok(prompt.includes('Always introduce yourself as "Jakkaphan"'));
  assert.ok(prompt.includes("factory-direct pricing"));

  const promptWithRepeat = buildExportPitchPrompt({
    ...ctx,
    previousPitch: {
      subject: "Old Subject",
      aiOpener: "Old opener text",
      variationAngleId: "MARGIN_DIRECT",
    },
  });
  assert.ok(promptWithRepeat.includes("ANTI-REPEAT GUARD"));
  assert.ok(promptWithRepeat.includes("Old Subject"));
  assert.ok(prompt.includes("MOQ"));
  assert.ok(prompt.includes("samples"));

  const fallback = buildFallbackExportPitch(ctx, 85);
  assert.ok(fallback.pitchEmailSubject.includes("Vanity Connections"));
  assert.equal(/private label/i.test(fallback.pitchEmailSubject), false);
  assert.ok(fallback.pitchMessage.startsWith("Hi Beatriz,"));
  assert.ok(fallback.pitchMessage.includes("over 40 countries"));
  assert.ok(fallback.pitchMessage.includes("more than 300 products"));
  assert.ok(fallback.pitchMessage.includes("no trading middlemen"));
  assert.ok(fallback.pitchMessage.includes("www.carebeau-enjoy.com"));
  assert.ok(fallback.pitchMessage.includes("Form D under ASEAN ATIGA"));
  assert.ok(fallback.pitchMessage.includes("Jakkaphan (Boy) Jindarug"));
  assert.ok(fallback.aiOpener.length > 20);
  assert.ok(/factory-direct pricing/i.test(fallback.pitchMessage));
  assert.equal(/\b(OEM|Private Label)\b/i.test(fallback.pitchMessage), false);
  assert.ok(/MOQ details/i.test(fallback.pitchMessage));
  assert.ok(/samples/i.test(fallback.pitchMessage));
  assert.equal(fallback.pitchMessage.includes("฿"), false);
  assert.equal(fallback.whatsappOpener.includes("฿"), false);
  assert.equal(/\$\d/.test(fallback.pitchMessage), false, "No unit price numbers in Day-0 email");
  assert.equal(/\$\d/.test(fallback.whatsappOpener), false, "No unit price numbers in WhatsApp");
  assert.equal(/[—–]/.test(fallback.pitchMessage), false, "No em/en dashes in humanized email");
  assert.equal(/without any product overlap/i.test(fallback.pitchMessage), false);
  assert.ok(fallback.whatsappOpener.startsWith("Hi Beatriz,"));
  assert.ok(fallback.pitchEmailSubjectTh.includes("Vanity Connections"));
  assert.ok(fallback.aiOpenerTh.includes("Vanity Connections"));
  assert.ok(fallback.pitchMessageTh.startsWith("สวัสดีคุณ Beatriz ครับ"));
  assert.ok(fallback.pitchMessageTh.includes("ไม่ผ่านตัวกลาง"));
  assert.ok(fallback.whatsappOpenerTh.startsWith("สวัสดีคุณ Beatriz ครับ"));
});

test("B2B Qualifier & Noise Filter: no-website retail shops downgrade to UNCLEAR/LOW while real wholesalers/corps stay MEDIUM", () => {
  // 1. Small retail shops without corporate site or B2B tokens -> UNCLEAR / LOW fit
  for (const retailName of ["Ri Ri Beauty", "MON Cosmetics (II)", "Heffey Skin Care MDY", "Beauty Diary"]) {
    const q = heuristicQualifyImporter({
      companyName: retailName,
      source: "GOOGLE_PLACES",
      shipmentCount: null,
      brands: [],
      websiteText: "",
    });
    assert.equal(q.businessRole, "UNCLEAR", `${retailName} should be UNCLEAR`);
    assert.equal(q.factoryFit, "LOW", `${retailName} should be LOW fit`);
    assert.equal(q.obmFit, false);
    assert.equal(q.oemFit, false);
  }

  // 2. Real B2B wholesalers & registered Co., Ltd. entities without website stay WHOLESALER / MEDIUM fit
  for (const b2bName of [
    "Sein Shwe Yati Co., Ltd",
    "Imbdistributiongroup",
    "Kaung Chin Lar Cosmetic Wholesale",
    "CMA Shop3(Wholesale)",
  ]) {
    const q = heuristicQualifyImporter({
      companyName: b2bName,
      source: "GOOGLE_PLACES",
      shipmentCount: null,
      brands: [],
      websiteText: "",
    });
    assert.equal(q.businessRole, "WHOLESALER", `${b2bName} should remain WHOLESALER`);
    assert.equal(q.factoryFit, "MEDIUM", `${b2bName} should remain MEDIUM fit`);
    assert.equal(q.obmFit, true);
  }

  // 3. Google Maps noise filter drops branch numerals, cosmetic centers, and fragrance houses, keeps B2B
  assert.equal(classifyGooglePlaceNoiseReason("MON Cosmetics (II)"), "RETAIL_SHOP_OR_MALL_BRANCH");
  assert.equal(
    classifyGooglePlaceNoiseReason("Spice Girls Cosmetic Center"),
    "RETAIL_SHOP_OR_MALL_BRANCH"
  );
  assert.equal(classifyGooglePlaceNoiseReason("Myanmar iberchem"), "RAW_MATERIAL_FRAGRANCE_HOUSE");
  assert.equal(classifyGooglePlaceNoiseReason("Paradise Products Co., Ltd."), null);
  assert.equal(classifyGooglePlaceNoiseReason("Khaing Lay Cosmetics Wholesale Shop"), null);
});
