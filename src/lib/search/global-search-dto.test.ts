import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGlobalSearchKey,
  buildGlobalSearchProductItem,
  formatCartonDimensionDisplay,
  formatCartonQuantityDisplay,
  formatCartonWeightDisplay,
  formatProductSpecForClipboard,
  resolveDisplayProductPricing,
  resolveProductMatchHint,
  type RawGlobalSearchProduct,
} from "./global-search-dto";

const CAREBEAU_SHOWER_CREAM: RawGlobalSearchProduct = {
  id: "prod_carebeau_goat_1000",
  name: "Carebeau Goat Milk Body Shower Cream (1000g)",
  brand: "Carebeau",
  category: "Shower Gel",
  description: "Nourishing goat milk shower cream",
  websiteUrl: "https://carebeau.example.com/goat-milk#gw=13.5",
  status: "AVAILABLE",
  starRating: 5,
  hsCode: "3401.11.50",
  cartonDimension: "23x42.7x33",
  cartonWidth: 23,
  cartonLength: 42.7,
  cartonHeight: 33,
  cbm: 0.0324,
  cartonQuantity: 12,
  variants: [
    {
      id: "v1",
      sku: "CB-GM-W",
      fullName: "Carebeau Goat Milk Body Shower Cream (1000g) - White",
      thaiName: "ครีมอาบน้ำนมแพะ สูตรไวท์",
      formula: "White",
      imageUrl: "https://res.cloudinary.com/demo/image/upload/v1/goat-milk.jpg",
      price: 95,
      priceCondition: JSON.stringify([
        { minQuantity: 60, maxQuantity: 99, discountPercent: 3 },
        { minQuantity: 100, maxQuantity: null, discountPercent: 5 },
      ]),
      cartonGrossWeight: 14.07,
      status: "AVAILABLE",
      isDefault: true,
    },
    {
      id: "v2",
      sku: "CB-GM-P",
      fullName: "Carebeau Goat Milk Body Shower Cream (1000g) - Pink",
      thaiName: "ครีมอาบน้ำนมแพะ สูตรพิ้งค์",
      formula: "Pink",
      imageUrl: null,
      price: 95,
      priceCondition: null,
      cartonGrossWeight: 14.07,
      status: "AVAILABLE",
      isDefault: false,
    },
    {
      id: "v3",
      sku: "CB-GM-GB",
      fullName: "Carebeau Goat Milk Body Shower Cream (1000g) - Goji Berry",
      thaiName: null,
      formula: "Goji Berry",
      imageUrl: null,
      price: 95,
      priceCondition: null,
      cartonGrossWeight: 14.07,
      status: "AVAILABLE",
      isDefault: false,
    },
    {
      id: "v4",
      sku: "CB-GM-LK",
      fullName: "Carebeau Goat Milk Body Shower Cream (1000g) - Lakoocha",
      thaiName: null,
      formula: "Lakoocha",
      imageUrl: null,
      price: 95,
      priceCondition: null,
      cartonGrossWeight: 14.07,
      status: "AVAILABLE",
      isDefault: false,
    },
    {
      id: "v5",
      sku: "CB-GM-RJ",
      fullName:
        "Carebeau Goat Milk Body Shower Cream (1000g) - Royal Jelly & Lemon",
      thaiName: null,
      formula: "Royal Jelly & Lemon",
      imageUrl: null,
      price: 95,
      priceCondition: null,
      cartonGrossWeight: 14.07,
      status: "AVAILABLE",
      isDefault: false,
    },
    {
      id: "v6_off",
      sku: "CB-GM-OLD",
      fullName: "Carebeau Goat Milk Body Shower Cream (1000g) - Discontinued Scent",
      thaiName: null,
      formula: "Old Scent",
      imageUrl: null,
      price: 90,
      priceCondition: null,
      cartonGrossWeight: 14.07,
      status: "UNAVAILABLE",
      isDefault: false,
    },
  ],
};

test("buildGlobalSearchProductItem matches export quotation card specs & excludes out-of-stock formulas on AVAILABLE products", () => {
  const item = buildGlobalSearchProductItem(CAREBEAU_SHOWER_CREAM);

  assert.equal(item.name, "Carebeau Goat Milk Body Shower Cream (1000g)");
  assert.equal(item.isTopSell, true);
  assert.equal(item.category, "Shower Gel");
  assert.equal(item.formulaCount, 5);
  assert.equal(
    item.formulaNames,
    "White, Pink, Goji Berry, Lakoocha, Royal Jelly & Lemon"
  );
  assert.equal(item.hsCode, "3401.11.50");
  assert.equal(item.cartonGrossWeight, 14.07);
  assert.equal(item.cartonDimension, "23x42.7x33 cm");
  assert.equal(item.cartonQuantity, 12);
  assert.equal(item.quotationPriceThb, 95);
  assert.equal(item.productUrl, "https://carebeau.example.com/goat-milk");
  assert.equal(item.stepTiers.length, 2);
  assert.deepEqual(item.stepTiers[0], {
    minQuantity: 60,
    maxQuantity: 99,
    discountPercent: 3,
    priceThb: 92.15,
  });
  assert.deepEqual(item.stepTiers[1], {
    minQuantity: 100,
    maxQuantity: null,
    discountPercent: 5,
    priceThb: 90.25,
  });
  assert.equal(item.cartons20ft, Math.floor(28 / 0.0324));
  assert.equal(item.cartons40ft, Math.floor(58 / 0.0324));
});

