import test from "node:test";
import assert from "node:assert/strict";
import {
  checkCoreNoServerOnly,
  checkGeminiModelAllowlist,
  checkGlobalZeroShadows,
  checkLineCountRatchet,
  checkNoDeadTailwindAnimate,
  checkNoNonStandardOverlaySize,
  checkNoRawOverlayShell,
  checkNoRevalidatePipeline,
  checkNoV1LeadInPlanApi,
  checkPlanEnglishOnly,
  checkPlanZeroShadows,
  checkUseEffectHotspot,
  GOD_FILE_LINE_CEILINGS,
  GRANDFATHERED_MID_FILE_MAX_LINES,
  MAX_SRC_CONSOLE_LOG_RATCHET,
  NEW_SRC_FILE_MAX_LINES,
  runRepoGuards,
  USE_EFFECT_HOTSPOT_CEILINGS,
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

  // 6. Gemini model ID typo must fail, approved models pass
  assert.equal(
    checkGeminiModelAllowlist("src/lib/plan/scanner.ts", `const modelUsed = "gemini-3.5-flash-lite";`).length,
    1
  );
  assert.equal(
    checkGeminiModelAllowlist("src/lib/plan/scanner.ts", `const modelUsed = "gemini-2.5-flash-lite";`).length,
    0
  );

  // 7. God-file ratchet ceiling, mid-file promotion cap, and repo-wide new-file size cap must fail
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
    checkLineCountRatchet("src/components/pipeline/BrandNewWidget.tsx", NEW_SRC_FILE_MAX_LINES + 1).length,
    1
  );
  assert.equal(
    checkLineCountRatchet("src/components/pipeline/BrandNewWidget.tsx", 300).length,
    0
  );
  assert.equal(
    checkLineCountRatchet("src/lib/gmail/account-gmail.ts", GRANDFATHERED_MID_FILE_MAX_LINES + 1).length,
    1
  );

  // 8. useEffect hotspot ceiling must fail when exceeded
  const kanbanEffectMax = USE_EFFECT_HOTSPOT_CEILINGS["src/components/pipeline/KanbanBoard.tsx"];
  assert.equal(
    checkUseEffectHotspot("src/components/pipeline/KanbanBoard.tsx", kanbanEffectMax + 1).length,
    1
  );
  assert.equal(
    checkUseEffectHotspot("src/components/pipeline/KanbanBoard.tsx", kanbanEffectMax).length,
    0
  );

  // 9. Canonical UI overlay, global zero-shadow & dead animate-in guards
  assert.equal(
    checkNoRawOverlayShell(
      "src/components/pipeline/NewCustomModal.tsx",
      `<div className="fixed inset-0 z-50 bg-black/60" role="dialog">`
    ).length,
    1
  );
  assert.equal(
    checkNoRawOverlayShell(
      "src/components/ui/overlays/ModalShell.tsx",
      `<div className="fixed inset-0 z-[150]" role="dialog">`
    ).length,
    0
  );
  assert.equal(
    checkNoRawOverlayShell(
      "src/components/calendar/CalendarDayItemsPopover.tsx",
      `if (el.closest('[role="dialog"]')) return;`
    ).length,
    0
  );
  assert.equal(
    checkGlobalZeroShadows(
      "src/components/pipeline/NewCustomModal.tsx",
      `<div className="rounded-2xl shadow-2xl border border-[#3A3B3C]">`
    ).length,
    1
  );
  assert.equal(
    checkNoDeadTailwindAnimate(
      "src/components/pipeline/NewCustomModal.tsx",
      `<div className="animate-in fade-in zoom-in-95 duration-200">`
    ).length,
    1
  );

  // 10. Strict 2-size Drawer & Modal width standard guard (including arrow-function props before size)
  assert.equal(
    checkNoNonStandardOverlaySize(
      "src/components/pipeline/RandomModal.tsx",
      `<ModalShell isOpen={true} onClose={() => setOpen(false)} size="workspace">`
    ).length,
    1
  );
  assert.equal(
    checkNoNonStandardOverlaySize(
      "src/components/product/ProductLogisticsModal.tsx",
      `<ModalShell isOpen={true} onClose={fn} size="workspace">`
    ).length,
    0
  );
  assert.equal(
    checkNoNonStandardOverlaySize(
      "src/components/pipeline/RandomModal.tsx",
      `<ModalShell isOpen={true} onClose={fn} size="default" surfaceClassName="max-w-5xl">`
    ).length,
    1
  );
  assert.equal(
    checkNoNonStandardOverlaySize(
      "src/components/pipeline/RandomDrawer.tsx",
      `<SlideOverPanel isOpen={true} onClose={fn} widthClass="w-[520px]">`
    ).length,
    1
  );
});

test("verify-repo-guards: live repository passes ALL guards today", () => {
  const res = runRepoGuards(process.cwd());
  assert.equal(res.ok, true, `Unexpected guard failures:\n${res.failures.join("\n")}`);
  assert.equal(res.metrics.godFilesRatcheted >= 54, true);
  assert.equal(MAX_SRC_CONSOLE_LOG_RATCHET, 0);
  assert.equal(res.metrics.srcConsoleLogCount, 0);
});
