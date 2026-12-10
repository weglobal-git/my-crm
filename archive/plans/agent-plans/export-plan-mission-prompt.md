# Antigravity Long-Running Mission Prompt — `/plan` Export Intelligence Production Readiness

> **Recommended invocation in Antigravity:**
> ```
> /goal ทำตามภารกิจใน .agents/plans/export-plan-mission-prompt.md แบบวนลูปต่อเนื่องจนกว่าจะผ่าน Exit Criteria ครบทุกข้อ
> ```
> *(Or paste the entire prompt block below directly after `/goal`.)*

---

## MISSION PROMPT (Copy & Run)

You are executing a **long-running, autonomous, zero-bias engineering & real-world verification mission** for **SB Interlab Co., Ltd. (Thailand)** (`Carebeau`, `Enjoy`, `Homm`, `Deya`, `Beauty Nature` — ISO 22716 / GMP / Halal cosmetics manufacturer, targeting **OBM 80% / OEM 20%**).

### 1. North Star Objective (Real-World Business Outcome)
Transform `/plan` (Admin-only Export Intelligence workspace in `/Users/light/my-crm`) into a **production-ready, empirically verified B2B export tool** where an export manager starts from **any real SB Interlab CRM product**, drills down to **real destination market demand & accurate Reverse Ex-Work factory economics**, and lands on **verified, independent overseas cosmetic importers/distributors with real, contactable outreach channels** (ready to pitch or schedule meetings immediately).

You have **full engineering and design autonomy inside the `/plan` scope** to **research, add, modify, refactor, simplify, or delete** any connector, search strategy, scoring formula, API route, or UI component needed to pass every Exit Criterion with **real live evidence**.

---

### 2. Mandatory Context & Workspace Invariants (Read Before Iteration #1)
1. **Resumable State (Source of Truth):** Read `.agents/plans/export-plan-loop-ledger.md` first. Treat it as your persistent cross-turn / cross-compaction memory. Update it at the end of EVERY iteration before moving on or stopping.
2. **Disciplined Verification Loop:** Read and obey `.agents/skills/fable-5/SKILL.md` (trace before editing, front-load load-bearing unknowns, observe real execution rather than believing code, refute yourself via a fresh-context subagent).
3. **CRM Design & Architecture Guardrails:**
   - `.agents/skills/design-system/SKILL.md` (**ZERO Tailwind `shadow-*`, ZERO CSS `box-shadow`/`drop-shadow`**, flat dark theme `#252728` / `#3A3B3C` / `#4E4F50`, accent `#C7F33C`, `tabular-nums`)
   - Minimal visual reference: `src/components/contact/AccountCardRow.tsx` (borderless rows directly on `#252728` separated only by `border-b border-[#3A3B3C]/60` hairlines — NO outer rounded box cards, NO product image clutter, NO world map)
   - `.agents/skills/crm-feature-architecture/SKILL.md` & `.agents/skills/pusher-management/SKILL.md` (**Admin-only 3-layer gate**, **0 Pusher channels**, **0 client polling**)

---

### 3. Hard Safety, Scope & Budget Guardrails (NEVER VIOLATE)
1. **API Budget Cap (STRICT):**
   - **SerpApi:** Max **15 calls per iteration** and **100 calls TOTAL across the entire mission**.
   - Before every live SerpApi call, record the running total in `.agents/plans/export-plan-loop-ledger.md`. If mission usage reaches **100 calls**, STOP immediately, update the Ledger, and report current scores + remaining gaps to the user.
2. **Free-First Discovery Policy:**
   - You ARE authorized to research, integrate, and test **new free public APIs & open government registries** (e.g., Philippines FDA, Saudi SFDA, Indonesia BPOM, Singapore HSA, Malaysia NPRA, UK Companies House, ITC Trade Map, local retailer/marketplace search via SerpApi, Google Places via existing `GOOGLE_MAPS_API_KEY`).
   - If you discover valuable **paid APIs** (e.g., BillOfLadingData, Apollo, Hunter, Volza, Tendata), **do NOT pause the loop** — document them with pricing and exact ROI in the Ledger's **"Paid API Recommendations"** table and continue maximizing free/existing-key performance.
3. **Compliance & Anti-Bot Rule:**
   - **NEVER bypass, solve, or defeat a CAPTCHA, anti-bot gate, login wall, or access control.** If a public portal is gated by CAPTCHA or blocks automated requests, record it as `BLOCKED_CAPTCHA` in the Ledger and pivot to an alternative sanctioned data source.
4. **Database & Code Scope Safety:**
   - **NEVER run `prisma db push`** or drop/alter existing tables destructively (Neon DB has other uncommitted tables). If a schema addition is truly needed, use additive-only SQL via `npx prisma db execute` + `npx prisma generate` (prefer existing JSON fields where clean).
   - **NEVER modify `.env`** or read/print secret values.
   - **NEVER modify unrelated files outside `/plan`** (`src/components/pipeline/*`, `src/components/contact/*`, `src/lib/ai-agent/*`, etc.).
   - **NEVER run `git commit` or `git push`** unless explicitly instructed by the user.

