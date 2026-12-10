import test from "node:test";
import assert from "node:assert/strict";
import {
  checkCoreNoServerOnly,
  checkLineCountRatchet,
  checkNoRevalidatePipeline,
  checkNoV1LeadInPlanApi,
  checkPlanEnglishOnly,
  checkPlanZeroShadows,
  GOD_FILE_LINE_CEILINGS,
  NEW_PLAN_FILE_MAX_LINES,
  runRepoGuards,
} from "./verify-repo-guards.mjs";

test("verify-repo-guards: proves every guard FAILS on real past mistake patterns", () => {
  // 1. Shadow leak in /plan UI must fail
  assert.equal(
    checkPlanZeroShadows("src/components/plan/Foo.tsx", `<div className="rounded-xl shadow-lg">`).length,
    1
  );
  assert.equal(
    checkPlanZeroShadows("src/components/plan/Foo.tsx", `<div className="rounded-xl border border-[#4E4F50]">`).length,
    0
  );

  // 2. Thai UI text in /plan must fail, while Thai Baht symbol (฿) is allowed
  assert.equal(
    checkPlanEnglishOnly("src/components/plan/Foo.tsx", `<span>ราคาส่งออก ฿1,200</span>`).length,
    1
  );
  assert.equal(
    checkPlanEnglishOnly("src/components/plan/Foo.tsx", `<span>TH Export ฿5.65B (+32.8%)</span>`).length,
    0
  );

  // 3. server-only import inside src/lib/plan/core/* must fail
  assert.equal(
    checkCoreNoServerOnly("src/lib/plan/core/bad.ts", `import "server-only";\nexport const x = 1;`).length,
    1
  );
  assert.equal(
    checkCoreNoServerOnly("src/lib/plan/core/good.ts", `import type { PrismaClient } from "@prisma/client";`).length,
    0
  );

  // 4. revalidatePath('/pipeline') in Server Actions must fail
  assert.equal(
    checkNoRevalidatePipeline("src/lib/actions/deal.ts", `revalidatePath("/pipeline");`).length,
    1
  );
  assert.equal(
    checkNoRevalidatePipeline("src/lib/actions/deal.ts", `revalidatePath('/pipeline');`).length,
    1
  );
  assert.equal(
    checkNoRevalidatePipeline("src/lib/actions/deal.ts", `revalidatePath("/product");`).length,
    0
  );

  // 5. Legacy v1 ExportImporterLead inside /plan API route must fail
  assert.equal(
    checkNoV1LeadInPlanApi("src/app/api/plan/importers/route.ts", `await prisma.exportImporterLead.findMany()`).length,
    1
  );
  assert.equal(
    checkNoV1LeadInPlanApi("src/app/api/plan/importers/route.ts", `await prisma.exportEntity.findMany()`).length,
    0
  );

  // 6. God-file ratchet ceiling & new /plan file size cap must fail when exceeded
  const editDealCeiling = GOD_FILE_LINE_CEILINGS["src/components/pipeline/EditDealPanel.tsx"];
  assert.equal(
    checkLineCountRatchet("src/components/pipeline/EditDealPanel.tsx", editDealCeiling + 1).length,
    1
  );
  assert.equal(
    checkLineCountRatchet("src/components/pipeline/EditDealPanel.tsx", editDealCeiling).length,
    0
  );
  assert.equal(
    checkLineCountRatchet("src/components/plan/BrandNewWidget.tsx", NEW_PLAN_FILE_MAX_LINES + 1).length,
    1
  );
  assert.equal(
    checkLineCountRatchet("src/components/plan/BrandNewWidget.tsx", 300).length,
    0
  );
});

test("verify-repo-guards: live repository passes ALL guards today", () => {
  const res = runRepoGuards(process.cwd());
  assert.equal(res.ok, true, `Unexpected guard failures:\n${res.failures.join("\n")}`);
});
