import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ProductStatus } from '@prisma/client';
import {
  ProductListItemDTO,
  ProductVariantDTO,
  productMatchesFilters,
  getProductFilterKey,
  getProductOverviewKey,
  isVariantInStock,
  resolveCatalogPrintProductVariants,
  parsePriceConditions,
  serializePriceConditions,
  calculateTierPrice,
  extractFallbackGrossWeight,
  encodeFallbackGrossWeight,
  resolveUnifiedPrice,
  resolveProductAverageBaseCost,
  detectCustomerPriceCurrency,
  detectAccountCurrency,
  convertCustomerPriceToThb,
} from './product-dto';
import {
  DEFAULT_PRODUCT_CARD_DENSITY,
  getProductCardDensityStorageKey,
  parseExplicitProductCardDensity,
  parseProductCardDensity,
} from './product-card-density-shared';
import {
  createEmptyCatalogManualOverrides,
  formatCatalogCsvTierPrice,
  formatCatalogPriceNumber,
  resolveCatalogVariantPricing,
} from './catalog-pricing';
import {
  DEFAULT_PRODUCT_CATALOG_OPTIONS,
  ProductCatalogHistoryListItemDTO,
  buildCatalogHistoryItemsSnapshot,
  buildDefaultCatalogSaveName,
  filterCatalogHistoryItems,
  formatCatalogHistoryDateTime,
  parseCatalogManualOverridesSnapshot,
  parseProductCatalogOptionsSnapshot,
  sanitizeCatalogFileName,
  sanitizeCatalogName,
} from './catalog-history-dto';

const sampleProduct: ProductListItemDTO = {
  id: 'prod-1',
  name: 'Carebeau Milky Developer Cream (1000ml)',
  brand: 'Carebeau',
  category: 'Hair Bleaching',
  description: 'สูตรผสมสารสกัดจากน้ำนมธรรมชาติ',
  websiteUrl: 'https://example.com',
  status: ProductStatus.AVAILABLE,
  hsCode: '3305.90.00',
  cbm: 0.042,
  cartonDimension: '35x45x30 cm',
  cartonQuantity: 24,
  variantCount: 4,
  minPrice: 65.0,
  maxPrice: 75.0,
  primaryImageUrl: 'https://example.com/image.jpg',
  starRating: 4,
  formulas: ['3% Concentrate', '6% Concentrate', '9% Concentrate', '12% Concentrate'],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  revision: new Date().toISOString(),
};