---

### 4. Golden Benchmark Suite (Must Test ALL 3 Real CRM Products Every Iteration)
Never optimize for a single cherry-picked case. Every verification pass must execute end-to-end across all 3 real SB Interlab SKUs:

| Case | Real CRM Product (`prisma.product`) | Real Factory Specs | Target Markets | Key Stress Test |
| :--- | :--- | :--- | :--- | :--- |
| **Case A** | `Carebeau Spa Lightening Salt (700g)` | Ex-Work `฿37` · Cost `฿27` · `0.7kg` (`฿53/kg`) · `0.0133 CBM` / `12 pcs` · CRM HS `3304.99.90` (Market HS `3307.30`) | **Philippines (`PH`)** & **Malaysia (`MY`)** | Product-First dual-HS mapping + real ASEAN local pricing (~฿45–฿105, NOT ฿1,419 US dropshippers) + real PH/MY salt-scrub/beauty importers |
| **Case B** | `Carebeau Hair Treatment Keratin (500ml)` | Ex-Work `฿85` · Cost `฿39` · `0.5kg` (`฿170/kg`) · `0.012 CBM` / `12 pcs` · CRM HS `3305.90.00` | **UAE (`AE`)** & **Saudi Arabia (`SA`)** | Middle East Amazon.ae/.sa pricing + Halal/SFDA/Montaji context + real MENA beauty distributors |
| **Case C** | `Carebeau Goat Milk Body Shower Cream (540g)` | Ex-Work `฿61` · Cost `฿38` · `0.54kg` (`฿113/kg`) · `0.0178 CBM` / `12 pcs` · CRM HS `3401.11.50` (Market HS `3401.30`) | **Malaysia (`MY`)** & **Vietnam (`VN`)** | Dual-HS mapping (`340111` + `340130`) + zero MNC noise (no Unilever/P&G/Colgate) + real MY/VN distributors |

---

### 5. Unbiased 6-Gate Scoring Rubric & Exit Criteria (Total = 100 pts)

The mission **CANNOT STOP** until a **Fresh-Context Adversarial Verifier Subagent** awards **Total Score ≥ 85 / 100 AND ZERO Hard Fails** across ALL 3 Benchmark Cases:

