import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPrismaTokenSearchWhere,
  filterAndRankBySmartSearch,
  matchesSmartSearch,
  prepareSmartSearchQuery,
  scoreSmartSearch,
  tokenizeSearchQuery,
} from "./smart-search";

test("matches non-contiguous multi-token product queries like 'carebeau 700'", () => {
  const fields = ["Carebeau Spa Lightening Salt (700g)", "Carebeau", "Body Scrub"];
  assert.equal(matchesSmartSearch(fields, "carebeau 700"), true);
  assert.equal(matchesSmartSearch(fields, "700 carebeau"), true);
  assert.equal(matchesSmartSearch(fields, "salt 700 carebeau"), true);
  assert.equal(matchesSmartSearch(fields, "carebeau 500"), false);
});

test("matches cross-field queries (brand/name + formula/category/HS-Code)", () => {
  const fields = [
    "Beauty Nature By Carebeau Body Salt Scrub (700g)",
    "Carebeau",
    "Body Scrub",
    "3401.11.50",
    "Coconut",
    "Char Coal",
    "Coffee",
  ];
  assert.equal(matchesSmartSearch(fields, "carebeau coconut"), true);
  assert.equal(matchesSmartSearch(fields, "coconut 700"), true);
  assert.equal(matchesSmartSearch(fields, "scrub 34011150"), true);
  assert.equal(matchesSmartSearch(fields, "carebeau lavender"), false);
});

test("normalizes punctuation, brackets, hyphens, and unit spacing", () => {
  assert.equal(
    matchesSmartSearch(["Homm Goat Milk Body Shower Cream (200 g)"], "homm 200g"),
    true
  );
  assert.equal(
    matchesSmartSearch(["Carebeau Spa Lightening Salt (700g)"], "carebeau (700g)"),
    true
  );
  assert.equal(
    matchesSmartSearch(["QT112026-001", "May Exports"], "qt112026001"),
    true
  );
  assert.equal(
    matchesSmartSearch(["+66 81-234-5678", "Somchai"], "0812345678"),
    false
  );
  assert.equal(
    matchesSmartSearch(["+66 81-234-5678", "Somchai"], "812345678"),
    true
  );
  assert.equal(
    matchesSmartSearch(["081-234-5678", "Somchai"], "0812345678"),
    true
  );
});

test("supports safe typo tolerance on >=5-letter words without fuzzing numeric sizes", () => {
  const fields = ["Carebeau Spa Lightening Salt (700g)", "Carebeau"];
  // 1 deletion & transposition
  assert.equal(matchesSmartSearch(fields, "carebeu 700"), true);
  assert.equal(matchesSmartSearch(fields, "carebaeu 700"), true);
  assert.equal(matchesSmartSearch(fields, "lightining 700"), true);

  // Numeric tokens must remain strict so pack sizes never false-match
  assert.equal(matchesSmartSearch(fields, "carebeau 500"), false);
  assert.equal(matchesSmartSearch(fields, "carebeau 750"), false);
  assert.equal(matchesSmartSearch(fields, "carebeau 701"), false);
});

test("supports mixed Thai and English queries", () => {
  const fields = ["ผลิตน้ำมันนวด 8 สูตร", "Yinli", "Order 10/26"];
  assert.equal(matchesSmartSearch(fields, "น้ำมันนวด yinli"), true);
  assert.equal(matchesSmartSearch(fields, "yinli 8"), true);
  assert.equal(matchesSmartSearch(fields, "น้ำมันนวด 10/26"), true);
  assert.equal(matchesSmartSearch(fields, "น้ำมันนวด 999"), false);
});