describe('Product DTO & Filter Matching', () => {
  it('matches when all criteria match', () => {
    const match = productMatchesFilters(sampleProduct, {
      status: ProductStatus.AVAILABLE,
      category: 'Hair Bleaching',
      brand: 'Carebeau',
      search: 'Milky',
    });
    assert.equal(match, true);
  });

  it('matches multi-brand filter when item brand is in list', () => {
    const match = productMatchesFilters(sampleProduct, {
      brands: ['Deya', 'Carebeau'],
    });
    assert.equal(match, true);
  });

  it('rejects multi-brand filter when item brand is not in list', () => {
    const match = productMatchesFilters(sampleProduct, {
      brands: ['Deya', 'Zeezi'],
    });
    assert.equal(match, false);
  });

  it('rejects when status does not match', () => {
    const match = productMatchesFilters(sampleProduct, {
      status: ProductStatus.UNAVAILABLE,
    });
    assert.equal(match, false);
  });

  it('rejects when category does not match', () => {
    const match = productMatchesFilters(sampleProduct, {
      category: 'Body Lotion',
    });
    assert.equal(match, false);
  });

  it('rejects when brand does not match', () => {
    const match = productMatchesFilters(sampleProduct, {
      brand: 'Deya',
    });
    assert.equal(match, false);
  });

  it('matches search across formula variants', () => {
    const match = productMatchesFilters(sampleProduct, {
      search: '12% Concentrate',
    });
    assert.equal(match, true);
  });

  it('matches search across HS-Code', () => {
    const match = productMatchesFilters(sampleProduct, {
      search: '3305.90',
    });
    assert.equal(match, true);
  });

  it('generates canonical cache keys', () => {
    const listKey = getProductFilterKey({
      status: ProductStatus.AVAILABLE,
      category: 'Hair Bleaching',
      brand: 'Carebeau',
      search: 'milky',
      page: 1,
      pageSize: 20,
    });
    assert.equal(listKey, 'products|AVAILABLE|c:Hair Bleaching|b:Carebeau|s:milky|p:1|ps:20');

    const multiBrandKey = getProductFilterKey({
      status: ProductStatus.AVAILABLE,
      category: 'Hair Bleaching',
      brands: ['Deya', 'Carebeau'],
      search: 'milky',
      page: 1,
      pageSize: 20,
    });
    assert.equal(multiBrandKey, 'products|AVAILABLE|c:Hair Bleaching|brands:Carebeau,Deya|s:milky|p:1|ps:20');

    const multiCategoryKey = getProductFilterKey({
      status: ProductStatus.AVAILABLE,
      categories: ['Shower Gel', 'Body Lotion'],
      search: 'milky',
      page: 1,
      pageSize: 20,
    });
    assert.equal(multiCategoryKey, 'products|AVAILABLE|cats:Body Lotion,Shower Gel|b:ALL|s:milky|p:1|ps:20');

    const overviewKey = getProductOverviewKey('prod-1');
    assert.deepEqual(overviewKey, ['product-overview', 'prod-1']);
  });

  it('executes in-memory filter matching across 500 products in sub-millisecond time', () => {
    const pool: ProductListItemDTO[] = Array.from({ length: 500 }, (_, i) => ({
      ...sampleProduct,
      id: `prod-${i}`,
      name: `Product ${i}`,
      brand: i % 2 === 0 ? 'Carebeau' : 'Deya',
      category: i % 3 === 0 ? 'Hair Bleaching' : 'Body Lotion',
    }));

    const start = performance.now();
    const filtered = pool.filter((p) =>
      productMatchesFilters(p, {
        status: ProductStatus.AVAILABLE,
        brand: 'Carebeau',
        category: 'Hair Bleaching',
        search: 'Product 12',
      })
    );
    const duration = performance.now() - start;

    assert.ok(filtered.length > 0);
    assert.ok(duration < 5, `Expected sub-5ms filtering across 500 items, got ${duration}ms`);
  });

  it('correctly handles volume tier step price parsing, dynamic ranges, and calculations', () => {
    const raw = JSON.stringify([
      { minQuantity: 1, maxQuantity: 20, discountPercent: 5 },
      { minQuantity: 21, maxQuantity: 100, discountPercent: 10 },
      { minQuantity: 101, maxQuantity: null, discountPercent: 15 },
    ]);
    const tiers = parsePriceConditions(raw);
    assert.equal(tiers.length, 3);
    assert.equal(tiers[0].minQuantity, 1);
    assert.equal(tiers[0].maxQuantity, 20);
    assert.equal(tiers[0].discountPercent, 5);

    assert.equal(tiers[1].minQuantity, 21);
    assert.equal(tiers[1].maxQuantity, 100);
    assert.equal(tiers[1].discountPercent, 10);

    assert.equal(tiers[2].minQuantity, 101);
    assert.equal(tiers[2].maxQuantity, null); // Last tier is "or more"
    assert.equal(tiers[2].discountPercent, 15);

    // 100 THB base price, 5% discount -> 95 THB
    const price5 = calculateTierPrice(100, 5);
    assert.equal(price5, 95);

    // 43 THB base price, 10% discount -> 38.70 THB
    const price10 = calculateTierPrice(43, 10);
    assert.equal(price10, 38.70);

    // 43 THB base price, 15% discount -> 36.55 THB
    const price15 = calculateTierPrice(43, 15);
    assert.equal(price15, 36.55);

    // Serialization
    const serialized = serializePriceConditions(tiers);
    assert.equal(serialized, raw);
  });

  it('correctly handles volume tiers starting at custom volumes like 60 cartons', () => {
    const raw = JSON.stringify([
      { minQuantity: 60, maxQuantity: 99, discountPercent: 3 },
      { minQuantity: 100, maxQuantity: null, discountPercent: 5 },
    ]);
    const tiers = parsePriceConditions(raw);
    assert.equal(tiers.length, 2);
    assert.equal(tiers[0].minQuantity, 60);
    assert.equal(tiers[0].maxQuantity, 99);
    assert.equal(tiers[0].discountPercent, 3);

    assert.equal(tiers[1].minQuantity, 100);
    assert.equal(tiers[1].maxQuantity, null);
    assert.equal(tiers[1].discountPercent, 5);

    // 98 THB base price, 3% discount -> 95.06 THB
    const price3 = calculateTierPrice(98, 3);
    assert.equal(price3, 95.06);

    // 98 THB base price, 5% discount -> 93.10 THB
    const price5 = calculateTierPrice(98, 5);
    assert.equal(price5, 93.10);

    const serialized = serializePriceConditions(tiers);
    assert.equal(serialized, raw);
  });

  it('keeps intermediate maxQuantity null when unfilled instead of inventing a clamped number', () => {
    const raw = JSON.stringify([
      { minQuantity: 60, maxQuantity: null, discountPercent: 3 },
      { minQuantity: 61, maxQuantity: null, discountPercent: 5 },
    ]);
    const tiers = parsePriceConditions(raw);
    assert.equal(tiers.length, 2);
    assert.equal(tiers[0].minQuantity, 60);
    assert.equal(tiers[0].maxQuantity, null);
    assert.equal(tiers[0].discountPercent, 3);

    assert.equal(tiers[1].minQuantity, 61);
    assert.equal(tiers[1].maxQuantity, null);
    assert.equal(tiers[1].discountPercent, 5);
  });

  it('encodes and extracts fallback carton gross weight cleanly', () => {
    const encoded = encodeFallbackGrossWeight(null, 12.5);
    assert.equal(encoded, '#gw=12.5');
    assert.equal(extractFallbackGrossWeight(encoded), 12.5);

    const withUrl = encodeFallbackGrossWeight('https://example.com/item', 14.25);
    assert.equal(withUrl, 'https://example.com/item#gw=14.25');
    assert.equal(extractFallbackGrossWeight(withUrl), 14.25);

    const cleared = encodeFallbackGrossWeight(withUrl, null);
    assert.equal(cleared, 'https://example.com/item');
    assert.equal(extractFallbackGrossWeight(cleared), null);
  });

  it('resolves unified product price using Mode and breaks ties with highest price', () => {
    // Mode wins when one price appears more frequently
    assert.equal(resolveUnifiedPrice([70, 70, 72, 7]), 70);
    // Tie-breaker picks highest price (guards against low typos like 7.00 vs 72.00)
    assert.equal(resolveUnifiedPrice([72, 70, 69.98, 7]), 72);
    // Ignores 0 / negative / null / undefined
    assert.equal(resolveUnifiedPrice([0, null, undefined, -5, 45.5]), 45.5);
    assert.equal(resolveUnifiedPrice([0, null, undefined]), 0);
  });

  it('calculates product average base cost across positive variant costs', () => {
    const res = resolveProductAverageBaseCost([20, 25, 30, 0, null]);
    assert.equal(res.avgCost, 25);
    assert.equal(res.minCost, 20);
    assert.equal(res.maxCost, 30);
    assert.equal(res.count, 3);

    const empty = resolveProductAverageBaseCost([0, null, undefined]);
    assert.equal(empty.avgCost, 0);
    assert.equal(empty.count, 0);
  });

  it('auto-detects USD vs THB customer pricing and converts USD to THB accurately', () => {
    // Sabaya example: $3.00 USD vs ฿70.31 base cost (฿104.50 export price)
    assert.equal(detectCustomerPriceCurrency(3.0, 70.31, 104.5), 'USD');
    // Sabaya example: $7.76 USD vs ฿187.92 base cost (฿330.00 export price)
    assert.equal(detectCustomerPriceCurrency(7.76, 187.92, 330.0), 'USD');
    // THB customer example: ฿72.00 THB vs ฿58.00 base cost (฿95.00 export price)
    assert.equal(detectCustomerPriceCurrency(72.0, 58.0, 95.0), 'THB');

    // Account-level majority vote
    const sabayaCurrency = detectAccountCurrency([
      { price: 3.0, baseCostThb: 70.31, exportPriceThb: 104.5 },
      { price: 7.76, baseCostThb: 187.92, exportPriceThb: 330.0 },
      { price: 2.17, baseCostThb: 31.5, exportPriceThb: 71.0 },
    ]);
    assert.equal(sabayaCurrency, 'USD');

    // Convert $3.00 USD at 34.00 THB/USD -> ฿102.00 THB
    assert.equal(convertCustomerPriceToThb(3.0, 'USD', 34.0), 102.0);
    // Keep THB price unchanged
    assert.equal(convertCustomerPriceToThb(72.0, 'THB', 34.0), 72.0);
  });
});

