import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  normalizeEntityName,
  computeBrandStemKey,
  computeMatchingCoreKey,
  isNonTargetMncOrNoise,
  isPlaceholderContactName,
  isB2cSupportContact,
  hasStreetOrUnitNumber,
  shouldPreserveExistingAddressOverCoarser,
  classifyConsigneeRole,
  isLocationStrictlyInCountry,
  normalizePhoneE164,
  extractMobileWhatsappDigits,
} from "./entity-normalizer";
import {
  buildAcraExactQueryVariants,
  buildAcraFallbackSearchQuery,
  isAcraDeregisteredStatus,
} from "./gov-sync";
import {
  SKIP_DOMAINS,
  extractRegistrableDomain,
  extractRegistrableDomainString,
  isPrivateOrLoopbackHost,
  normalizeEmail,
  isFreeEmailDomain,
  doesEmailMatchRootDomain,
  isRoleInboxEmail,
  normalizeLinkedinSlug,
} from "./domain-extractor";
import {
  BRAND_ALIAS_MAP,
  GENERIC_BRAND_STOPWORDS,
  normalizeBrandKey,
  extractThaiBrandsFromText,
  classifyCosmeticHs6,
} from "./brand-normalizer";
import {
  parseIsoDateStrict,
  formatIsoDateUtc,
  isEvidenceStale,
} from "./date-parser";
import {
  SOURCE_TRUST_RANK,
  IMPORT_EXPERIENCE_RANK,
  VERIFICATION_STATUS_RANK,
  SYSTEM_COMPUTED_ENTITY_FIELDS,
  getFieldPrecedenceRank,
  getSourceTrustTierForProvider,
  mergeEntityFields,
  mergeContactFields,
  type ExportEntityMutableState,
  type ExportContactMutableState,
} from "./survivorship-merger";

// ============================================================================
// 0. RUNTIME BOUNDARY INVARIANT: ZERO `import "server-only"`
// ============================================================================