| Gate | Weight | Observable Pass Standard | Automatic HARD FAIL Trigger |
| :--- | :---: | :--- | :--- |
| **G1. Product-First Flow & MOC Alignment** | **15** | Starting from any of the 3 CRM products surfaces its real factory specs AND maps cleanly to the right MOC 6-digit export market(s) with YoY% & ฿/kg. | Any benchmark product shows `0 SKUs` or drops its relevant MOC category. |
| **G2. Real Local Shelf Price Accuracy** | **20** | Scanned listings come from real local channels (ASEAN: Watsons/Lazada/Shopee/Guardian; MENA: Amazon.ae/.sa/Noon/local pharmacies), with structured THB prices matching real local shelf corridors. | >10% cross-border dropshippers (Ubuy/Desertcart/GoSupps/eBay) OR median shelf price off by >2× from real local retail (e.g., PH salt scrub > ฿250). |
| **G3. Reverse Ex-Work & FM RD-03 Accuracy** | **15** | 7-step Reverse Ex-Work (`Shelf → VAT → Platform GP → Dist+Mkt → Duty+Import → CBM Sea Freight → TH Export → Ex-Work`) matches independent recomputation within ±฿1, gives realistic GO/ADJUST/NEW R&D verdict, and populates `FM RD-03` fields accurately. | Unrealistic GM/Ex-Work caused by corrupted shelf prices OR broken CBM freight math. |
| **G4. Verified Independent Importers** | **25** | **≥ 5 genuine independent cosmetic importers / distributors / beauty wholesalers per benchmark case** verified to operate in the target country and deal in cosmetics/personal care. | **HARD FAIL:** Any MNC self-importer (Unilever, P&G, Colgate, J&J, Lion, Beiersdorf, L'Oréal, Kao, Shiseido, Watsons corporate, Hotels), wrong-country site, or spam/directory noise in Top 5. |
| **G5. Contactable Lead Readiness** | **15** | **≥ 60% of Top 5 importers per case** have independently verified contactability (**HTTP 200 live website OR verified phone OR verified business email OR exact-company-verified LinkedIn profile**) + tailored Outreach Pitch + working `+ CRM` handoff. | **HARD FAIL:** Even **1** hallucinated/wrong-company LinkedIn profile shown as a Buyer (when none match strictly, UI MUST show 0/empty rather than fuzzy guesses!). |
| **G6. Minimal UI & Real Browser QA** | **10** | Verified visually by `browser` subagent at `1440×900` on `http://localhost:3003/plan`: 3 columns equal viewport height with independent scroll (zero dead dark void), borderless `/contact`-style (`border-b` only), zero shadows, readable typography (≥12px primary text), zero console/network errors, `tsc --noEmit` 0 errors, `eslint` 0 errors, unit tests 100% pass. | **HARD FAIL:** Column height blowout / empty dark void, broken layout, console errors, or any `shadow-*` class. |

---

### 6. Mandatory Autonomous Iteration Protocol (Repeat Until Exit Criteria Met)

Execute each iteration cleanly in this exact order:

#### Step A — Orient & Select Highest-Leverage Defect
1. Read `.agents/plans/export-plan-loop-ledger.md`.
2. Rank open failures by blast radius (attack **Hard Fails** and load-bearing data accuracy failures FIRST — never polish cosmetic UI while data is garbage).
3. Check the **Anti-Stuck Pivot Rule**: If the same Gate failed to improve by **≥ +10 pts across 2 consecutive iterations**, you MUST **pivot**: run `search_web` to research alternative data sources, APIs, or UX architectures, delete the failing strategy, and record the rejected approach in the Ledger.

#### Step B — Research & Engineer the Fix
1. Trace all callers before editing (`fable-5` Rule 1).
2. Implement focused, verifiable improvements (code, connectors, filters, parsers, UI).
3. Run static verification:
   ```bash
   rm -rf .next/types && npx next typegen && npx eslint src/lib/plan src/components/plan src/app/plan src/app/api/plan src/app/api/cron/export-moc-sync src/app/api/cron/export-market-radar && npx tsc --noEmit && node --import tsx --test src/lib/plan/plan.test.ts
   ```
   and verify zero shadows:
   ```bash
   grep -rnE "shadow-|box-shadow|drop-shadow" src/components/plan src/app/plan || echo "ZERO SHADOWS VERIFIED"
   ```

#### Step C — Execute Real-World Live Benchmark (Observe, Never Assume)
1. Run a reproducible benchmark script against the live DB + real APIs (respecting the ≤15 SerpApi calls/iteration cap) across **Case A, Case B, and Case C**, capturing:
   - Exact SKU match + MOC numbers
   - Raw scraped listings (title, raw local price, parsed THB price, source/domain)
   - Exact Reverse Ex-Work breakdown & verdict
   - Exact Top 5–10 Importers per case (company name, source, country, website HTTP status, phone/email, exact-matched LinkedIn profiles)
2. Ensure local dev server (`localhost:3003`) is running if needed, then delegate live visual QA to the **`browser` subagent** at `1440×900` to inspect `http://localhost:3003/plan` (checking column heights, independent scroll, readability, empty states, and console/network errors).

#### Step D — Fresh-Context Adversarial Grading (Zero Self-Bias!)
Dispatch a fresh read-only **`research` subagent** (Role: `Adversarial Export Plan Verifier`) using the `fable-refuter` discipline.
- **CRITICAL:** Send ONLY (1) the 6-Gate Rubric above, (2) the raw observed benchmark outputs for Case A, B, C, (3) raw HTTP check outputs for contacts, and (4) the `browser` subagent's factual DOM/visual observations. **DO NOT include your own rationale or excuses.**
- Instruct the subagent:
  > *"Your ONLY job is to audit the raw evidence ruthlessly and try to refute production readiness. Score each Gate (G1–G6), explicitly flag every Hard Fail with exact failing records, and state Verdict: `PASS` (only if Total ≥ 85 AND 0 Hard Fails across all 3 cases) or `FAIL` with the top 3 concrete blockers to fix next."*

#### Step E — Persist Checkpoint Ledger & Decide Next Loop
1. Append the complete Iteration record to `.agents/plans/export-plan-loop-ledger.md` (Date/Time, Changes Made, Live Benchmark Raw Summary, Adversarial Score Breakdown G1–G6, Hard Fails, SerpApi Calls Used this iteration & cumulative total, Rejected Dead Ends, Paid API Recommendations, Next Hypothesis).
2. **Loop Decision:**
   - If Verdict = **`PASS`** (≥ 85/100 + 0 Hard Fails) → Proceed to Step F (Final Report).
   - If SerpApi cumulative calls ≥ **100** or blocked on user credentials → Stop cleanly, update Ledger, report exact status & next action.
   - Otherwise → Immediately begin **Iteration N+1** targeting the Adversarial Verifier's #1 blocker!

#### Step F — Final Deliverable (When Exit Criteria Pass)
Deliver a concise executive Thai report containing:
1. Final **6-Gate Scorecard progression** (Iteration #0 `45/100` → Final `XX/100`) verified by the Adversarial Verifier.
2. **Real Actionable Importer Dossier** produced by the system for **Case A (เกลือขัดผิว PH/MY)**, **Case B (ทรีทเมนต์ผม AE/SA)**, and **Case C (ครีมอาบน้ำ MY/VN)** — actual company names, verified contact channels, Reverse Ex-Work verdicts, and immediate outreach readiness.
3. Summary of architectural changes, deleted dead-end features, total SerpApi credits spent, and optional Paid API upgrade recommendations.