describe('Product Card Density Preference', () => {
  it('defaults to compact mode when unset or invalid', () => {
    assert.equal(DEFAULT_PRODUCT_CARD_DENSITY, 'compact');
    assert.equal(parseProductCardDensity(undefined), 'compact');
    assert.equal(parseProductCardDensity(null), 'compact');
    assert.equal(parseProductCardDensity(''), 'compact');
    assert.equal(parseProductCardDensity('unknown'), 'compact');
    assert.equal(parseExplicitProductCardDensity('unknown'), null);
  });

  it('parses explicit compact and standard preferences accurately', () => {
    assert.equal(parseProductCardDensity('compact'), 'compact');
    assert.equal(parseProductCardDensity('standard'), 'standard');
    assert.equal(parseProductCardDensity('%22standard%22'), 'standard');
    assert.equal(parseExplicitProductCardDensity('STANDARD'), 'standard');
  });

  it('scopes storage key per user id', () => {
    assert.equal(getProductCardDensityStorageKey('user-42'), 'crm_product_card_density_user-42');
    assert.equal(getProductCardDensityStorageKey(''), 'crm_product_card_density_default');
  });
});

describe('Catalog Print Variant Filtering & Header Print Contract', () => {
  const makeVariant = (overrides: Partial<ProductVariantDTO>): ProductVariantDTO => ({
    id: 'var-1',
    productId: 'prod-hair-wax',
    sku: 'TMFS-250X2-08',
    fullName: 'Carebeau Fantasy Hair Treatment Wax (250ml) (2 pcs) - Sakura Sweet',
    thaiName: null,
    formula: 'Sakura Sweet',
    imageUrl: null,
    price: 45,
    productCost: 20,
    priceCondition: null,
    netWeight: null,
    cartonGrossWeight: 12.5,
    status: ProductStatus.AVAILABLE,
    isDefault: false,
    order: 0,
    customPrices: [],
    ...overrides,
  });

  it('excludes Out of Stock (UNAVAILABLE) variants from print formulas and prefers an in-stock primary variant', () => {
    assert.equal(isVariantInStock({ status: ProductStatus.AVAILABLE }), true);
    assert.equal(isVariantInStock({ status: ProductStatus.UNAVAILABLE }), false);
    assert.equal(isVariantInStock({ status: null }), true);
    assert.equal(isVariantInStock(null), false);

    const sp: Pick<ProductListItemDTO, 'formulas' | 'availableFormulas' | 'status'> = {
      status: ProductStatus.AVAILABLE,
      formulas: ['Sakura Sweet', 'Coconut & Coffee', 'Sakura'],
      availableFormulas: ['Sakura Sweet'],
    };

    const dp = {
      variants: [
        makeVariant({
          id: 'var-default-oos',
          formula: 'Coconut & Coffee',
          status: ProductStatus.UNAVAILABLE,
          isDefault: true,
          price: 40,
        }),
        makeVariant({
          id: 'var-in-stock-1',
          formula: 'Sakura Sweet',
          status: ProductStatus.AVAILABLE,
          isDefault: false,
          price: 45,
        }),
        makeVariant({
          id: 'var-oos-2',
          formula: 'Sakura',
          status: ProductStatus.UNAVAILABLE,
          isDefault: false,
          price: 45,
        }),
        makeVariant({
          id: 'var-in-stock-2',
          formula: 'Aloe Vera',
          status: ProductStatus.AVAILABLE,
          isDefault: false,
          price: 45,
        }),
      ],
    };

    const resolved = resolveCatalogPrintProductVariants(sp, dp);
    assert.deepEqual(
      resolved.inStockVariants.map((v) => v.formula),
      ['Sakura Sweet', 'Aloe Vera']
    );
    assert.equal(resolved.primaryVariant?.id, 'var-in-stock-1');
    assert.deepEqual(resolved.formulaList, ['Sakura Sweet', 'Aloe Vera']);
    assert.equal(resolved.formulaCount, 2);
    assert.equal(resolved.formulaNames, 'Sakura Sweet, Aloe Vera');
  });

  it('falls back to all variants and formulas for OFF (UNAVAILABLE) products so they can be quoted and cataloged', () => {
    const sp: Pick<ProductListItemDTO, 'formulas' | 'availableFormulas' | 'status'> = {
      status: ProductStatus.UNAVAILABLE,
      formulas: ['Coconut & Coffee', 'Sakura'],
      availableFormulas: [],
    };
    const dp = {
      variants: [
        makeVariant({
          id: 'var-1',
          formula: 'Coconut & Coffee',
          status: ProductStatus.UNAVAILABLE,
          isDefault: true,
        }),
        makeVariant({
          id: 'var-2',
          formula: 'Sakura',
          status: ProductStatus.UNAVAILABLE,
        }),
      ],
    };

    const resolved = resolveCatalogPrintProductVariants(sp, dp);
    assert.equal(resolved.inStockVariants.length, 0);
    assert.equal(resolved.allVariants.length, 2);
    assert.equal(resolved.selectableVariants.length, 2);
    assert.equal(resolved.primaryVariant?.id, 'var-1');
    assert.equal(resolved.formulaCount, 2);
    assert.equal(resolved.formulaNames, 'Coconut & Coffee, Sakura');
    assert.deepEqual(resolved.formulaList, ['Coconut & Coffee', 'Sakura']);

    // Pre-detail fallback also preserves OFF product formulas
    const resolvedBeforeOverview = resolveCatalogPrintProductVariants(sp, null);
    assert.equal(resolvedBeforeOverview.formulaCount, 2);
    assert.equal(resolvedBeforeOverview.formulaNames, 'Coconut & Coffee, Sakura');
  });

  it('uses availableFormulas fallback before overview details finish loading', () => {
    const sp: Pick<ProductListItemDTO, 'formulas' | 'availableFormulas' | 'status'> = {
      status: ProductStatus.AVAILABLE,
      formulas: ['Sakura Sweet', 'Coconut & Coffee', 'Sakura'],
      availableFormulas: ['Sakura Sweet'],
    };

    const resolved = resolveCatalogPrintProductVariants(sp, null);
    assert.deepEqual(resolved.formulaList, ['Sakura Sweet']);
    assert.equal(resolved.formulaCount, 1);
    assert.equal(resolved.formulaNames, 'Sakura Sweet');
  });

  it('keeps SBHeader visible during print despite global chrome-hiding header rules', () => {
    const sbHeaderSource = readFileSync(
      new URL('../../components/common/SBHeader.tsx', import.meta.url),
      'utf8'
    );
    const globalCssSource = readFileSync(
      new URL('../../app/globals.css', import.meta.url),
      'utf8'
    );
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );

    assert.match(sbHeaderSource, /sb-header print-report-header/);
    assert.match(globalCssSource, /header:not\(\.print-report-header\):not\(\.sb-header\)/);
    assert.match(printModalSource, /#catalog-print-overlay header\.sb-header/);
  });

  it('defaults Catalog Layout to List, Group by Category and Step Price to ON, and enforces built-in horizontal print margins', () => {
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );

    assert.match(printModalSource, /const \[layoutMode, setLayoutMode\] = useState<"grid" \| "list">\("list"\);/);
    assert.match(printModalSource, /const \[showStepPrice, setShowStepPrice\] = useState\(true\);/);
    assert.match(printModalSource, /const \[groupByCategory, setGroupByCategory\] = useState\(true\);/);
    assert.match(printModalSource, /@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*10mm 0;\s*\}/);
    assert.match(printModalSource, /#catalog-print-container\s*\{[\s\S]*?padding-left:\s*10mm !important;[\s\S]*?padding-right:\s*10mm !important;/);
  });

  it('aligns Product Catalog header, title, page width, and typography with QuotationFormalDocument standard', () => {
    const sbHeaderSource = readFileSync(
      new URL('../../components/common/SBHeader.tsx', import.meta.url),
      'utf8'
    );
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );

    // Official shared corporate header info from Quotation standard
    assert.match(sbHeaderSource, /SB_DOCUMENT_COMPANY_INFO/);
    assert.match(sbHeaderSource, /text-\[15px\]/);
    assert.match(sbHeaderSource, /text-\[8\.5px\]/);
    assert.match(sbHeaderSource, /h-8 sm:h-9/);

    // Page width (820px), centered title "PRODUCT CATALOG", and standardized font scale
    assert.match(printModalSource, /catalog-list-sheet w-full max-w-\[820px\] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5/);
    assert.match(printModalSource, /catalog-page w-full max-w-\[820px\] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5/);
    assert.match(printModalSource, /text-\[20px\] font-normal tracking-\[0\.14em\] uppercase text-black leading-tight[\s\S]*?PRODUCT CATALOG/);
    assert.match(printModalSource, /text-\[10\.5px\] font-bold text-black leading-snug/);
    assert.match(printModalSource, /text-\[8\.5px\] leading-\[1\.32\] text-\[#1F2937\] print:text-black/);
  });

  it('prevents circular state updates when switching between Catalog and Quotation with no preselected products', () => {
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );
    const composerSource = readFileSync(
      new URL('../../components/quotation/useFormalQuotationComposer.ts', import.meta.url),
      'utf8'
    );

    assert.doesNotMatch(
      printModalSource,
      /useFormalQuotationComposer\(\{[\s\S]*?selectedProducts:\s*effectiveSelectedProducts/
    );
    assert.match(printModalSource, /ensureMasterCatalogProducts/);
    assert.match(printModalSource, /selectionScope="product"/);
    assert.match(printModalSource, /handleRemoveCatalogProduct/);
    assert.match(composerSource, /selectedProductIdsKey/);
  });

  it('includes clickable product website URL links and Click Image Link toggle in Product Catalog modal', () => {
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );

    assert.match(printModalSource, /const \[showClickImageLink, setShowClickImageLink\] = useState\(true\);/);
    assert.match(printModalSource, /label="Click Image Link"/);
    assert.match(printModalSource, /resolveCatalogProductUrl/);
    assert.match(printModalSource, /Click Image/);
    assert.match(printModalSource, /"Website URL"/);
  });

  it('converts Product Catalog prices and step tiers between THB and USD with custom FX rate matching Quotation', () => {
    const tiers = [
      { minQuantity: 8, maxQuantity: 11, discountPercent: 3 },
      { minQuantity: 12, maxQuantity: null, discountPercent: 5 },
    ];

    // THB default mode
    const thb = resolveCatalogVariantPricing({
      rawBaseThb: 100,
      tiers,
      currency: 'THB',
      exchangeRate: 34,
      showOnlyStep: null,
      pricingMode: 'auto',
    });
    assert.equal(thb.baseExportPrice, 100);
    assert.equal(thb.finalExportPrice, 100);
    assert.equal(thb.resolveTierPrice(0, 3), 97);
    assert.equal(thb.resolveTierPrice(1, 5), 95);
    assert.equal(formatCatalogPriceNumber(thb.finalExportPrice, 'THB'), '100');
    assert.equal(formatCatalogCsvTierPrice(tiers[0], 97, 'THB'), '8-11 ctns: ฿97');

    // USD conversion with default FX rate (34) matching convertThbToQuoteCurrency + calculateTierPrice
    const usd34 = resolveCatalogVariantPricing({
      rawBaseThb: 100,
      tiers,
      currency: 'USD',
      exchangeRate: 34,
      showOnlyStep: null,
      pricingMode: 'auto',
    });
    assert.equal(usd34.baseExportPrice, 2.94);
    assert.equal(usd34.finalExportPrice, 2.94);
    assert.equal(usd34.resolveTierPrice(0, 3), 2.85);
    assert.equal(usd34.resolveTierPrice(1, 5), 2.79);
    assert.equal(formatCatalogPriceNumber(usd34.finalExportPrice, 'USD'), '2.94');
    assert.equal(formatCatalogCsvTierPrice(tiers[1], 2.79, 'USD'), '12-+ ctns: $2.79');

    // Custom FX rate (32.5) + Show only Step 2 + 2-decimal USD formatting
    const usdCustomFx = resolveCatalogVariantPricing({
      rawBaseThb: 65,
      tiers,
      currency: 'USD',
      exchangeRate: 32.5,
      showOnlyStep: 2,
      pricingMode: 'auto',
    });
    assert.equal(usdCustomFx.baseExportPrice, 2);
    assert.equal(usdCustomFx.targetStepIdx, 1);
    assert.equal(usdCustomFx.finalExportPrice, 1.9);
    assert.equal(formatCatalogPriceNumber(usdCustomFx.baseExportPrice, 'USD'), '2.00');
    assert.equal(formatCatalogPriceNumber(usdCustomFx.finalExportPrice, 'USD'), '1.90');

    // Currency-scoped manual overrides prevent THB edits from leaking into USD
    const overrides = createEmptyCatalogManualOverrides();
    overrides.THB['prod-1'] = { 'var-1': { exportPrice: 92, stepPrices: { 0: 88 } } };
    overrides.USD['prod-1'] = { 'var-1': { exportPrice: 3.1, stepPrices: { 0: 2.95 } } };

    const manualThb = resolveCatalogVariantPricing({
      rawBaseThb: 100,
      tiers,
      currency: 'THB',
      exchangeRate: 34,
      showOnlyStep: 1,
      pricingMode: 'manual',
      vOverride: overrides.THB['prod-1']['var-1'],
    });
    assert.equal(manualThb.baseExportPrice, 92);
    assert.equal(manualThb.finalExportPrice, 88);

    const manualUsd = resolveCatalogVariantPricing({
      rawBaseThb: 100,
      tiers,
      currency: 'USD',
      exchangeRate: 34,
      showOnlyStep: 1,
      pricingMode: 'manual',
      vOverride: overrides.USD['prod-1']['var-1'],
    });
    assert.equal(manualUsd.baseExportPrice, 3.1);
    assert.equal(manualUsd.finalExportPrice, 2.95);
    assert.equal(manualUsd.resolveTierPrice(1, 5), 2.95);
  });

  it('wires shared flat zero-shadow CurrencyFxSelector and live FX rate fetch into Product Catalog modal', () => {
    const selectorSource = readFileSync(
      new URL('../../components/common/CurrencyFxSelector.tsx', import.meta.url),
      'utf8'
    );
    const printModalSource = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );

    assert.doesNotMatch(selectorSource, /\bshadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)\b/);
    assert.doesNotMatch(selectorSource, /<select\b/);
    assert.doesNotMatch(selectorSource, /[\u0E01-\u0E3A\u0E40-\u0E5B]/);
    assert.match(selectorSource, /THB \(฿\)/);
    assert.match(selectorSource, /USD \(\$\)/);
    assert.match(selectorSource, /FX Rate \(THB\/USD\)/);

    assert.match(printModalSource, /CurrencyFxSelector/);
    assert.match(printModalSource, /getLiveUsdThbRate/);
    assert.match(printModalSource, /resolveCatalogVariantPricing/);
    assert.match(printModalSource, /Quotation Price \(\$\{catalogCurrency\}\)/);
    assert.match(printModalSource, /Ex-Factory · \{catalogCurrency\}/);
  });

  it('builds named Product Catalog History snapshots with saved date/time, USD/FX pricing, and smart search', () => {
    // Name sanitization & timestamp formatting (Asia/Bangkok = UTC+7)
    assert.equal(sanitizeCatalogName('  Middle East   Export 2026  '), 'Middle East Export 2026');
    assert.equal(sanitizeCatalogFileName('Middle East / Export: USD?'), 'Middle_East_Export_USD');
    assert.equal(
      formatCatalogHistoryDateTime('2026-12-08T09:05:00.000Z', 'Asia/Bangkok'),
      '08 Dec 2026, 16:05'
    );
    assert.equal(
      buildDefaultCatalogSaveName('USD', new Date('2026-12-08T09:05:00.000Z'), 'Asia/Bangkok'),
      'Product Catalog (USD) - 08 Dec 2026'
    );

    // Options & manual overrides parsers safely normalize input
    const parsedOptions = parseProductCatalogOptionsSnapshot({
      layoutMode: 'grid',
      currency: 'USD',
      exchangeRate: 32.5,
      showOnlyStep: 2,
      pricingMode: 'manual',
    });
    assert.equal(parsedOptions.layoutMode, 'grid');
    assert.equal(parsedOptions.currency, 'USD');
    assert.equal(parsedOptions.exchangeRate, 32.5);
    assert.equal(parsedOptions.showOnlyStep, 2);
    assert.equal(parsedOptions.pricingMode, 'manual');
    assert.equal(parsedOptions.showImage, DEFAULT_PRODUCT_CATALOG_OPTIONS.showImage);

    const parsedOverrides = parseCatalogManualOverridesSnapshot({
      THB: { 'prod-1': { 'var-1': { exportPrice: 60 } } },
      USD: { 'prod-1': { 'var-1': { exportPrice: 2.1, stepPrices: { 0: 1.95 } } } },
    });
    assert.equal(parsedOverrides.THB['prod-1']['var-1'].exportPrice, 60);
    assert.equal(parsedOverrides.USD['prod-1']['var-1'].stepPrices?.[0], 1.95);

    // Build frozen snapshot in USD with FX 32.5 and step tiers
    const snapshotItems = buildCatalogHistoryItemsSnapshot({
      products: [sampleProduct],
      detailsCache: {
        'prod-1': {
          id: 'prod-1',
          name: sampleProduct.name,
          brand: sampleProduct.brand,
          category: sampleProduct.category,
          description: sampleProduct.description,
          websiteUrl: sampleProduct.websiteUrl,
          status: ProductStatus.AVAILABLE,
          starRating: 4,
          hsCode: sampleProduct.hsCode,
          cartonDimension: sampleProduct.cartonDimension,
          cartonWidth: null,
          cartonLength: null,
          cartonHeight: null,
          cbm: sampleProduct.cbm,
          cartonQuantity: sampleProduct.cartonQuantity,
          cartonGrossWeight: 12.5,
          remark: null,
          createdAt: sampleProduct.createdAt,
          updatedAt: sampleProduct.updatedAt,
          variants: [
            {
              id: 'var-1',
              productId: 'prod-1',
              sku: 'SKU-1',
              fullName: 'Carebeau Milky 3%',
              thaiName: null,
              formula: '3% Concentrate',
              imageUrl: null,
              price: 65,
              productCost: 30,
              priceCondition: JSON.stringify([
                { minQuantity: 10, maxQuantity: 19, discountPercent: 5 },
                { minQuantity: 20, maxQuantity: null, discountPercent: 10 },
              ]),
              netWeight: 1,
              cartonGrossWeight: 12.5,
              status: ProductStatus.AVAILABLE,
              isDefault: true,
              order: 0,
              customPrices: [],
            },
          ],
        },
      },
      options: {
        ...DEFAULT_PRODUCT_CATALOG_OPTIONS,
        currency: 'USD',
        exchangeRate: 32.5,
        pricingMode: 'auto',
      },
      activeManualOverrides: {},
    });

    assert.equal(snapshotItems.length, 1);
    assert.equal(snapshotItems[0].baseExportPrice, 2);
    assert.equal(snapshotItems[0].finalExportPrice, 2);
    assert.equal(snapshotItems[0].stepTiers.length, 2);
    assert.equal(snapshotItems[0].stepTiers[0].price, 1.9);
    assert.equal(snapshotItems[0].stepTiers[1].price, 1.8);
    assert.equal(snapshotItems[0].csvVariants.length, 1);
    assert.equal(snapshotItems[0].csvVariants[0].finalExportPrice, 2);

    // History list ordering (newest savedAt first) and smart search across name, currency, product
    const list: ProductCatalogHistoryListItemDTO[] = [
      {
        id: 'cat-old',
        name: 'Domestic Price List',
        currency: 'THB',
        exchangeRate: 34,
        layoutMode: 'list',
        pricingMode: 'auto',
        itemCount: 5,
        previewProductNames: ['Body Salt Scrub'],
        creatorId: 'u1',
        creatorName: 'Light',
        creatorImage: null,
        savedAt: '2026-12-01T08:00:00.000Z',
        createdAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T08:00:00.000Z',
      },
      {
        id: 'cat-new',
        name: 'Middle East Export 2026',
        currency: 'USD',
        exchangeRate: 32.5,
        layoutMode: 'grid',
        pricingMode: 'manual',
        itemCount: 12,
        previewProductNames: ['Carebeau Milky Developer Cream'],
        creatorId: 'u1',
        creatorName: 'Light',
        creatorImage: null,
        savedAt: '2026-12-08T09:05:00.000Z',
        createdAt: '2026-12-08T09:05:00.000Z',
        updatedAt: '2026-12-08T09:05:00.000Z',
      },
    ];

    const sortedAll = filterCatalogHistoryItems(list, '');
    assert.deepEqual(
      sortedAll.map((c) => c.id),
      ['cat-new', 'cat-old']
    );
    assert.deepEqual(
      filterCatalogHistoryItems(list, 'middle east').map((c) => c.id),
      ['cat-new']
    );
    assert.deepEqual(
      filterCatalogHistoryItems(list, 'salt scrub').map((c) => c.id),
      ['cat-old']
    );
    assert.deepEqual(
      filterCatalogHistoryItems(list, 'USD').map((c) => c.id),
      ['cat-new']
    );
  });

  it('enforces flat zero-shadow UI, English labels, and RBAC for Product Catalog History components & actions', () => {
    const uiFiles = [
      '../../components/product/CatalogHistorySidebar.tsx',
      '../../components/product/CatalogHistoryActionBar.tsx',
      '../../components/product/CatalogSaveModal.tsx',
      '../../components/product/CatalogHistoryDocumentPreview.tsx',
    ];
    for (const rel of uiFiles) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      assert.doesNotMatch(
        src,
        /\bshadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)\b/,
        `Expected zero Tailwind shadows in ${rel}`
      );
      assert.doesNotMatch(src, /<select\b/, `Expected no native <select> in ${rel}`);
      assert.doesNotMatch(
        src,
        /[\u0E01-\u0E3A\u0E40-\u0E5B]/,
        `Expected English-only UI prose in ${rel}`
      );
    }

    const actionsSrc = readFileSync(
      new URL('../actions/catalog-history.ts', import.meta.url),
      'utf8'
    );
    assert.match(actionsSrc, /requireAnyMenuPermission/);
    assert.match(actionsSrc, /session\.user\.role === "ADMIN"/);
    assert.match(actionsSrc, /session\.user\.role === "MANAGEMENT"/);
    assert.match(actionsSrc, /export async function createProductCatalogHistory/);
    assert.match(actionsSrc, /export async function updateProductCatalogHistory/);
    assert.match(actionsSrc, /export async function deleteProductCatalogHistory/);

    const printModalSrc = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );
    assert.match(printModalSrc, /CatalogHistorySidebar/);
    assert.match(printModalSrc, /CatalogHistoryActionBar/);
    assert.match(printModalSrc, /CatalogSaveModal/);
    assert.match(printModalSrc, /CatalogHistoryDocumentPreview/);
    assert.match(printModalSrc, /Save Catalog/);
    assert.match(printModalSrc, /Catalog History/);
  });

  it('loads unfiltered ON+OFF master products in Catalog & Quotation pickers and prevents blank PDF print pages', () => {
    const printModalSrc = readFileSync(
      new URL('../../components/product/ProductCatalogPrintModal.tsx', import.meta.url),
      'utf8'
    );
    const composerSrc = readFileSync(
      new URL('../../components/quotation/useFormalQuotationComposer.ts', import.meta.url),
      'utf8'
    );
    const pickerSrc = readFileSync(
      new URL('../../components/quotation/QuotationFgProductPicker.tsx', import.meta.url),
      'utf8'
    );
    const previewModalSrc = readFileSync(
      new URL('../../components/quotation/QuotationPreviewModal.tsx', import.meta.url),
      'utf8'
    );

    // 1. Both pickers fetch full unfiltered ON + OFF products regardless of /product table filters
    assert.match(printModalSrc, /getProductsWithFilters\(\{\s*status:\s*"ALL",\s*pageSize:\s*1000\s*\}\)/);
    assert.match(composerSrc, /getProductsWithFilters\(\{\s*status:\s*"ALL",\s*pageSize:\s*1000\s*\}\)/);
    assert.match(pickerSrc, /useState<"ALL" \| "ON" \| "OFF">\("ALL"\)/);
    assert.match(pickerSrc, /p\.status === "UNAVAILABLE"/);
    assert.match(pickerSrc, /aria-label="Product status filter"/);
    assert.match(pickerSrc, /OFF/);

    // 2. Print stylesheets collapse underlying page siblings with display: none (never visibility: hidden ghost height)
    assert.match(
      printModalSrc,
      /body > \*:not\(#catalog-print-overlay\):not\(:has\(#catalog-print-overlay\)\)\s*\{\s*display:\s*none !important;/
    );
    assert.doesNotMatch(printModalSrc, /body \*\s*\{\s*visibility:\s*hidden !important;/);
    assert.doesNotMatch(printModalSrc, /height:\s*274mm !important;/);

    assert.match(
      previewModalSrc,
      /body > \*:not\(#quotation-preview-overlay\):not\(:has\(#quotation-preview-overlay\)\)\s*\{\s*display:\s*none !important;/
    );
    assert.doesNotMatch(previewModalSrc, /body \*\s*\{\s*visibility:\s*hidden !important;/);
  });
});