test("ranks exact and primary matches above secondary and typo matches", () => {
  const catalog = [
    {
      id: "secondary-formula",
      name: "Deya Body Scrub (700g)",
      brand: "Deya",
      formulas: ["Carebeau Blend"],
    },
    {
      id: "typo-only",
      name: "Carebau Hair Treatment (700g)",
      brand: "Carebau",
      formulas: ["Classic"],
    },
    {
      id: "primary-exact",
      name: "Carebeau Spa Lightening Salt (700g)",
      brand: "Carebeau",
      formulas: ["Papaya"],
    },
  ];

  const ranked = filterAndRankBySmartSearch(catalog, "carebeau 700", (item) => ({
    primary: [item.name],
    secondary: [item.brand, ...item.formulas],
  }));

  assert.deepEqual(
    ranked.map((r) => r.id),
    ["primary-exact", "secondary-formula", "typo-only"]
  );
  assert.ok(
    scoreSmartSearch(["Carebeau Spa Lightening Salt (700g)"], [], "carebeau 700") >
      scoreSmartSearch(["Deya Body Scrub (700g)"], ["Carebeau"], "carebeau 700")
  );
});

test("caps tokens at 8 and deduplicates repeated words", () => {
  const tokens = tokenizeSearchQuery(
    "carebeau CAREBEAU a b c d e f g h i j"
  );
  assert.equal(tokens.length, 8);
  assert.equal(tokens[0], "carebeau");
});

test("buildPrismaTokenSearchWhere returns flat OR for 1 token and AND-of-ORs for multi-token", () => {
  const single = buildPrismaTokenSearchWhere("YUI", (token) => [
    { topic: { contains: token, mode: "insensitive" as const } },
  ]);
  assert.deepEqual(single, {
    OR: [{ topic: { contains: "YUI", mode: "insensitive" } }],
  });

  const multi = buildPrismaTokenSearchWhere("carebeau 700", (token) => [
    { name: { contains: token, mode: "insensitive" as const } },
    { brand: { contains: token, mode: "insensitive" as const } },
  ]);
  assert.deepEqual(multi, {
    AND: [
      {
        OR: [
          { name: { contains: "carebeau", mode: "insensitive" } },
          { brand: { contains: "carebeau", mode: "insensitive" } },
        ],
      },
      {
        OR: [
          { name: { contains: "700", mode: "insensitive" } },
          { brand: { contains: "700", mode: "insensitive" } },
        ],
      },
    ],
  });

  assert.equal(buildPrismaTokenSearchWhere("   ", () => []), null);
});

test("performance benchmark: filters & ranks 500 products in < 15ms", () => {
  const products = Array.from({ length: 500 }, (_, i) => ({
    id: `prod-${i}`,
    name:
      i % 10 === 0
        ? `Carebeau Spa Lightening Salt (${i === 0 ? 700 : 250 + i}g)`
        : `Deya Hair Treatment Keratin Formula ${i} (${i % 5 === 0 ? 700 : 500}ml)`,
    brand: i % 10 === 0 ? "Carebeau" : "Deya",
    category: i % 2 === 0 ? "Body Scrub" : "Hair Treatment",
    hsCode: `3401.11.${String(i % 99).padStart(2, "0")}`,
    formulas: ["Coconut", "Char Coal", "Coffee", "Aloe Vera", "Papaya"],
  }));

  // Warm up V8 JIT once
  prepareSmartSearchQuery("carebeau 700");
  filterAndRankBySmartSearch(products, "carebeau 700", (p) => ({
    primary: [p.name],
    secondary: [p.brand, p.category, p.hsCode, ...p.formulas],
  }));

  const iterations = 20;
  const start = performance.now();
  let matchedCount = 0;
  for (let run = 0; run < iterations; run++) {
    const res = filterAndRankBySmartSearch(products, "carebeau 700", (p) => ({
      primary: [p.name],
      secondary: [p.brand, p.category, p.hsCode, ...p.formulas],
    }));
    matchedCount = res.length;
  }
  const avgMs = (performance.now() - start) / iterations;
  console.log(
    `[SmartSearch Benchmark] 500 products ("carebeau 700"): ${avgMs.toFixed(3)} ms/run (matched=${matchedCount})`
  );
  assert.ok(matchedCount >= 1);
  assert.ok(avgMs < 15, `Expected avg filter+rank < 15ms, got ${avgMs.toFixed(3)}ms`);
});