test("buildGlobalSearchProductItem falls back to all variants & website gw when product is UNAVAILABLE", () => {
  const item = buildGlobalSearchProductItem({
    ...CAREBEAU_SHOWER_CREAM,
    status: "UNAVAILABLE",
    cartonDimension: null,
    variants: [
      {
        ...CAREBEAU_SHOWER_CREAM.variants[5],
        cartonGrossWeight: null,
      },
    ],
  });

  assert.equal(item.formulaCount, 1);
  assert.equal(item.formulaNames, "Old Scent");
  assert.equal(item.cartonGrossWeight, 13.5);
  assert.equal(item.cartonDimension, "23x42.7x33 cm");
});

test("resolveDisplayProductPricing formats THB and USD quotation + step tiers consistently", () => {
  const item = buildGlobalSearchProductItem(CAREBEAU_SHOWER_CREAM);

  const thb = resolveDisplayProductPricing(item, "THB", 34);
  assert.equal(thb.quotationPriceFormatted, "฿95");
  assert.equal(thb.tiers[0].range, "60 - 99 ctns");
  assert.equal(thb.tiers[0].priceFormatted, "฿92.15");
  assert.equal(thb.tiers[1].range, "100+ ctns");
  assert.equal(thb.tiers[1].priceFormatted, "฿90.25");

  const usd = resolveDisplayProductPricing(item, "USD", 34);
  assert.equal(usd.quotationPriceFormatted, "$2.79");
  assert.equal(usd.tiers[0].priceFormatted, "$2.71");
  assert.equal(usd.tiers[1].priceFormatted, "$2.65");
});

test("resolveProductMatchHint surfaces matched HS-Code, formula, SKU, or Thai name when absent from title", () => {
  const doc = {
    name: CAREBEAU_SHOWER_CREAM.name,
    hsCode: CAREBEAU_SHOWER_CREAM.hsCode,
    formulas: ["White", "Pink", "Goji Berry", "Lakoocha", "Royal Jelly & Lemon"],
    skus: ["CB-GM-W", "CB-GM-LK"],
    thaiNames: ["ครีมอาบน้ำนมแพะ สูตรไวท์"],
  };

  assert.equal(resolveProductMatchHint(doc, "carebeau goat milk"), null);
  assert.equal(resolveProductMatchHint(doc, "34011150"), "HS-Code: 3401.11.50");
  assert.equal(
    resolveProductMatchHint(doc, "carebeau lakoocha"),
    "Formula: Lakoocha"
  );
  assert.equal(resolveProductMatchHint(doc, "CB-GM-LK"), "SKU: CB-GM-LK");
  assert.equal(
    resolveProductMatchHint(doc, "ครีมอาบน้ำนมแพะ"),
    "ครีมอาบน้ำนมแพะ สูตรไวท์"
  );
});

test("formatProductSpecForClipboard includes pricing, step tiers, formulas, and carton logistics", () => {
  const item = buildGlobalSearchProductItem(CAREBEAU_SHOWER_CREAM);
  const text = formatProductSpecForClipboard(item, "THB", 34);

  assert.match(text, /Carebeau Goat Milk Body Shower Cream \(1000g\)/);
  assert.match(text, /Quotation Price: ฿95\/pc \(Ex-Factory · THB\)/);
  assert.match(text, /60 - 99 ctns: ฿92\.15\/pc/);
  assert.match(text, /100\+ ctns: ฿90\.25\/pc/);
  assert.match(
    text,
    /5 Formulas: White, Pink, Goji Berry, Lakoocha, Royal Jelly & Lemon/
  );
  assert.match(text, /HS-Code: 3401\.11\.50/);
  assert.match(text, /Carton Gross Weight: 14\.07 kg/);
  assert.match(text, /Carton Dimension: 23x42\.7x33 cm/);
  assert.match(text, /Carton Quantity: 12 pcs/);
});

test("buildGlobalSearchKey enforces min length and normalizes whitespace/case", () => {
  assert.equal(buildGlobalSearchKey(""), null);
  assert.equal(buildGlobalSearchKey(" c "), null);
  assert.deepEqual(buildGlobalSearchKey("  Carebeau  "), [
    "global-search",
    "carebeau",
  ]);
  assert.equal(formatCartonDimensionDisplay("23x42.7x33 cm"), "23x42.7x33 cm");
  assert.equal(formatCartonWeightDisplay(14.07), "14.07 kg");
  assert.equal(formatCartonQuantityDisplay(12), "12 pcs");
});