test("core boundary: ZERO server-only imports in src/lib/plan/core/*", () => {
  const coreDir = path.join(process.cwd(), "src", "lib", "plan", "core");
  const files = fs.readdirSync(coreDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(files.length >= 5, `Expected at least 5 core modules, found ${files.length}`);
  for (const file of files) {
    const content = fs.readFileSync(path.join(coreDir, file), "utf-8");
    assert.equal(
      /^\s*import\s+["']server-only["']|require\(\s*["']server-only["']\s*\)/m.test(content),
      false,
      `${file} MUST NOT import "server-only"`
    );
  }
});

// ============================================================================
// 1. ENTITY NORMALIZER TESTS
// ============================================================================

test("entity-normalizer: Vietnamese NFD diacritic folding & đ mapping", () => {
  assert.equal(normalizeEntityName("Công ty TNHH Mỹ Phẩm"), "my pham");
  assert.equal(normalizeEntityName("Công ty TNHH Mỹ Phẩm Đại Phát"), "my pham dai phat");
  assert.equal(normalizeEntityName("CÔNG TY CỔ PHẦN HASAKI BEAUTY & CLINIC"), "hasaki beauty clinic");
  assert.equal(normalizeEntityName("Hasaki Vietnam JSC"), "hasaki vietnam");
  assert.equal(normalizeEntityName("Công ty TNHH TM DV Xuất Nhập Khẩu Hoa Mai"), "xuat nhap khau hoa mai");
});

test("entity-normalizer: preserves Non-Latin scripts (Arabic, Japanese, Chinese, Thai) and never strips to empty", () => {
  // Japanese (must preserve dakuten/handakuten like パ, ジ)
  const jp = normalizeEntityName("株式会社コスメジャパン");
  assert.equal(jp, "コスメジャパン");
  assert.ok(jp.includes("パ"), "Japanese handakuten must survive NFC re-composition");

  // Chinese
  assert.equal(normalizeEntityName("上海美妆贸易有限公司"), "上海美妆贸易");
  assert.equal(normalizeEntityName("广州美丽化妆品有限责任公司"), "广州美丽化妆品");

  // Arabic (must preserve Arabic letters and strip legal suffix safely)
  const ar = normalizeEntityName("شركة العوارض للتجارة ذ.م.م");
  assert.equal(ar, "العوارض للتجارة");
  const arBare = normalizeEntityName("عوارض للتجميل");
  assert.equal(arBare, "عوارض للتجميل");

  // Thai (must preserve tone marks & vowels)
  const th = normalizeEntityName("บริษัท เอสบี อินเตอร์แล็บ จำกัด (มหาชน)");
  assert.equal(th, "เอสบี อินเตอร์แล็บ");
});

test("entity-normalizer: strips multi-country legal suffixes without emptying core brand tokens", () => {
  assert.equal(normalizeEntityName("HARESH ENTERPRISES SDN. BHD."), "haresh enterprises");
  assert.equal(normalizeEntityName("DKSH (M) Sdn. Bhd."), "dksh");
  assert.equal(normalizeEntityName("DKSH (S) Pte. Ltd."), "dksh");
  assert.equal(normalizeEntityName("Acme Cosmetics Private Limited"), "acme cosmetics");
  assert.equal(normalizeEntityName("Fakhruddin General Trading L.L.C."), "fakhruddin");
  assert.equal(normalizeEntityName("Fakhruddin Trading LLC"), "fakhruddin");
  assert.equal(normalizeEntityName("Al Awarid Cosmetics Trading LLC"), "al awarid cosmetics");
  assert.equal(normalizeEntityName("Vibelle Distribution, Inc."), "vibelle distribution");
  assert.equal(normalizeEntityName("Manila Beauty Trading Corp."), "manila beauty");
  assert.equal(normalizeEntityName("PT. Sumber Kosmetik Indonesia Tbk"), "sumber kosmetik indonesia");
  assert.equal(normalizeEntityName("CV. Indah Jaya"), "indah jaya");
  assert.equal(normalizeEntityName("AusBeauty Distributors Pty. Ltd."), "ausbeauty distributors");
  assert.equal(normalizeEntityName("Tokyo Beauty Co., Ltd."), "tokyo beauty");
  assert.equal(normalizeEntityName("Nordic Beauty A.S."), "nordic beauty");
  // Must NOT empty when only soft corporate words or legal forms are left
  assert.equal(normalizeEntityName("Trading Co., Ltd."), "trading");
  assert.equal(normalizeEntityName("Company Limited"), "company");
  assert.equal(normalizeEntityName("A.S. Watson Group"), "a s watson group");
  assert.equal(normalizeEntityName("   "), "");
});

test("entity-normalizer: computeBrandStemKey & computeMatchingCoreKey group multi-branch & bilingual variants", () => {
  assert.equal(
    computeBrandStemKey("NANA BEAUTY - THIÊN ĐƯỜNG MỸ PHẨM"),
    computeBrandStemKey("MỸ PHẨM NANABEAUTY - CHI NHÁNH 2")
  );
  assert.equal(
    computeBrandStemKey("NANA BEAUTY - THIÊN ĐƯỜNG MỸ PHẨM"),
    computeBrandStemKey("Mỹ Phẩm NANA Beauty & Cosmetics")
  );
  assert.equal(
    computeBrandStemKey("Nazih Cosmetics (Arouba Showroom)"),
    computeBrandStemKey("Nazih Cosmetics (Rawdah Showroom)")
  );
  assert.equal(
    computeBrandStemKey("Al Awarid Cosmetics Trading"),
    computeBrandStemKey("عوارض للتجميل Awarid cosmetics")
  );
  // Non-Latin stem preserved
  assert.equal(computeBrandStemKey("株式会社コスメジャパン"), "stem:コスメジャパン");
  assert.equal(computeBrandStemKey("   "), null);

  // Matching core key collapses B/L vs FDA variants
  assert.equal(
    computeMatchingCoreKey("HARESH ENTERPRISES SDN. BHD."),
    computeMatchingCoreKey("HARESH ENTERPRISE (M) SDN BHD")
  );
  assert.equal(
    computeMatchingCoreKey("VIBELLE DISTRIBUTION, INC."),
    computeMatchingCoreKey("Vibelle Distribution Philippines Corp")
  );
  assert.equal(computeMatchingCoreKey("株式会社コスメジャパン"), "core:コスメジャパン");
  assert.equal(computeMatchingCoreKey(""), null);
});

test("entity-normalizer: isNonTargetMncOrNoise fixes LION CORPORATION bug & supports extraText", () => {
  // Explicit regression test for trailing \b bug on `lion\s+corp`
  assert.equal(isNonTargetMncOrNoise("LION CORPORATION (SINGAPORE) PTE LTD"), true);
  assert.equal(isNonTargetMncOrNoise("LION CORP (MALAYSIA) SDN BHD"), true);
  assert.equal(isNonTargetMncOrNoise("UNILEVER SINGAPORE PTE. LIMITED"), true);
  assert.equal(isNonTargetMncOrNoise("PROCTER & GAMBLE (SINGAPORE) PTE LTD"), true);
  assert.equal(isNonTargetMncOrNoise("L'Oréal Malaysia Sdn Bhd"), true);
  assert.equal(isNonTargetMncOrNoise("Biocoslab | OEM Skin Care Manufacturing"), true);
  assert.equal(isNonTargetMncOrNoise("DSM Packaging Sdn.Bhd."), true);
  assert.equal(isNonTargetMncOrNoise("salon supplies wholesale"), true);

  // Expanded MNC & brand-owner subsidiary blacklist (#63)
  for (const mnc of [
    "PIGEON SINGAPORE PTE LTD",
    "ALLIANCE COSMETICS PTE. LTD.",
    "MANDOM (SINGAPORE) PTE LTD",
    "MUJI (SINGAPORE) PTE. LTD.",
    "RYOHIN KEIKAKU CO., LTD.",
    "HALEON SINGAPORE PTE. LTD.",
    "LG H&H SINGAPORE PRIVATE LIMITED",
    "LG HOUSEHOLD & HEALTH CARE",
    "ECOLAB PTE. LTD.",
    "TUPPERWARE SINGAPORE PTE. LTD.",
    "AMOREPACIFIC SINGAPORE PTE LTD",
    "KENVUE SINGAPORE PTE LTD",
    "COLGATE SINGAPORE PTE LTD",
    "GSK CONSUMER HEALTHCARE",
    "GLAXOSMITHKLINE PTE LTD",
    "KAO SINGAPORE PTE LTD",
    "PANPURI SINGAPORE PTE. LTD.",
    "PAÑPURI WELLNESS",
    "SSUP (SINGAPORE) PTE. LTD.",
  ]) {
    assert.equal(isNonTargetMncOrNoise(mnc), true, `Expected MNC/brand-owner rejection: ${mnc}`);
  }

  // Legitimate distributors MUST pass (including Khaokho which must not false-match Kao!)
  assert.equal(isNonTargetMncOrNoise("HARESH ENTERPRISES SDN. BHD."), false);
  assert.equal(isNonTargetMncOrNoise("Vibelle Distribution, Inc."), false);
  assert.equal(isNonTargetMncOrNoise("Fakhruddin General Trading LLC"), false);
  assert.equal(isNonTargetMncOrNoise("Khaokho Talaypu Distributors Sdn Bhd"), false);
  assert.equal(isNonTargetMncOrNoise("LANDOM DISTRIBUTIONS PTE LTD"), false);
  assert.equal(isNonTargetMncOrNoise("DATTA SHREE SDN. BHD."), false);
  assert.equal(isNonTargetMncOrNoise("VENUS BEAUTY PTE. LTD."), false);

  // extraText detects OEM contract factory while NOT rejecting a distributor mentioning MNC brands
  assert.equal(
    isNonTargetMncOrNoise("GlowLab Sdn Bhd", "We are an OEM/ODM factory and contract manufacturer of skincare"),
    true
  );
  assert.equal(
    isNonTargetMncOrNoise(
      "Fakhruddin General Trading LLC",
      "Official B2B distributor of Unilever, Beiersdorf, and Thai cosmetics brands in UAE"
    ),
    false
  );
});

test("entity-normalizer: isPlaceholderContactName rejects synthetic placeholders and accepts real humans", () => {
  for (const fake of [
    "Executive Contact",
    "Decision Maker",
    "N/A",
    "na",
    "Admin",
    "Administrator",
    "Unknown",
    "Purchasing Manager",
    "Info",
    "John Doe",
    "---",
    "",
    null,
    "sales@example.com",
  ]) {
    assert.equal(isPlaceholderContactName(fake), true, `Expected placeholder rejection for: ${String(fake)}`);
  }

  for (const real of [
    "Juan Dela Cruz",
    "Mohammed Fakhruddin",
    "Khuong Huynh",
    "Nguyễn Thị Lan",
    "สมชาย ใจดี",
    "田中 太郎",
  ]) {
    assert.equal(isPlaceholderContactName(real), false, `Expected valid human name: ${real}`);
  }
});

test("entity-normalizer: classifyConsigneeRole detects BANK_LC, FORWARDER_BROKER, CONSOLIDATOR, MASKED, IMPORTER", () => {
  // BANK_LC
  assert.equal(classifyConsigneeRole("TO THE ORDER OF BDO UNIBANK"), "BANK_LC");
  assert.equal(classifyConsigneeRole("TO ORDER"), "BANK_LC");
  assert.equal(classifyConsigneeRole("TO ORDER OF VIETCOMBANK HO CHI MINH"), "BANK_LC");
  assert.equal(classifyConsigneeRole("MAYBANK TRADE FINANCE BERHAD"), "BANK_LC");

  // FORWARDER_BROKER
  assert.equal(classifyConsigneeRole("DHL GLOBAL FORWARDING (PH) INC"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("KUEHNE+NAGEL PTE LTD"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("DB SCHENKER VIETNAM CO LTD"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("ROYAL CARGO INC."), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("GEMADEPT CORPORATION"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("EXPEDITORS PHILIPPINES INC"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("NIPPON EXPRESS (SINGAPORE) PTE LTD"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("YUSEN LOGISTICS (MALAYSIA) SDN BHD"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("MANILA CUSTOMS BROKERAGE CORP"), "FORWARDER_BROKER");
  assert.equal(classifyConsigneeRole("PACIFIC OCEAN FREIGHT & CARGO SERVICES"), "FORWARDER_BROKER");

  // CONSOLIDATOR
  assert.equal(classifyConsigneeRole("ECU WORLDWIDE NVOCC CONSOLIDATORS"), "CONSOLIDATOR");
  assert.equal(classifyConsigneeRole("SHIPCO TRANSPORT GROUPAGE PTE LTD"), "CONSOLIDATOR");

  // MASKED
  assert.equal(classifyConsigneeRole("CONFIDENTIAL"), "MASKED");
  assert.equal(classifyConsigneeRole("NOT DISCLOSED"), "MASKED");
  assert.equal(classifyConsigneeRole("***"), "MASKED");
  assert.equal(classifyConsigneeRole(""), "MASKED");

  // IMPORTER
  assert.equal(classifyConsigneeRole("VIBELLE DISTRIBUTION, INC."), "IMPORTER");
  assert.equal(classifyConsigneeRole("HARESH ENTERPRISES SDN. BHD."), "IMPORTER");
  assert.equal(classifyConsigneeRole("BEAUTY HUB PHILIPPINES INC."), "IMPORTER");
});

test("entity-normalizer: isLocationStrictlyInCountry blocks +66 / Thailand domestic leakage & cross-border mismatches", () => {
  // Reject +66 / Thailand domestic addresses when targeting foreign countries
  assert.equal(
    isLocationStrictlyInCountry("PH", {
      address: "123 Sukhumvit Rd, Bangkok 10110, Thailand",
      phone: "+66 2 555 1234",
      website: "https://sbinterlab.co.th",
    }),
    false
  );
  assert.equal(
    isLocationStrictlyInCountry("VN", {
      address: "99 Moo 4 Pathum Thani, Thailand",
    }),
    false
  );
  assert.equal(
    isLocationStrictlyInCountry("MY", {
      address: "Kuala Lumpur, Malaysia",
      phone: "+66 81 234 5678",
    }),
    false
  );
  assert.equal(
    isLocationStrictlyInCountry("SG", {
      address: "10 Orchard Rd, Singapore",
      website: "https://exporter.co.th",
    }),
    false
  );

  // Reject UAE leaking into SA
  assert.equal(
    isLocationStrictlyInCountry("SA", {
      address: "Sharjah - Al Majaz 2 - United Arab Emirates",
      phone: "+971 6 550 8890",
      website: "https://ae.awarid.com/",
    }),
    false
  );

  // Valid target-country entities pass
  assert.equal(
    isLocationStrictlyInCountry("SA", {
      address: "King Abdulaziz Rd, Al Mursilat, Riyadh 12463, Saudi Arabia",
      phone: "+966 11 269 6001",
      website: "https://unipharma.sa/",
    }),
    true
  );
  assert.equal(
    isLocationStrictlyInCountry("PH", {
      address: "Ayala Ave, Makati City, Metro Manila, Philippines",
      phone: "+63 2 8888 1234",
      website: "https://vibelle.com.ph",
    }),
    true
  );
  assert.equal(
    isLocationStrictlyInCountry("VN", {
      address: "71 Hoàng Hoa Thám, Quận Tân Bình, TP. Hồ Chí Minh, Việt Nam",
      phone: "+84 28 3811 2233",
      website: "https://hasaki.vn",
    }),
    true
  );
  // Phone-only confirmation when address omitted
  assert.equal(isLocationStrictlyInCountry("MY", { phone: "+60 3 7781 2233" }), true);
  assert.equal(isLocationStrictlyInCountry("MY", { phone: "+66 2 555 1234" }), false);

  // E.164 normalization & mobile-only whatsappDigits via libphonenumber-js/max (#63)
  const myLandline = normalizePhoneE164("+60 3-7781 2233", "MY");
  assert.equal(myLandline?.e164, "+60377812233");
  assert.equal(myLandline?.whatsappDigits, null, "Fixed landline MUST NOT populate whatsappDigits");
  assert.equal(myLandline?.phoneType, "FIXED_LINE");
  assert.equal(normalizePhoneE164("+66 2 555 1234", "MY"), null);

  const myMobile = normalizePhoneE164("+60 11-1327 5153", "MY");
  assert.equal(myMobile?.e164, "+601113275153");
  assert.equal(myMobile?.whatsappDigits, "601113275153");
  assert.equal(myMobile?.phoneType, "MOBILE");

  assert.equal(extractMobileWhatsappDigits("+65 6541 1700", "SG"), null);
  assert.equal(extractMobileWhatsappDigits("+65 6278 9873", "SG"), null);
  assert.equal(extractMobileWhatsappDigits("+65 8686 3080", "SG"), "6586863080");
  assert.equal(extractMobileWhatsappDigits("+971 4 239 4666", "AE"), null);
  assert.equal(extractMobileWhatsappDigits("+971 55 869 5210", "AE"), "971558695210");
  assert.equal(extractMobileWhatsappDigits("+63 2 8888 1234", "PH"), null);
  assert.equal(extractMobileWhatsappDigits("+63 917 700 1739", "PH"), "639177001739");
  // FIXED_LINE_OR_MOBILE (e.g. US +1) only allowed when explicitlyLabeledWhatsapp=true
  assert.equal(extractMobileWhatsappDigits("+1 415 555 0199", "US", false), null);
  assert.equal(extractMobileWhatsappDigits("+1 415 555 0199", "US", true), "14155550199");

  // Address Precision Guard & B2C Support contact detector + ACRA query helpers (#63)
  assert.equal(hasStreetOrUnitNumber("118 Pioneer Road, Singapore 639598"), true);
  assert.equal(hasStreetOrUnitNumber("PIONEER ROAD, Singapore 639598"), false);
  assert.equal(
    shouldPreserveExistingAddressOverCoarser(
      "118 Pioneer Road, Singapore 639598",
      "PIONEER ROAD, Singapore 639598"
    ),
    true
  );
  assert.equal(
    shouldPreserveExistingAddressOverCoarser(
      "2 Jurong East Street 21 #04-31, Singapore 609601",
      "JURONG EAST STREET 21, Singapore 609601"
    ),
    true
  );
  assert.equal(
    shouldPreserveExistingAddressOverCoarser(
      "10 Ubi Crescent, Singapore 408564",
      "10 Ubi Crescent #05-12 Ubi Techpark, Singapore 408564"
    ),
    false
  );
  assert.equal(
    isB2cSupportContact({ jobTitle: "Customer Care Hotline", email: null }),
    true
  );
  assert.equal(
    isB2cSupportContact({ jobTitle: "Parent Care WhatsApp", email: null }),
    true
  );
  assert.equal(
    isB2cSupportContact({ jobTitle: "Import Manager", email: "purchasing@dist.com" }),
    false
  );
  assert.ok(
    buildAcraExactQueryVariants("PAN PACIFIC RETAIL MANAGEMENT (SINGAPORE) PTE.LTD.").includes(
      "PAN PACIFIC RETAIL MANAGEMENT (SINGAPORE) PTE. LTD."
    )
  );
  assert.ok(
    buildAcraExactQueryVariants("FMCG INTERNATIONAL PTE LTD").includes(
      "FMCG INTERNATIONAL PTE. LTD."
    )
  );
  assert.equal(
    buildAcraFallbackSearchQuery("PAN PACIFIC RETAIL MANAGEMENT (SINGAPORE) PTE.LTD.", "pan pacific retail management singapore"),
    "PAN PACIFIC RETAIL MANAGEMENT"
  );
  assert.equal(isAcraDeregisteredStatus("Deregistered"), true);
  assert.equal(isAcraDeregisteredStatus("Struck Off"), true);
  assert.equal(isAcraDeregisteredStatus("Registered"), false);
});

// ============================================================================
// 2. DOMAIN EXTRACTOR & SSRF DEFENSE TESTS
// ============================================================================

test("domain-extractor: extracts multi-level ccTLDs and strips www / subdomains", () => {
  const cases: Array<[string, string]> = [
    ["https://www.cosderm.com.my/brands/thai", "cosderm.com.my"],
    ["https://shop.haresh.com.sg/contact", "haresh.com.sg"],
    ["https://www.ptbeauty.co.id/id/", "ptbeauty.co.id"],
    ["https://sub.glow.my.id", "glow.my.id"],
    ["https://www.cosme-dist.co.jp/about", "cosme-dist.co.jp"],
    ["https://assoc.or.jp", "assoc.or.jp"],
    ["https://www.vibelle.com.ph/products", "vibelle.com.ph"],
    ["https://b2b.nanabeauty.com.vn", "nanabeauty.com.vn"],
    ["https://www.ausbeauty.com.au", "ausbeauty.com.au"],
    ["https://www.ukcosmetics.co.uk", "ukcosmetics.co.uk"],
    ["https://www.taipeibeauty.com.tw", "taipeibeauty.com.tw"],
    ["https://www.alnahdi.com.sa", "alnahdi.com.sa"],
    ["https://www.sbinterlab.co.th", "sbinterlab.co.th"],
    ["ae.awarid.com", "awarid.com"],
    ["WWW.NAZIH.COM/riyadh", "nazih.com"],
  ];

  for (const [input, expected] of cases) {
    const res = extractRegistrableDomain(input);
    assert.equal(res.domain, expected, `Input ${input} -> expected ${expected}, got ${res.domain} (${res.reason})`);
    assert.equal(res.reason, null);
  }

  // Bare public suffix must be rejected
  assert.equal(extractRegistrableDomain("https://com.my").domain, null);
  assert.equal(extractRegistrableDomain("co.uk").domain, null);
});

test("domain-extractor: rejects all marketplace, social, chat, link-in-bio, and free email SKIP_DOMAINS", () => {
  assert.ok(SKIP_DOMAINS.includes("shopee.*"));
  assert.ok(SKIP_DOMAINS.includes("salla.sa"));
  assert.ok(SKIP_DOMAINS.includes("zalo.me"));

  const blockedCases: Array<[string, string]> = [
    ["https://shopee.ph/yoko-official-store", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://shopee.com.my/product/123", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://shope.ee/abc123", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.lazada.com.ph/shop/abc", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.tokopedia.com/beautyshop", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.blibli.com/merchant/abc", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://salla.sa/mybeauty", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://mystore.zid.store", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.amazon.ae/dp/B001", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.noon.com/uae-en/", "SKIP_DOMAIN_MARKETPLACE"],
    ["https://www.tiktok.com/@yokoph", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://m.facebook.com/beautyhubph", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://www.instagram.com/beautyhub_ph/", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://www.youtube.com/@channel", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://wa.me/60123456789", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://zalo.me/0901234567", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://www.linkedin.com/in/buyer", "SKIP_DOMAIN_SOCIAL_CHAT"],
    ["https://linktr.ee/beautyhub", "SKIP_DOMAIN_LINK_SHORTENER"],
    ["https://shop.shoplineapp.com", "SKIP_DOMAIN_HOSTING_BUILDER"],
    ["https://mystore.easystore.co", "SKIP_DOMAIN_HOSTING_BUILDER"],
    ["https://myshop.haravan.com", "SKIP_DOMAIN_HOSTING_BUILDER"],
    ["https://myshop.sapo.vn", "SKIP_DOMAIN_HOSTING_BUILDER"],
    ["https://brand.canva.site", "SKIP_DOMAIN_HOSTING_BUILDER"],
    ["https://gmail.com", "SKIP_DOMAIN_FREE_EMAIL"],
    ["https://yahoo.co.jp", "SKIP_DOMAIN_FREE_EMAIL"],
    ["https://hotmail.com", "SKIP_DOMAIN_FREE_EMAIL"],
    ["https://outlook.com", "SKIP_DOMAIN_FREE_EMAIL"],
  ];

  for (const [url, expectedReason] of blockedCases) {
    const res = extractRegistrableDomain(url);
    assert.equal(res.domain, null, `Expected ${url} to be rejected`);
    assert.equal(res.reason, expectedReason, `Input ${url} expected ${expectedReason}, got ${res.reason}`);
  }
});

test("domain-extractor: isPrivateOrLoopbackHost blocks SSRF IPv4, IPv6, mapped IPv6, metadata, and internal hosts", () => {
  const unsafeHosts = [
    "localhost",
    "sub.localhost",
    "127.0.0.1",
    "127.1",
    "0177.0.0.1",
    "0x7f000001",
    "2130706433",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254", // AWS/GCP/Azure metadata
    "100.64.0.1", // CGNAT
    "::1",
    "[::1]",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe80::1%eth0",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "metadata.google.internal",
    "service.local",
    "postgres",
  ];

  for (const h of unsafeHosts) {
    assert.equal(isPrivateOrLoopbackHost(h), true, `Expected SSRF block for host: ${h}`);
  }

  // extractRegistrableDomain must also reject SSRF URLs and non-http protocols
  assert.equal(extractRegistrableDomain("http://127.0.0.1:3000/api").reason, "PRIVATE_OR_LOOPBACK");
  assert.equal(extractRegistrableDomain("http://169.254.169.254/latest/meta-data/").reason, "PRIVATE_OR_LOOPBACK");
  assert.equal(extractRegistrableDomain("http://[::ffff:127.0.0.1]/").reason, "PRIVATE_OR_LOOPBACK");
  assert.equal(extractRegistrableDomain("file:///etc/passwd").reason, "DISALLOWED_PROTOCOL");
  assert.equal(extractRegistrableDomain("javascript:alert(1)").reason, "DISALLOWED_PROTOCOL");
  assert.equal(extractRegistrableDomain("http://8.8.8.8").reason, "IP_ADDRESS");

  // Public hosts are safe
  assert.equal(isPrivateOrLoopbackHost("cosderm.com.my"), false);
  assert.equal(isPrivateOrLoopbackHost("172.32.0.1"), false);
  assert.equal(isPrivateOrLoopbackHost("8.8.8.8"), false);
});

test("domain-extractor: email normalization, free-email detection, domain match, and LinkedIn slug", () => {
  assert.equal(normalizeEmail("  mailto:Purchasing@CosDerm.COM.MY?subject=Hi "), "purchasing@cosderm.com.my");
  assert.equal(normalizeEmail("noreply@cosderm.com.my"), null);
  assert.equal(normalizeEmail("invalid-email"), null);
  assert.equal(normalizeEmail(""), null);

  assert.equal(isFreeEmailDomain("buyer@gmail.com"), true);
  assert.equal(isFreeEmailDomain("buyer@yahoo.co.id"), true);
  assert.equal(isFreeEmailDomain("buyer@outlook.com"), true);
  assert.equal(isFreeEmailDomain("purchasing@cosderm.com.my"), false);

  assert.equal(doesEmailMatchRootDomain("purchasing@cosderm.com.my", "https://www.cosderm.com.my/about"), true);
  assert.equal(doesEmailMatchRootDomain("sales@my.cosderm.com.my", "cosderm.com.my"), true);
  // Corporate sibling domains with identical second-level stem >= 4 chars (#63)
  assert.equal(doesEmailMatchRootDomain("mgmt@dattashree.com", "dattashree.com.my"), true);
  assert.equal(doesEmailMatchRootDomain("ps.info@sg.pigeon.com", "pigeon.com.sg"), true);
  assert.equal(doesEmailMatchRootDomain("info@haresh.com.sg", "haresh.com.my"), true);
  assert.equal(doesEmailMatchRootDomain("sales@ab.com", "ab.com.my"), false); // stem < 4 chars blocked
  assert.equal(doesEmailMatchRootDomain("sales@evilcosderm.com.my", "cosderm.com.my"), false);
  assert.equal(doesEmailMatchRootDomain("sales@gmail.com", "cosderm.com.my"), false);
  assert.equal(doesEmailMatchRootDomain("sales@shopee.com.my", "shopee.sg"), false);

  assert.equal(isRoleInboxEmail("purchasing@cosderm.com.my"), true);
  assert.equal(isRoleInboxEmail("juan.delacruz@vibelle.com.ph"), false);

  assert.equal(
    normalizeLinkedinSlug("https://ph.linkedin.com/in/Juan-Dela-Cruz-12345/?trk=public"),
    "juan-dela-cruz-12345"
  );
  assert.equal(normalizeLinkedinSlug("linkedin.com/in/mohdibhai/"), "mohdibhai");
  assert.equal(normalizeLinkedinSlug("https://www.linkedin.com/company/vibelle/"), null);
  assert.equal(normalizeLinkedinSlug("https://example.com/in/someone"), null);
  assert.equal(extractRegistrableDomainString("https://www.hasaki.vn/brands"), "hasaki.vn");
});

// ============================================================================
// 3. BRAND NORMALIZER & HS6 CLASSIFIER TESTS
// ============================================================================

test("brand-normalizer: rejects generic stopwords & <3 char tokens while honoring alias map", () => {
  assert.ok(GENERIC_BRAND_STOPWORDS.has("spa"));
  assert.ok(GENERIC_BRAND_STOPWORDS.has("bio"));
  assert.ok(GENERIC_BRAND_STOPWORDS.has("milk"));
  assert.ok(BRAND_ALIAS_MAP["abonne"] === "a bonne");

  // Generic stopwords MUST return null
  for (const stop of [
    "spa",
    "Bio",
    "Natural",
    "Milk",
    "Gold",
    "Care",
    "Skin",
    "Hair",
    "Body",
    "Beauty",
    "Cream",
    "Pure",
    "White",
    "Thai",
    "Thailand",
    "Herbal",
    "Organic",
    "Salon",
    "Pro",
    "Plus",
    "Official",
    "Store",
    "Shop",
    "Natural Spa Milk",
    "Thai Herbal Beauty Official Store",
  ]) {
    assert.equal(normalizeBrandKey(stop), null, `Stopword must normalize to null: "${stop}"`);
  }

  // < 3 chars not in alias map -> null; explicitly aliased -> canonical key
  assert.equal(normalizeBrandKey("AB"), null);
  assert.equal(normalizeBrandKey("X"), null);
  assert.equal(normalizeBrandKey("SB"), "sb interlab");
  assert.equal(normalizeBrandKey("4U2"), "4u2");
  assert.equal(normalizeBrandKey("JAM"), "jam");

  // Alias canonicalization & retail suffix stripping
  assert.equal(normalizeBrandKey("A Bonne'"), "a bonne");
  assert.equal(normalizeBrandKey("Abonne Spa"), "a bonne");
  assert.equal(normalizeBrandKey("SnailWhite®"), "snail white");
  assert.equal(normalizeBrandKey("Jula's Herb"), "julas herb");
  assert.equal(normalizeBrandKey("Khaokho"), "khaokho talaypu");
  assert.equal(normalizeBrandKey("Carebeau Official Store"), "carebeau");
  assert.equal(normalizeBrandKey("K.Brothers"), "k brothers");
});

test("brand-normalizer: extractThaiBrandsFromText uses strict word-boundary matching (zero substring leaks)", () => {
  // True positives
  assert.deepEqual(
    extractThaiBrandsFromText("A Bonné Spa Milk Salt 350g & YOKO Tamarind Scrub by Carebeau"),
    ["a bonne", "yoko", "carebeau"]
  );
  assert.deepEqual(
    extractThaiBrandsFromText("Lolane Keratin Hair Mask + Jula's Herb Marigold Gel + K.Brothers Rice Milk Soap"),
    ["lolane", "julas herb", "k brothers"]
  );
  assert.deepEqual(
    extractThaiBrandsFromText("JAM Rice Milk Soap 65g + Dentiste Plus White + 4U2 + Dok Bua Ku"),
    ["4u2", "dentiste", "dok bua ku", "jam"]
  );
  assert.deepEqual(
    extractThaiBrandsFromText("Grace Deodorant Crystal Stick + Bio Woman + Gluta Wink"),
    ["bio woman", "grace deodorant", "gluta wink"]
  );
  assert.deepEqual(extractThaiBrandsFromText("BERGAMOT EXTRA DELICATE SHAMPOO 310ML"), ["bergamot"]);
  assert.deepEqual(extractThaiBrandsFromText("JAM RICE MILK SOAP 65G"), ["jam"]);
  assert.deepEqual(extractThaiBrandsFromText("JAM TURMERIC GLUTA COLLAGEN SOAP"), ["jam"]);

  // False-positive substring & MY_NPRA live-data traps MUST NOT match!
  assert.deepEqual(extractThaiBrandsFromText("Yokohama Cosmetics Trading Co Ltd"), []);
  assert.deepEqual(extractThaiBrandsFromText("Tsunami Dynamic Moisturizing Cream"), []);
  assert.deepEqual(extractThaiBrandsFromText("Pajamas and Jamaica Strawberry Jam Body Lotion"), []);
  assert.deepEqual(extractThaiBrandsFromText("Charisme Prism Citrate Formula"), []);
  assert.deepEqual(extractThaiBrandsFromText("Grace Beauty Trading LLC"), []);
  assert.deepEqual(extractThaiBrandsFromText("Citrus Bergamot Essential Oil Diffuser"), []);
  assert.deepEqual(extractThaiBrandsFromText("GUERLAIN AQUA ALLEGORIA BERGAMOT BODY LOTION"), []);
  assert.deepEqual(extractThaiBrandsFromText("M&S FRAGRANCE SOCIETY BERGAMOT & CEDARWOOD HAND WASH"), []);
  assert.deepEqual(extractThaiBrandsFromText("SEPHORA BERGAMOT & HINOKI BODY MIST"), []);
  assert.deepEqual(extractThaiBrandsFromText("Bergamot Antibacterial Wet Wipes"), []);
  assert.deepEqual(extractThaiBrandsFromText("LANCOME 48 JAM IT! FOUNDATION"), []);
  assert.deepEqual(extractThaiBrandsFromText("PERIPERA HEART JAM GLOW LIP"), []);
  assert.deepEqual(extractThaiBrandsFromText("rom&nd PAPAYA JAM JUICY LASTING TINT"), []);
  assert.deepEqual(extractThaiBrandsFromText("Dasique Fruity Lip Jam"), []);
});

test("brand-normalizer: classifyCosmeticHs6 fixes precedence bugs while preserving Facial Foam -> 340111", () => {
  // Blueprint critical precedence fixes
  assert.equal(classifyCosmeticHs6("Whitening Body Treatment"), "330499");
  assert.equal(classifyCosmeticHs6("Anti-Aging Facial Treatment Essence"), "330499");
  assert.equal(classifyCosmeticHs6("Hair Removal Cream 100g"), "330790");
  assert.equal(classifyCosmeticHs6("Depilatory Wax Strips"), "330790");
  assert.equal(classifyCosmeticHs6("A Bonne Shower Cream Scrub 350g"), "330730");
  assert.equal(classifyCosmeticHs6("Yoko Spa Milk Salt Body Scrub"), "330730");
  assert.equal(classifyCosmeticHs6("Body Scrub Tamarind 500g"), "330730");

  // Keep Facial Foam -> 340111 per constants.ts:62
  assert.equal(classifyCosmeticHs6("Scentio Milk Plus Facial Foam 100ml"), "340111");
  assert.equal(classifyCosmeticHs6("Facial Foam"), "340111");
  assert.equal(classifyCosmeticHs6("Facial Scrub Whitening 100g"), "340111");
  assert.equal(classifyCosmeticHs6("Bennett Vitamin C Whitening Soap"), "340111");

  // Standard categories preserved
  assert.equal(classifyCosmeticHs6("Carebeau Goat Milk Shower Cream 500ml"), "340130");
  assert.equal(classifyCosmeticHs6("Goat Milk Body Shampoo 1000ml"), "340130");
  assert.equal(classifyCosmeticHs6("Khaokho Herbal Hair Shampoo"), "330510");
  assert.equal(classifyCosmeticHs6("Lolane Keratin Hair Treatment Mask"), "330590");
  assert.equal(classifyCosmeticHs6("Berina Hair Color Cream"), "330590");
  assert.equal(classifyCosmeticHs6("Twin Lotus Herbal Toothpaste"), "330610");
  assert.equal(classifyCosmeticHs6("Taoyeablok Deodorant Powder"), "330720");
  assert.equal(classifyCosmeticHs6("Mistine Perfume Body Mist"), "330300");
  assert.equal(classifyCosmeticHs6("Perfume Whitening Body Lotion"), "330499");
});

// ============================================================================
// 4. STRICT DATE PARSER & STALENESS TESTS
// ============================================================================

test("date-parser: parses multi-provider formats to UTC midnight and compares chronologically", () => {
  const fixedNow = new Date("2026-12-07T12:00:00Z");

  // Chronological comparison bug fix: "29-01-2021" vs "05-12-2025" (string sort fails because '2' > '0')
  const d2021 = parseIsoDateStrict("29-01-2021", { now: fixedNow });
  const d2025 = parseIsoDateStrict("05-12-2025", { now: fixedNow });
  assert.ok(d2021 && d2025);
  assert.equal(formatIsoDateUtc(d2021), "2021-01-29");
  assert.equal(formatIsoDateUtc(d2025), "2025-12-05");
  assert.ok(d2025.getTime() > d2021.getTime(), "2025-12-05 must be chronologically after 2021-01-29");

  // YYYY-MM-DD & YYYY/MM/DD & ISO timestamps
  assert.equal(formatIsoDateUtc(parseIsoDateStrict("2026-08-12", { now: fixedNow })!), "2026-08-12");
  assert.equal(formatIsoDateUtc(parseIsoDateStrict("2026/08/12", { now: fixedNow })!), "2026-08-12");
  const isoTs = parseIsoDateStrict("2026-08-12T14:30:00Z", { now: fixedNow })!;
  assert.equal(isoTs.toISOString(), "2026-08-12T00:00:00.000Z");

  // Volza DD-MMM-YYYY
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("05-Dec-2025", { hint: "VOLZA", now: fixedNow })!),
    "2025-12-05"
  );
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("29-Jan-2021", { hint: "VOLZA", now: fixedNow })!),
    "2021-01-29"
  );

  // Seair MM/DD/YYYY vs EximNext/NPRA/BPOM DD/MM/YYYY disambiguation
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("05/12/2025", { hint: "SEAIR", now: fixedNow })!),
    "2025-05-12"
  );
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("05/12/2025", { hint: "EXIMNEXT", now: fixedNow })!),
    "2025-12-05"
  );
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("05/12/2025", { provider: "MY_NPRA", now: fixedNow })!),
    "2025-12-05"
  );
  assert.equal(
    formatIsoDateUtc(parseIsoDateStrict("05/12/2025", { provider: "SEAIR_CSV", now: fixedNow })!),
    "2025-05-12"
  );

  // Reject impossible calendar dates & out-of-range dates
  assert.equal(parseIsoDateStrict("2025-02-29", { now: fixedNow }), null); // non-leap year
  assert.equal(formatIsoDateUtc(parseIsoDateStrict("2024-02-29", { now: fixedNow })!), "2024-02-29"); // leap year
  assert.equal(parseIsoDateStrict("2025-04-31", { now: fixedNow }), null);
  assert.equal(parseIsoDateStrict("13/05/2025", { hint: "SEAIR", now: fixedNow }), null);
  assert.equal(parseIsoDateStrict("1989-12-31", { now: fixedNow }), null); // < 1990-01-01
  assert.equal(parseIsoDateStrict("2099-01-01", { now: fixedNow }), null); // > maxFutureDays
  assert.equal(parseIsoDateStrict("2027-06-01", { now: fixedNow, maxFutureDays: 7 }), null);
  assert.ok(parseIsoDateStrict("2028-06-01", { now: fixedNow, maxFutureDays: 3650 })); // FDA expiry override
  assert.equal(parseIsoDateStrict("not-a-date", { now: fixedNow }), null);
});

test("date-parser: isEvidenceStale enforces 24-month cutoff accurately", () => {
  const now = new Date("2026-12-07T00:00:00Z");
  assert.equal(isEvidenceStale("2021-01-29", now), true);
  assert.equal(isEvidenceStale("2024-12-06", now), true);
  assert.equal(isEvidenceStale("2024-12-07", now), false);
  assert.equal(isEvidenceStale("2025-12-05", now), false);
  assert.equal(isEvidenceStale(null, now), false);
  assert.equal(isEvidenceStale("2025-06-01", now, 12), true);
});

// ============================================================================
// 5. SURVIVORSHIP MERGER TESTS (ALL 4 LAWS + 8 TIERS + CONTACTS)
// ============================================================================

test("survivorship-merger: 8-tier trust ranking & per-field precedence matrix", () => {
  assert.equal(SOURCE_TRUST_RANK.T1_HUMAN_LOCKED, 100);
  assert.equal(SOURCE_TRUST_RANK.T2_GOV_FDA, 90);
  assert.equal(SOURCE_TRUST_RANK.T3_CUSTOMS_BL, 85);
  assert.equal(SOURCE_TRUST_RANK.T4_CORP_REGISTRY, 80);
  assert.equal(SOURCE_TRUST_RANK.T5_VERIFIED_CONTACT_API, 70);
  assert.equal(SOURCE_TRUST_RANK.T6_GOOGLE_PLACES, 60);
  assert.equal(SOURCE_TRUST_RANK.T7_AI_AGENT, 40);
  assert.equal(SOURCE_TRUST_RANK.T8_HEURISTIC, 20);

  // Per-field precedence checks from Part 3 Section 3.1
  assert.ok(
    getFieldPrecedenceRank("canonicalName", "T4_CORP_REGISTRY") >
      getFieldPrecedenceRank("canonicalName", "T2_GOV_FDA")
  );
  assert.ok(
    getFieldPrecedenceRank("address", "T4_CORP_REGISTRY") >
      getFieldPrecedenceRank("address", "T6_GOOGLE_PLACES") &&
      getFieldPrecedenceRank("address", "T6_GOOGLE_PLACES") >
        getFieldPrecedenceRank("address", "T3_CUSTOMS_BL")
  );
  assert.ok(
    getFieldPrecedenceRank("phone", "T5_VERIFIED_CONTACT_API") >
      getFieldPrecedenceRank("phone", "T6_GOOGLE_PLACES") &&
      getFieldPrecedenceRank("phone", "T6_GOOGLE_PLACES") >
        getFieldPrecedenceRank("phone", "T2_GOV_FDA")
  );

  assert.equal(getSourceTrustTierForProvider("MY_NPRA"), "T2_GOV_FDA");
  assert.equal(getSourceTrustTierForProvider("SEAIR_CSV"), "T3_CUSTOMS_BL");
  assert.equal(getSourceTrustTierForProvider("SG_ACRA"), "T4_CORP_REGISTRY");
  assert.equal(getSourceTrustTierForProvider("APOLLO"), "T5_VERIFIED_CONTACT_API");
  assert.equal(getSourceTrustTierForProvider("ANTIGRAVITY_LOCAL_AGENT"), "T7_AI_AGENT");
  assert.ok(SYSTEM_COMPUTED_ENTITY_FIELDS.has("provenOriginsJson"));
  assert.ok(IMPORT_EXPERIENCE_RANK.PROVEN_FDA > IMPORT_EXPERIENCE_RANK.PROVEN_BL);
  assert.ok(VERIFICATION_STATUS_RANK.HUMAN_VERIFIED > VERIFICATION_STATUS_RANK.VERIFIED_GOV);
});

test("survivorship-merger: Law 1 (Lock Law) & Law 2 (No Null-Clobber) protect human & existing fields", () => {
  const base: ExportEntityMutableState = {
    countryCode: "MY",
    canonicalName: "DATTASHREE SDN. BHD.",
    normalizedName: "dattashree",
    rootDomain: "dattashree.com.my",
    verificationStatus: "VERIFIED_GOV",
    importExperience: "PROVEN_FDA",
    entityRole: "IMPORTER_DISTRIBUTOR",
    factoryFit: "HIGH",
    obmFit: true,
    oemFit: false,
    website: "https://dattashree.com.my",
    phone: "+60377812233",
    whatsappDigits: "60377812233",
    address: "Petaling Jaya, Selangor, Malaysia",
    lockedFields: ["phone", "entityRole"],
    fieldProvenanceJson: {
      phone: { tier: "T1_HUMAN_LOCKED", rank: 100, updatedAt: "2026-11-01T00:00:00.000Z" },
      entityRole: { tier: "T1_HUMAN_LOCKED", rank: 100, updatedAt: "2026-11-01T00:00:00.000Z" },
      website: { tier: "T7_AI_AGENT", rank: 40, updatedAt: "2026-11-01T00:00:00.000Z" },
    },
  };

  // T6 Google Places tries to overwrite locked phone and null-clobber website
  const res = mergeEntityFields(
    base,
    {
      phone: "+60399998888",
      entityRole: "WHOLESALER",
      website: null,
      address: "",
    },
    "T6_GOOGLE_PLACES",
    new Date("2026-12-07T00:00:00Z")
  );

  assert.equal(res.merged.phone, "+60377812233");
  assert.equal(res.merged.entityRole, "IMPORTER_DISTRIBUTOR");
  assert.equal(res.merged.website, "https://dattashree.com.my");
  assert.equal(res.merged.address, "Petaling Jaya, Selangor, Malaysia");
  assert.ok(res.skippedFields.some((s) => s.field === "phone" && s.reason === "LOCKED_FIELD"));
  assert.ok(res.skippedFields.some((s) => s.field === "entityRole" && s.reason === "LOCKED_FIELD"));
  assert.ok(res.skippedFields.some((s) => s.field === "website" && s.reason === "NO_NULL_CLOBBER"));
  assert.ok(res.skippedFields.some((s) => s.field === "address" && s.reason === "NO_NULL_CLOBBER"));
  assert.ok(res.conflicts.some((c) => c.field === "phone" && c.reason === "LOCKED_FIELD"));
});

test("survivorship-merger: Law 3 (Higher-Wins / Fill-If-Null) & Law 4 (System-of-Record Isolation)", () => {
  // Scenario A: Gov FDA entity (T2) -> AI Cron (T7) fills null website + aiOriginsJson + corporate role email,
  // but CANNOT overwrite gov fields, CANNOT write provenOriginsJson, CANNOT downgrade VERIFIED_GOV/PROVEN_FDA!
  const govEntity: ExportEntityMutableState = {
    countryCode: "MY",
    canonicalName: "DATTASHREE SDN. BHD.",
    normalizedName: "dattashree",
    rootDomain: null,
    verificationStatus: "VERIFIED_GOV",
    importExperience: "PROVEN_FDA",
    entityRole: "IMPORTER_DISTRIBUTOR",
    factoryFit: "HIGH",
    obmFit: true,
    oemFit: false,
    website: null,
    generalEmail: null,
    provenOriginsJson: ["TH"],
    lockedFields: [],
    fieldProvenanceJson: {
      canonicalName: { tier: "T2_GOV_FDA", rank: 90, updatedAt: "2026-11-01T00:00:00.000Z" },
      entityRole: { tier: "T2_GOV_FDA", rank: 90, updatedAt: "2026-11-01T00:00:00.000Z" },
    },
  };

  const aiMerge = mergeEntityFields(
    govEntity,
    {
      canonicalName: "Dattashree Beauty Shop", // lower rank -> blocked
      verificationStatus: "UNVERIFIED_AI", // downgrade -> blocked
      importExperience: "LIKELY", // downgrade -> blocked
      entityRole: "RETAIL_CHAIN", // T7 (60) > T2 default (30) -> ALLOWED to refine commercial role (#63)!
      factoryFit: "MEDIUM", // T7 (60) > T2 default (30) -> ALLOWED to refine commercial fit!
      oemFit: true, // T7 (60) > T2 default (30) -> ALLOWED!
      website: "https://dattashree.com.my", // null fill -> ALLOWED!
      generalEmail: "mgmt@dattashree.com", // sibling stem corporate domain -> ALLOWED (#63)!
      aiOriginsJson: ["TH", "KR", "JP"], // AI field -> ALLOWED!
      qualificationSummaryTh: "ผู้นำเข้าแบรนด์ไทยและเกาหลีในมาเลเซีย",
      provenOriginsJson: ["KR", "JP"], // system-computed -> BLOCKED!
      totalActiveFdaSkus: 999, // system-computed -> BLOCKED!
    },
    "T7_AI_AGENT",
    new Date("2026-12-07T00:00:00Z"),
    { sourceLabel: "ANTIGRAVITY_LOCAL_AGENT" }
  );

  assert.equal(aiMerge.merged.canonicalName, "DATTASHREE SDN. BHD.");
  assert.equal(aiMerge.merged.verificationStatus, "VERIFIED_GOV");
  assert.equal(aiMerge.merged.importExperience, "PROVEN_FDA");
  assert.equal(aiMerge.merged.entityRole, "RETAIL_CHAIN");
  assert.equal(aiMerge.merged.factoryFit, "MEDIUM");
  assert.equal(aiMerge.merged.oemFit, true);
  assert.equal(aiMerge.merged.website, "https://dattashree.com.my");
  assert.equal(aiMerge.merged.rootDomain, "dattashree.com.my");
  assert.equal(aiMerge.merged.generalEmail, "mgmt@dattashree.com");
  assert.deepEqual(aiMerge.merged.aiOriginsJson, ["TH", "KR", "JP"]);
  assert.deepEqual(aiMerge.merged.provenOriginsJson, ["TH"]);
  assert.equal(aiMerge.fieldProvenanceJson.website?.tier, "T7_AI_AGENT");
  assert.equal(aiMerge.fieldProvenanceJson.website?.rank, 40);
  assert.ok(aiMerge.skippedFields.some((s) => s.field === "provenOriginsJson" && s.reason === "SYSTEM_COMPUTED_ONLY"));

  // Subsequent T2 FDA sync MUST NOT clobber T7's audited entityRole/factoryFit/oemFit back to naive defaults!
  const govResync = mergeEntityFields(
    aiMerge.merged,
    { entityRole: "IMPORTER_DISTRIBUTOR", factoryFit: "HIGH", oemFit: false },
    "T2_GOV_FDA",
    new Date("2026-12-14T00:00:00Z")
  );
  assert.equal(govResync.merged.entityRole, "RETAIL_CHAIN");
  assert.equal(govResync.merged.factoryFit, "MEDIUM");
  assert.equal(govResync.merged.oemFit, true);

  // T7 still CANNOT degrade a known role back to UNCLEAR
  const aiUnclearAttempt = mergeEntityFields(
    aiMerge.merged,
    { entityRole: "UNCLEAR" },
    "T7_AI_AGENT",
    new Date("2026-12-15T00:00:00Z")
  );
  assert.equal(aiUnclearAttempt.merged.entityRole, "RETAIL_CHAIN");
  assert.ok(
    aiUnclearAttempt.skippedFields.some(
      (s) => s.field === "entityRole" && s.reason === "ROLE_FLOOR_PROTECTED"
    )
  );

  // Scenario B: AI (T7) CANNOT self-promote an UNVERIFIED_AI entity to PROVEN_FDA/PROVEN_BL/VERIFIED_GOV,
  // CANNOT set marketplace website or gmail generalEmail, and CANNOT inject Bangkok address on PH entity!
  const aiEntity: ExportEntityMutableState = {
    countryCode: "PH",
    canonicalName: "Beauty Hub PH",
    normalizedName: "beauty hub ph",
    rootDomain: "beautyhub.com.ph",
    verificationStatus: "UNVERIFIED_AI",
    importExperience: "UNKNOWN",
    entityRole: "UNCLEAR",
    factoryFit: "UNKNOWN",
    obmFit: false,
    oemFit: false,
    website: "https://beautyhub.com.ph",
    lockedFields: [],
    fieldProvenanceJson: {
      canonicalName: { tier: "T7_AI_AGENT", rank: 40, updatedAt: "2026-11-01T00:00:00.000Z" },
      website: { tier: "T7_AI_AGENT", rank: 40, updatedAt: "2026-11-01T00:00:00.000Z" },
    },
  };

  const illegalAi = mergeEntityFields(
    aiEntity,
    {
      verificationStatus: "VERIFIED_BL",
      importExperience: "PROVEN_BL",
      generalEmail: "owner@gmail.com",
      address: "123 Sukhumvit Rd, Bangkok, Thailand",
      phone: "+66 2 555 1234",
    },
    "T7_AI_AGENT",
    new Date("2026-12-01T00:00:00Z")
  );
  assert.equal(illegalAi.merged.verificationStatus, "UNVERIFIED_AI");
  assert.equal(illegalAi.merged.importExperience, "UNKNOWN");
  assert.equal(illegalAi.merged.generalEmail, undefined);
  assert.equal(illegalAi.merged.address, undefined);
  assert.equal(illegalAi.merged.phone, undefined);
  assert.ok(illegalAi.skippedFields.some((s) => s.field === "importExperience" && s.reason === "SYSTEM_OF_RECORD_VIOLATION"));
  assert.ok(illegalAi.skippedFields.some((s) => s.field === "generalEmail" && s.reason === "FREE_EMAIL_BLOCKED"));
  assert.ok(illegalAi.skippedFields.some((s) => s.field === "address" && s.reason === "COUNTRY_MISMATCH"));
  assert.ok(illegalAi.skippedFields.some((s) => s.field === "phone" && s.reason === "COUNTRY_MISMATCH"));

  // Scenario C: B/L (T3) arrives on AI entity -> promotes UNVERIFIED_AI -> VERIFIED_BL & UNKNOWN -> PROVEN_BL,
  // updates canonicalName (demoting old name into demotedAliases) while PRESERVING AI website!
  const blUpgrade = mergeEntityFields(
    aiEntity,
    {
      canonicalName: "BEAUTY HUB PHILIPPINES INC.",
      verificationStatus: "VERIFIED_BL",
      importExperience: "PROVEN_BL",
      entityRole: "IMPORTER_DISTRIBUTOR",
      website: null, // B/L lacks website -> must preserve AI website!
    },
    "T3_CUSTOMS_BL",
    new Date("2026-12-07T00:00:00Z"),
    { sourceLabel: "SEAIR_CSV" }
  );
  assert.equal(blUpgrade.merged.canonicalName, "BEAUTY HUB PHILIPPINES INC.");
  assert.equal(blUpgrade.merged.normalizedName, "beauty hub philippines");
  assert.equal(blUpgrade.merged.verificationStatus, "VERIFIED_BL");
  assert.equal(blUpgrade.merged.importExperience, "PROVEN_BL");
  assert.equal(blUpgrade.merged.website, "https://beautyhub.com.ph");
  assert.equal(blUpgrade.demotedAliases.length, 1);
  assert.equal(blUpgrade.demotedAliases[0].rawValue, "Beauty Hub PH");
});

test("survivorship-merger: mergeContactFields enforces lockedFields, VERIFIED protection, T7 isolation & CRM outreach lock", () => {
  const verifiedContact: ExportContactMutableState = {
    contactType: "PERSON",
    fullName: "Juan Dela Cruz",
    normalizedName: "juan dela cruz",
    jobTitle: null,
    email: "juan@vibelle.com.ph",
    emailNormalized: "juan@vibelle.com.ph",
    emailStatus: "VERIFIED",
    verifiedAt: new Date("2026-10-15T00:00:00Z"),
    linkedinUrl: "https://ph.linkedin.com/in/juan-dela-cruz",
    linkedinSlug: "juan-dela-cruz",
    sourceProvider: "APOLLO",
    outreachStatus: "REPLIED",
    crmContactId: "crm_contact_99",
    lockedFields: ["email"],
  };

  // T7 AI tries to overwrite verified email, downgrade emailStatus, reset outreachStatus/crmContactId, and pass placeholder name
  const aiAttempt = mergeContactFields(
    verifiedContact,
    {
      fullName: "Executive Contact",
      email: "info@vibelle.com.ph",
      emailStatus: "UNVERIFIED",
      verifiedAt: null,
      outreachStatus: "NEW",
      crmContactId: null,
      jobTitle: "Import Manager", // null fill -> ALLOWED!
    },
    "T7_AI_AGENT",
    new Date("2026-12-07T00:00:00Z"),
    { entityRootDomain: "vibelle.com.ph" }
  );

  assert.equal(aiAttempt.merged.fullName, "Juan Dela Cruz");
  assert.equal(aiAttempt.merged.email, "juan@vibelle.com.ph");
  assert.equal(aiAttempt.merged.emailStatus, "VERIFIED");
  assert.equal(aiAttempt.merged.verifiedAt?.toISOString(), "2026-10-15T00:00:00.000Z");
  assert.equal(aiAttempt.merged.outreachStatus, "REPLIED");
  assert.equal(aiAttempt.merged.crmContactId, "crm_contact_99");
  assert.equal(aiAttempt.merged.jobTitle, "Import Manager");
  assert.ok(aiAttempt.skippedFields.some((s) => s.field === "fullName" && s.reason === "PLACEHOLDER_NAME_REJECTED"));
  assert.ok(aiAttempt.skippedFields.some((s) => s.field === "email" && s.reason === "LOCKED_FIELD"));
  assert.ok(aiAttempt.skippedFields.some((s) => s.field === "emailStatus" && s.reason === "VERIFIED_EMAIL_PROTECTED"));
  assert.ok(aiAttempt.skippedFields.some((s) => s.field === "outreachStatus" && s.reason === "CRM_OUTREACH_PROTECTED"));
  assert.ok(aiAttempt.skippedFields.some((s) => s.field === "crmContactId" && s.reason === "CRM_OUTREACH_PROTECTED"));

  // Brand-new Role Inbox written by T7: MUST reject VERIFIED claim & verifiedAt, and reject free email
  const blankInbox: ExportContactMutableState = {
    contactType: "ROLE_INBOX",
    fullName: null,
    email: null,
    emailNormalized: null,
    emailStatus: "UNVERIFIED",
    verifiedAt: null,
    outreachStatus: "NEW",
    crmContactId: null,
    lockedFields: [],
  };

  const t7FakeVerify = mergeContactFields(
    blankInbox,
    {
      email: "purchasing@dattashree.com.my",
      emailStatus: "VERIFIED",
      verifiedAt: new Date("2026-12-07T00:00:00Z"),
    },
    "T7_AI_AGENT",
    new Date("2026-12-07T00:00:00Z"),
    { entityRootDomain: "dattashree.com.my" }
  );
  assert.equal(t7FakeVerify.merged.emailNormalized, "purchasing@dattashree.com.my");
  assert.equal(t7FakeVerify.merged.emailStatus, "UNVERIFIED");
  assert.equal(t7FakeVerify.merged.verifiedAt, null);
  assert.ok(t7FakeVerify.skippedFields.some((s) => s.field === "emailStatus" && s.reason === "SYSTEM_OF_RECORD_VIOLATION"));
  assert.ok(t7FakeVerify.skippedFields.some((s) => s.field === "verifiedAt" && s.reason === "SYSTEM_OF_RECORD_VIOLATION"));

  // T5 Apollo CAN promote UNVERIFIED -> VERIFIED and set verifiedAt, while still NOT touching outreachStatus!
  const t5Verify = mergeContactFields(
    { ...t7FakeVerify.merged, outreachStatus: "CONTACTED" },
    {
      email: "purchasing@dattashree.com.my",
      emailStatus: "VERIFIED",
      outreachStatus: "NEW",
    },
    "T5_VERIFIED_CONTACT_API",
    new Date("2026-12-07T10:00:00Z"),
    { sourceProvider: "APOLLO" }
  );
  assert.equal(t5Verify.merged.emailStatus, "VERIFIED");
  assert.equal(t5Verify.merged.verifiedAt?.toISOString(), "2026-12-07T10:00:00.000Z");
  assert.equal(t5Verify.merged.outreachStatus, "CONTACTED");

  // T7 free email & mismatched corporate domain MUST be rejected on contacts
  const t7BadEmails = mergeContactFields(
    blankInbox,
    { email: "buyer@gmail.com" },
    "T7_AI_AGENT",
    new Date("2026-12-07T10:00:00Z"),
    { entityRootDomain: "dattashree.com.my" }
  );
  assert.equal(t7BadEmails.merged.emailNormalized, null);
  assert.ok(t7BadEmails.skippedFields.some((s) => s.field === "email" && s.reason === "FREE_EMAIL_BLOCKED"));

  const t7WrongDom = mergeContactFields(
    blankInbox,
    { email: "buyer@othercompany.com.my" },
    "T7_AI_AGENT",
    new Date("2026-12-07T10:00:00Z"),
    { entityRootDomain: "dattashree.com.my" }
  );
  assert.equal(t7WrongDom.merged.emailNormalized, null);
  assert.ok(t7WrongDom.skippedFields.some((s) => s.field === "email" && s.reason === "EMAIL_DOMAIN_MISMATCH"));

  // #63: B2C consumer support hotline MUST be downgraded from COMMERCIAL -> SUPPORT, and landline phone MUST NOT populate whatsappDigits
  const b2cHotline = mergeContactFields(
    blankInbox,
    {
      jobTitle: "Customer Care Hotline",
      department: "COMMERCIAL",
      phone: "+65 6541 1700",
    },
    "T7_AI_AGENT",
    new Date("2026-12-07T10:00:00Z"),
    { entityRootDomain: "pigeon.com.sg", countryCode: "SG" }
  );
  assert.equal(b2cHotline.merged.department, "SUPPORT");
  assert.equal(b2cHotline.merged.phone, "+6565411700");
  assert.equal(b2cHotline.merged.whatsappDigits ?? null, null);

  // Mobile phone on contact DOES populate whatsappDigits
  const mobileContact = mergeContactFields(
    blankInbox,
    {
      jobTitle: "Purchasing Desk",
      department: "PROCUREMENT",
      phone: "+65 8686 3080",
    },
    "T7_AI_AGENT",
    new Date("2026-12-07T10:00:00Z"),
    { entityRootDomain: "dist.com.sg", countryCode: "SG" }
  );
  assert.equal(mobileContact.merged.department, "PROCUREMENT");
  assert.equal(mobileContact.merged.whatsappDigits, "6586863080");
});

test("survivorship-merger: per-field precedence battles, same-tier timestamp tiebreak, SKU pitch merge & T1 override", () => {
  const entity: ExportEntityMutableState = {
    countryCode: "SG",
    canonicalName: "HARESH SG PTE",
    normalizedName: "haresh sg",
    verificationStatus: "VERIFIED_BL",
    importExperience: "PROVEN_BL",
    entityRole: "IMPORTER_DISTRIBUTOR",
    factoryFit: "MEDIUM",
    obmFit: true,
    oemFit: false,
    address: "Port of Singapore, Jurong, Singapore",
    phone: "+6562221111",
    qualificationSummaryTh: "สรุปเก่า",
    aiPitchesByProductJson: { sku_salt_700g: "Pitch for Spa Salt" },
    lockedFields: [],
    fieldProvenanceJson: {
      canonicalName: { tier: "T3_CUSTOMS_BL", rank: 85, updatedAt: "2026-10-01T00:00:00.000Z" },
      address: { tier: "T3_CUSTOMS_BL", rank: 85, updatedAt: "2026-10-01T00:00:00.000Z" },
      phone: { tier: "T2_GOV_FDA", rank: 90, updatedAt: "2026-10-01T00:00:00.000Z" },
      qualificationSummaryTh: { tier: "T7_AI_AGENT", rank: 40, updatedAt: "2026-11-01T00:00:00.000Z" },
    },
  };

  // T6 Google Places beats T3 B/L on address AND beats T2 Gov FDA on phone per Section 3.1 matrix!
  const placesRes = mergeEntityFields(
    entity,
    {
      address: "10 Ubi Crescent, Singapore 408564",
      phone: "+6567778888",
      website: "https://shopee.sg/haresh-store", // SKIP_DOMAIN -> MUST reject!
    },
    "T6_GOOGLE_PLACES",
    new Date("2026-11-10T00:00:00Z")
  );
  assert.equal(placesRes.merged.address, "10 Ubi Crescent, Singapore 408564");
  assert.equal(placesRes.merged.phone, "+6567778888");
  assert.equal(placesRes.merged.website, undefined);
  assert.ok(placesRes.skippedFields.some((s) => s.field === "website" && s.reason === "INVALID_DOMAIN_OR_SKIP_DOMAIN"));

  // T4 Corp Registry (SG_ACRA) beats T3 B/L on canonicalName AND beats T6 Google Places on address!
  const acraRes = mergeEntityFields(
    placesRes.merged,
    {
      canonicalName: "HARESH SINGAPORE PTE. LTD.",
      address: "10 Ubi Crescent #05-12 Ubi Techpark, Singapore 408564",
    },
    "T4_CORP_REGISTRY",
    new Date("2026-11-15T00:00:00Z"),
    { sourceLabel: "SG_ACRA" }
  );
  assert.equal(acraRes.merged.canonicalName, "HARESH SINGAPORE PTE. LTD.");
  assert.equal(acraRes.merged.address, "10 Ubi Crescent #05-12 Ubi Techpark, Singapore 408564");
  assert.equal(acraRes.demotedAliases[0]?.keyType, "BL_CONSIGNEE");

  // #63 Address Precision Guard: street-name-only ACRA string MUST NOT overwrite a street-numbered address!
  const coarserAcraRes = mergeEntityFields(
    acraRes.merged,
    { address: "UBI CRESCENT, Singapore 408564" },
    "T4_CORP_REGISTRY",
    new Date("2026-12-01T00:00:00Z"),
    { sourceLabel: "SG_ACRA" }
  );
  assert.equal(coarserAcraRes.merged.address, "10 Ubi Crescent #05-12 Ubi Techpark, Singapore 408564");
  assert.ok(
    coarserAcraRes.skippedFields.some(
      (s) => s.field === "address" && s.reason === "COARSER_ADDRESS_BLOCKED"
    )
  );

  // Same-tier timestamp tie-breaking: older T7 rejected, newer T7 updates summary & preserves prior SKU pitch
  const olderAi = mergeEntityFields(
    acraRes.merged,
    { qualificationSummaryTh: "สรุปที่เก่ากว่า" },
    "T7_AI_AGENT",
    new Date("2026-10-15T00:00:00Z")
  );
  assert.equal(olderAi.merged.qualificationSummaryTh, "สรุปเก่า");
  assert.ok(olderAi.skippedFields.some((s) => s.field === "qualificationSummaryTh" && s.reason === "OLDER_OR_EQUAL_SAME_TIER"));

  const newerAi = mergeEntityFields(
    acraRes.merged,
    {
      qualificationSummaryTh: "สรุปใหม่กว่าจาก Cron",
      aiPitchesByProductJson: { sku_keratin_500ml: "Pitch for Keratin Mask" },
    },
    "T7_AI_AGENT",
    new Date("2026-12-01T00:00:00Z")
  );
  assert.equal(newerAi.merged.qualificationSummaryTh, "สรุปใหม่กว่าจาก Cron");
  assert.deepEqual(newerAi.merged.aiPitchesByProductJson, {
    sku_salt_700g: "Pitch for Spa Salt",
    sku_keratin_500ml: "Pitch for Keratin Mask",
  });

  // T1 Human override with autoLockHumanEdits can override anything and lock edited fields
  const humanRes = mergeEntityFields(
    newerAi.merged,
    { phone: "+6591234567", verificationStatus: "HUMAN_VERIFIED" },
    "T1_HUMAN_LOCKED",
    new Date("2026-12-07T00:00:00Z"),
    { autoLockHumanEdits: true }
  );
  assert.equal(humanRes.merged.phone, "+6591234567");
  assert.equal(humanRes.merged.verificationStatus, "HUMAN_VERIFIED");
  assert.ok(humanRes.merged.lockedFields?.includes("phone"));
  assert.ok(humanRes.merged.lockedFields?.includes("verificationStatus"));
});

test("survivorship-merger: regressions — T7/T8 null rootDomain email block & T2–T8 cannot clear REJECTED/FLAGGED_CONFLICT", () => {
  // 1. T7/T8 MUST NOT write generalEmail or contact email when entity has rootDomain = null
  const noDomainEntity: ExportEntityMutableState = {
    countryCode: "MY",
    canonicalName: "NO DOMAIN IMPORTER SDN BHD",
    normalizedName: "no domain importer",
    rootDomain: null,
    website: null,
    generalEmail: null,
    verificationStatus: "VERIFIED_GOV",
    importExperience: "PROVEN_FDA",
    entityRole: "IMPORTER_DISTRIBUTOR",
    factoryFit: "HIGH",
    obmFit: true,
    oemFit: false,
    lockedFields: [],
  };
  const t7NoDomEntity = mergeEntityFields(
    noDomainEntity,
    { generalEmail: "sales@unrelated-agency.com" },
    "T7_AI_AGENT",
    new Date("2026-12-07T00:00:00Z")
  );
  assert.equal(t7NoDomEntity.merged.generalEmail, null);
  assert.ok(
    t7NoDomEntity.skippedFields.some(
      (s) => s.field === "generalEmail" && s.reason === "EMAIL_DOMAIN_MISMATCH"
    )
  );

  const blankContact: ExportContactMutableState = {
    contactType: "ROLE_INBOX",
    fullName: null,
    email: null,
    emailNormalized: null,
    emailStatus: "UNVERIFIED",
    verifiedAt: null,
    outreachStatus: "NEW",
    crmContactId: null,
    lockedFields: [],
  };
  const t7NoDomContact = mergeContactFields(
    blankContact,
    { email: "sales@unrelated-agency.com" },
    "T7_AI_AGENT",
    new Date("2026-12-07T00:00:00Z"),
    { entityRootDomain: null }
  );
  assert.equal(t7NoDomContact.merged.emailNormalized, null);
  assert.ok(
    t7NoDomContact.skippedFields.some(
      (s) => s.field === "email" && s.reason === "EMAIL_DOMAIN_MISMATCH"
    )
  );

  // 2. Automated tiers T2–T8 MUST NOT un-reject REJECTED or clear FLAGGED_CONFLICT entities (T1 Human only!)
  for (const guardedStatus of ["REJECTED", "FLAGGED_CONFLICT"] as const) {
    const guardedEntity: ExportEntityMutableState = {
      ...noDomainEntity,
      verificationStatus: guardedStatus,
    };

    for (const [tier, targetStatus] of [
      ["T2_GOV_FDA", "VERIFIED_GOV"],
      ["T3_CUSTOMS_BL", "VERIFIED_BL"],
      ["T4_CORP_REGISTRY", "UNVERIFIED_AI"],
      ["T6_GOOGLE_PLACES", "UNVERIFIED_AI"],
      ["T7_AI_AGENT", "UNVERIFIED_AI"],
    ] as const) {
      const attempt = mergeEntityFields(
        guardedEntity,
        { verificationStatus: targetStatus },
        tier,
        new Date("2026-12-07T00:00:00Z")
      );
      assert.equal(
        attempt.merged.verificationStatus,
        guardedStatus,
        `${tier} must NOT clear ${guardedStatus}`
      );
      assert.ok(
        attempt.skippedFields.some(
          (s) => s.field === "verificationStatus" && s.reason === "SYSTEM_OF_RECORD_VIOLATION"
        )
      );
    }

    // T1_HUMAN_LOCKED CAN explicitly resolve REJECTED / FLAGGED_CONFLICT
    const humanResolve = mergeEntityFields(
      guardedEntity,
      { verificationStatus: "HUMAN_VERIFIED" },
      "T1_HUMAN_LOCKED",
      new Date("2026-12-07T00:00:00Z")
    );
    assert.equal(humanResolve.merged.verificationStatus, "HUMAN_VERIFIED");
  }
});

