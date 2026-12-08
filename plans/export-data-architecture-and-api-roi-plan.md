# SB Interlab — Long-Term Export Intelligence Database (Schema v2.1), Local Antigravity AI Automation & Multi-Source Governance Master Blueprint

> **Document Type:** Authoritative Database Blueprint (Prisma 6 / Neon PostgreSQL — Schema v2.1, 10 Lean Tables) + Local Antigravity Scheduled AI Automation (Google One Ultra) + Multi-Source Conflict Governance + API ROI Strategy  
> **Companion Plan:** [`plans/export-target-countries-master-plan.md`](./export-target-countries-master-plan.md)  
> **Core Principle:** **"Pay Once / Research Once → Store Permanently → Compound Forever — Zero Duplicates, Zero Hallucinations, Zero Double-Spend"**  
> **Version:** `v2.1 (Hardened Production Blueprint)` · **Updated:** 2026-12-07

---

## Executive Summary (สรุปสำหรับผู้บริหารและทีมเทคนิค)

ปัญหาหลักของระบบข้อมูลส่งออกแบบเช่าใช้รายเดือน (Trade SaaS) คือ **หยุดจ่าย = ข้อมูลหาย** และหากเก็บข้อมูลแบบตารางแบนเดิม (`ExportImporterLead`) ข้อมูลจาก อย. ต่างประเทศ, ใบตราส่งศุลกากร (B/L), ทะเบียนนิติบุคคลรัฐ, Google Places, Contact Enrichment และ AI Research จะแยกกันเป็นคนละแถว ซ้ำซ้อน เขียนทับกันเอง และเสี่ยงยิง API เสียเงินซ้ำ

ก่อนเริ่มลงมือสร้าง Database จริง ทีมได้ทำ Deep Audit โครงร่าง v2.0 (7 ตาราง) เทียบกับโค้ดจริงใน `prisma/schema.prisma`, `src/lib/prisma.ts`, `src/lib/plan/*`, `src/app/api/plan/importers/*`, `CountryDetailDrawer.tsx` และ `gemini.ts` แล้วปรับแกร่งเป็น **Schema v2.1 (10 Lean Tables)** ควบคู่กับสถาปัตยกรรม **Local Antigravity Scheduled Cron Automation** ที่รันบนเครื่อง Mac ของผู้ใช้ด้วยสิทธิ์ **Google One Ultra เดิม (`$0` ค่า AI API เพิ่มเติม)**

### สรุปผลการลดความเสี่ยงเชิงโครงสร้าง (v2.0 As-Is vs Hardened v2.1)

| มิติความเสี่ยง | หากสร้างตาม v2.0 เดิม (7 ตาราง) | หลังอัปเกรดเป็น Schema v2.1 (10 ตาราง) |
|---|---|---|
| **Day-1 Backfill / Ingestion Crash (`P2002` / Schema Mismatch)** | **95–100% แน่นอน** (`SG_HSA` ไม่มี `registrationNo`, `legacyLeadId @unique` พังเมื่อรวม N:1, `externalId=""` ชนกัน) | **<5%** (แก้ทุกจุดก่อนเริ่ม DB-1) |
| **Entity Duplication / False-Merge / Zombie Loops** | **90–95% แน่นอน** (ไม่มีตาราง Alias/Tombstone, Normalizer ตัดสระเวียดนาม/อักษรอาหรับ-ญี่ปุ่น-จีนพัง, ไม่บล็อก `shopee.*`/`salla.sa`) | **<10%** (เคสคลุมเครือแยกเข้า Review Queue) |
| **Trade / FDA Analytics Corruption (B/L นับซ้ำ 2x, Forwarder ปน, FDA ค้าง Active, Rollup เพี้ยน)** | **85–95% แน่นอน** (Cross-provider hash ไม่ตรง, ตัดตู้ Split-Container ทิ้ง, นับธนาคาร/Forwarder เป็น `PROVEN_BL`, เรียงวันที่แบบ `String`, บั๊ก `valueHits`) | **<5–10%** |
| **AI Poisoning & Field-Overwrite Regressions** | **80–90% สูงมาก** (AI เขียนลง Golden Master โดยไม่กักกัน, Last-Write-Wins ทับข้อมูลรัฐ/ทีมขาย, `@default(now())` บน Contact ที่ยังไม่ Verify) | **<5%** (5-Layer Gate + Quarantine + `lockedFields`) |
| **Paid API Double-Spend & Spend Ledger หาย** | **90%+ เมื่อ TTL หมด; 40–65% เมื่อยิงชนกัน** (`upsert` ทับยอดใช้จ่ายเก่า, ไม่มี `IN_FLIGHT` Lease, ลืม `endpointKey` ใน Unique Key) | **<2%** (แยก Cache Lease + Append-Only Spend Ledger) |

### จุดเด่นของสถาปัตยกรรม v2.1 + Local Antigravity Cron

1. **10 Lean Tables (Zero Bloat):** เพิ่มจาก 7 เป็น **10 ตารางพอดี** (เพิ่ม `ExportEntityAlias`, `ExportCountryBrandEntity` และแยก `ExportApiFetchLedger` เป็น `ExportApiCacheEntry` + `ExportApiUsageLog`) โดยไม่ต้องสร้างตารางคิว (Queue Table) ที่ 11 เพิ่ม
2. **Google One Ultra Local Antigravity Cron (`$0/เดือน`):** ใช้ 4 Local Schedule Sidecars (`"builtin": "schedule"`, `CRON_TZ=Asia/Bangkok`) บน Antigravity Desktop Mac ค้นหาผู้นำเข้าแบรนด์ไทย, ออดิทเว็บ SPA/JS ผ่าน `fetch-page` + `r.jina.ai` ฟรี, ตรวจช่องทางติดต่อสาธารณะ และซิงก์ อย./ทะเบียนรัฐฟรีอัตโนมัติ โดย **AI ไม่มีสิทธิ์เข้าถึง `.env`, `prisma` หรือฐานข้อมูลโดยตรง** — บังคับผ่าน Single-Chokepoint CLI (`scripts/export-agent-job.ts`) เท่านั้น
3. **งบประมาณปีแรกลดลง ~96%:** Stage 0 (`$0/เดือน` ด้วย Local Antigravity Cron + Gov Open APIs) + Stage 1 One-Time B/L Dump (`$100–$390` จ่ายครั้งเดียว) + Stage 2 Contact Blitz 1 เดือน (`$49–$65` ทางเลือก) = **รวมทั้งปี `~$149–$455` (~฿5,200–฿16,000)** เทียบกับ Trade SaaS รายปี `$4,500–$15,000/ปี` (~฿155,000–฿520,000) และข้อมูลเป็นทรัพย์สินถาวรบน Neon PostgreSQL ของ SB Interlab 100%

---

## Part 1: ผลสำรวจ API และแหล่งข้อมูลทั้งหมด (อัปเดต 2025–2026)

### 1.1 กลุ่ม อย. เครื่องสำอางต่างประเทศ (Foreign Cosmetic FDA) & ทะเบียนนิติบุคคลรัฐ

| ประเทศ | Share ไทย (Active 8) | หน่วยงาน อย. เครื่องสำอาง | Open API / Bulk CSV ฟรี? | ทะเบียนนิติบุคคลรัฐฟรี | กลยุทธ์ที่คุ้มและปลอดภัยที่สุด |
|---|---:|---|---|---|---|
| **Malaysia (`MY`)** | 5.64% | **NPRA** (`storage.data.gov.my`) | **✅ ฟรี (Daily CSV 245,000+ SKUs)** — *เชื่อมแล้ว* | SSM (จ่ายเงิน) | ซิงก์อัตโนมัติรายสัปดาห์ผ่าน `sync-gov` (ใช้ `csv-parse/sync` + กรองแบรนด์เฉพาะคอลัมน์ชื่อสินค้า + Expiry Sweep ผ่าน `lastSeenInSyncAt`) |
| **Singapore (`SG`)** | 2.51% | **HSA** (`data.gov.sg`) | **✅ ฟรี (REST API 4,064 Thai SKUs)** — *เชื่อมแล้ว* | **ACRA (`data.gov.sg`) ฟรี 1.5M บริษัท** (UEN + ที่อยู่ + SSIC) | ดึงครบทั้ง 4,064 Thai SKUs (ปลดล็อกขีดจำกัดเดิม 4 หน้า) โดยใช้ `recordKey = hsa:<hash>` (ไม่ติด `registrationNo` ว่าง) แล้วจับคู่ `SG_ACRA` ฟรี |
| **Indonesia (`ID`)** | 1.72% | **BPOM** (`cekbpom.pom.go.id`, `satudata.pom.go.id`) | **⚠️ กึ่งเปิด / WAF** (ห้าม Scrape ฝ่า WAF) | — | **ดีสุด:** B/L CSV อินโดฯ (เห็น CIF + ผู้นำเข้า + โรงงานไทย) + Local Antigravity Cron ค้นเว็บ/ข่าวสาธารณะ (`$0`) |
| **Philippines (`PH`)** | 9.87% | **PH FDA** (`verification.fda.gov.ph`) | **❌ เว็บค้นหา Interactive** (ไม่มี Open API/CSV; LTO เป็นระดับบริษัทไม่ใช่ SKU) | SEC (ปิด) | **ดีสุด:** B/L CSV ฟิลิปปินส์ + Local Antigravity Cron ค้น `imported by` / `LTO holder` จากเว็บทางการ (`$0`, เก็บ LTO ใน `ExportEntityAlias`) |
| **Vietnam (`VN`)** | 7.46% | **DAV / VNSW** (`vnsw.gov.vn`) | **❌ ระบบปิด B2G** (ต้องใช้ Token บริษัทเวียดนาม) | — | **ดีสุด:** **B/L CSV เวียดนาม** (ละเอียดที่สุดในอาเซียน เห็นโรงงานไทย-ผู้นำเข้าครบ 100%) + Local Antigravity Cron ออดิทเว็บ (`$0`) |
| **UAE (`AE`)** | 1.94% | **Dubai Municipality Montaji** | **❌ แอปเท่านั้น** (ไม่มี Public Importer API) | — | Google Places B2B + **Local Antigravity Cron** (`$0`) + Apollo/Hunter หาผู้จัดซื้อ |
| **Saudi Arabia (`SA`)** | 0.58% | **SFDA (eCosma / GHAD)** | **⚠️ เว็บ Interactive** (ไม่มี REST API) | — | Google Places B2B + **Local Antigravity Cron** (`$0`) + ตรวจ SFDA แบบ Manual เฉพาะดีลใหญ่ |
| **Japan (`JP`)** | 10.49% | **PMDA** | **❌ ไม่มี Open API รายชื่อผู้นำเข้า** | **NTA Corporate Number API (ฟรี)** | Google Places Tokyo/Osaka + **JP_NTA API ฟรี** ยืนยันเลขนิติบุคคล + Local Antigravity Cron (`$0`) |
| **Australia (`AU`)** | 8.90% | **AICIS** (`industrialchemicals.gov.au`) | **❌ ไม่มี Bulk CSV/API** | **ABR ABN Lookup API (ฟรี)** | Google Places Sydney/Melbourne + **AU_ABR API ฟรี** ยืนยัน ABN/GST Active + Local Antigravity Cron (`$0`) |
| **United Kingdom (`GB`)** | 2.06% | **UK SCPN** | **❌ ระบบปิด** (เฉพาะเจ้าหน้าที่รัฐ) | **Companies House API (ฟรี 100%, `SIC 46450`)** | ใส่คีย์ฟรี `UK_COMPANIES_HOUSE_API_KEY` → ซิงก์ผ่าน `sync-gov` อัตโนมัติ + Local Antigravity Cron ออดิทเว็บ |
| **Taiwan (`TW`)** | 1.34% | **TFDA** (`cos.fda.gov.tw`) | **❌ ติด CAPTCHA/Privacy** (ห้ามเจาะ/ข้าม CAPTCHA) | — | Google Places Taipei + **Local Antigravity Cron** ค้นตัวแทนแบรนด์ไทยใน Watsons/Poya TW (`$0`) |
| **United States (`US`)** | 1.86% | **US FDA MoCRA** (`openFDA` มีเฉพาะ Adverse Events) | **⚠️ MoCRA Facility Portal** (ไม่มี Product API) | — | **ImportYeti (ฟรี 100%)** ดูใบตราส่งเรือเข้าสหรัฐฯ จากโรงงานเครื่องสำอางไทยโดยตรง |
| **Nigeria (`NG`)** | 1.02% | **NAFDAC** | **❌ ไม่มี Open API** | — | B/L CSV แอฟริกา/ไนจีเรีย + Google Places Lagos + ฐานลูกค้า CRM เดิมของ SB (฿23.2M) |

---

### 1.2 กลุ่มใบตราส่งศุลกากร (Bill of Lading — B/L Trade Data APIs & Bulk CSV)

นี่คือ **"ขุมทรัพย์ตัวจริง 100%"** สำหรับประเทศที่ อย. ปิด (`VN`, `PH`, `ID`, `NG`, `US`, `IN`) เพราะเห็น **โรงงานคู่แข่งไทย (Exporter) → ผู้นำเข้าต่างประเทศ (Importer) → คำอธิบายสินค้า (`Body Scrub`, `Keratin Hair Mask`) → มูลค่า USD + น้ำหนัก KG**

| ผู้ให้บริการ | ประเทศเป้าหมายที่เก่ง | รูปแบบการดึงข้อมูล | ราคาจริง (2025–2026) | ความคุ้มค่าแบบ "จ่ายครั้งเดียว เก็บตลอดไป" |
|---|---|---|---|---|
| **Volza** | **VN, ID, PH, TH, IN, US, NG** (แข็งมากในอาเซียน) | REST API (`/api/v1/vietnam-imports`, Bulk JSON/CSV/Parquet) + Web UI | Web เริ่ม `~$1,500/ปี` · API Usage-Based `~$0.01/query + $0.001/record` | **⭐⭐⭐⭐⭐ ดีที่สุดสำหรับ API ระยะยาว** (หากเปิด Credit Pack ตามใช้จริง) |
| **Seair Exim Solutions** | **IN, VN, ID, PH, Global** | One-Time Country/HS Pack (Excel/CSV) | **`$80–$500` ซื้อขาดเป็นแพ็กประเทศ/HS Code** | **⭐⭐⭐⭐⭐ ตรงโจทย์จ่ายครั้งเดียวมากที่สุด** (ไม่ผูกสัญญารายเดือน) |
| **BillOfLadingData.com** | **VN, ID, PH, US, Global** | Web Dashboard + CSV Export + API Pack | Starter `~$99/เดือน` · Pro `~$299/เดือน` | **⭐⭐⭐⭐ สมัคร 1 เดือน → Export CSV ครบ Tier 1 → ยกเลิก** (`$99–$299` ครั้งเดียว) |
| **EximNext / Localized Brokers** | **VN, ID, PH, IN, Global** | Bulk CSV / Excel Download | แพ็กเหมา `~$389/ปี` | **⭐⭐⭐⭐⭐ คุ้มค่ามากหากต้องการอัปเดต CSV รายไตรมาสตลอดปี** |
| **ImportYeti** | **US เท่านั้น** | Web UI ฟรี (Pro `~$50/เดือน`) | **ฟรี 100%** | **⭐⭐⭐⭐⭐ ฟรี** สำหรับเช็กผู้นำเข้าสหรัฐฯ ที่สั่งจากโรงงานไทย (เช่น หมวด `330730` เกลือขัดผิว) |
| **TradeAtlas / Tendata / Trademo / ExportGenius** | 200+ ประเทศ | Enterprise Annual SaaS + Custom API | `$2,750–$12,000+/ปี` | **⭐⭐ แพงเกินจำเป็นในเฟสแรก** |
| **ImportKey** | US-centric เป็นหลัก | Web UI `$30–$100/เดือน` | ถูกแต่ไม่เหมาะกับอาเซียน | **❌ ไม่แนะนำ** สำหรับ `PH / VN / ID` |

> **กลยุทธ์ B/L ที่คุ้มค่าที่สุด (ประหยัด ~90%):**  
> ซื้อ **One-Time Bulk Dataset** (`Seair` / `BillOfLadingData` 1 เดือน / `EximNext`) งบ **`$100–$390` ครั้งเดียว** โดยล็อกเงื่อนไขแคบๆ:
> - `Origin Country = Thailand`
> - `HS4 = 3304, 3305, 3401, 3307`
> - `Destination = VN, PH, ID, NG, AU, JP, AE`
> - `Period = ย้อนหลัง 18–24 เดือน`
>
> นำเข้าผ่าน Chunked CLI Importer (`500–1,000` แถว/transaction) ลง `ExportCustomsShipment` ถาวร **10,000–30,000 แถว** พร้อมระบบคัดกรอง Bank/Forwarder และ Cross-Provider Deduplication ใน Part 3

---

### 1.3 กลุ่ม AI Deep Research (Local Antigravity Cron `$0` vs Cloud APIs)

การเปลี่ยนมาใช้ **Local Antigravity Scheduled Cron บน Mac (ใช้สิทธิ์ Google One Ultra ที่มีอยู่แล้ว)** ทำให้ต้นทุนการวิจัย AI แบบต่อเนื่องลดเหลือ **`$0/เดือน`** โดยไม่จำเป็นต้องจ่ายค่า API วิจัยรายเดือนให้ SerpApi, Tavily, Exa, Firecrawl, Perplexity หรือ Gemini API เลย

| เครื่องมือ / API | บทบาทในสถาปัตยกรรม SB Interlab | โควตา / ราคาจริง | สถานะการใช้งาน |
|---|---|---|---|
| **⭐ Local Antigravity Cron (Google One Ultra + `search_web` + `fetch-page`)** | **เครื่องยนต์วิจัยหลักอัตโนมัติ (Primary Engine):** รัน 4 งาน Cron รายวัน/รายสัปดาห์บน Mac ค้นหาผู้นำเข้าแบรนด์ไทย (`~150/เดือน`), ออดิทเว็บ SPA/JS (`~150/เดือน`), ตรวจช่องทางติดต่อสาธารณะ (`~60/เดือน`) และซิงก์ อย./ทะเบียนรัฐฟรี | **`$0 / เดือน`** *(รวมใน Google One Ultra เดิมที่ผู้ใช้งานมีอยู่แล้ว)* | **⭐ หลัก (Phase DB-2)** — คุมเข้มผ่าน Single-Chokepoint CLI + 5-Layer Anti-Hallucination Gate |
| **Jina Reader (`r.jina.ai`)** | ตัวแปลงหน้าเว็บ JavaScript/SPA (Shopify, Next.js, เว็บดูไบ/ซาอุฯ ที่ HTML เปล่า) เป็น Markdown สะอาด (จำกัด ≤12KB) เรียกจากข้างใน `export-job:fetch-page` | **ฟรี 10M tokens** (20 RPM แบบไม่ใส่คีย์) | **⭐ เสริมฟรีคู่กับ `fetch-page`** (เฉพาะเว็บสาธารณะที่ไม่ติด CAPTCHA/Login Wall) |
| **Gemini API + Google Search Grounding (`WEB_GEMINI_API`)** | **Fallback แบบกดมือบนหน้าเว็บ `/plan` (On-Demand):** เผื่อกรณีแอดมินกดปุ่มวิจัยสดบน Vercel ขณะ Mac ปิดอยู่ (ต้องอัปเกรด `gemini.ts` ให้รองรับ `tools: [{ google_search: {} }]` + ดึง `groundingMetadata.groundingChunks` + แกะ Redirect URL เป็น Canonical URL) | โควตาฟรีตาม Tier เดิม · หลังเกิน `$14–$35 / 1,000 req` | **✅ ทางเลือกเสริม (มี `GOOGLE_GEMINI_API_KEY` ใน `.env` แล้ว)** — ไม่ใช้รัน Batch อัตโนมัติ |
| **Tavily / Exa.ai / Firecrawl / Perplexity Sonar** | Web Search & Crawl API แบบคิดเงิน/ฟรีจำกัด | ฟรีจำกัด หรือ `$5–$19+/เดือน` | **⏭️ ไม่จำเป็นต้องจ่าย** เพราะ Local Antigravity Cron + `r.jina.ai` ทดแทนได้ครบ 100% ที่ `$0` |

---

### 1.4 กลุ่ม Contact & Decision-Maker Enrichment APIs (หาอีเมลตรงผู้จัดซื้อ)

ใช้แบบ **Waterfall ประหยัดสูงสุด:** ให้ **Local Antigravity Cron Job 3 (`$0`)** เก็บ Role Inbox สาธารณะ (`purchasing@`, `import@`, `info@`) และเช็กความมีตัวตนของเว็บให้ครบก่อน แล้วจึงยิง API เสียเงินเฉพาะ Top Proven Importers ที่ผ่านการคัดกรองแล้วเท่านั้น (ทุก call บังคับผ่าน `ExportApiCacheEntry` + `ExportApiUsageLog`)

| API | Free Tier (API ใช้ได้ไหม?) | ราคาเริ่มต้น | ต้นทุนต่อ 1 อีเมลยืนยัน | กลยุทธ์ Pay-Once, Store-Forever |
|---|---|---|---|---|
| **Hunter.io** | **✅ ฟรี 50 credits/เดือน (ใช้ API ได้)** | `$34/เดือน` (รายปี) หรือ `$49` (รายเดือน) = 2,000 credits | `~$0.017 / อีเมล` (Verify 0.5 credit) | **⭐ ดีสุดสำหรับเริ่มฟรี Stage 0:** ใช้ 50 credit ฟรีทุกเดือนกับ Top Importers ที่มี `rootDomain` แล้วเก็บถาวรใน `ExportEntityContact` |
| **Apollo.io** | **✅ ฟรี 900 credits/ปี (API จำกัด)** | `$49–$65/เดือน` (2,500–30,000 credits) | `~$0.02 / อีเมล` (เบอร์มือถือ 8 credits) | **⭐ ดีสุดสำหรับ Stage 2 Contact Blitz:** สมัคร **1 เดือน (`$65`)** ดึง `Import Manager / Purchasing Director / CEO` ให้ครบ Top 300–500 Proven Importers → เก็บถาวร → ยกเลิก |
| **Prospeo** | ❌ Free ไม่ให้ API | `$49/เดือน` (2,000 credits ทบได้) | `~$0.024 / อีเมล` | ทางเลือกเสริมตลาด `GB / AE / SA / EU` |
| **Snov.io** | ❌ Free ไม่ให้ API | `$39/เดือน` (1,000 credits) | `~$0.039 / อีเมล` | แพงกว่า Hunter/Apollo |

---

## Part 2: โครงสร้าง Database ระยะยาว — Schema v2.1 (10 Lean Tables)

### ทำไมต้องอัปเกรดจาก `ExportImporterLead` และทำไมต้องปรับ v2.0 (7 ตาราง) เป็น v2.1 (10 ตาราง)?

ตารางเดิม `ExportImporterLead` (`@@unique([countryCode, normalizedName, source])`) แยกบริษัทเดียวกันเป็นหลายแถวตามแหล่งข้อมูลและยัดทุกอย่างไว้ใน JSON ทำให้ query ข้าม อย./B/L/Contact ไม่ได้ ส่วนโครงร่าง v2.0 (7 ตาราง) แม้จะเริ่มถูกทาง แต่ผลการตรวจสอบเชิงลึกพบ **11 ปัญหาระดับ Critical และ 5 ปัญหาระดับ High** ที่จะทำให้ DB-1 พังทันที จึงปรับเป็น **Schema v2.1 (10 Lean Tables)** โดยเพิ่มเพียง **3 ตารางที่จำเป็นจริง** และไม่เพิ่มตารางฟุ่มเฟือย (ไม่สร้างตาราง Queue ที่ 11, ไม่สร้าง MergeLog/EntityGroup/Archive แยก):

1. **`ExportEntityAlias` (ตารางใหม่):** รวม Identifers ทางการ (`SG_UEN`, `PH_LTO`, `AU_ABN`, `UK_CH`, `GOOGLE_PLACE_ID`) + ชื่อเรียก/สาขา (`DBA_NAME`, `BL_CONSIGNEE`, `FDA_NAME`) + แผนที่ย้ายข้อมูลเก่า (`LEGACY_LEAD_ID` รองรับการรวม N:1) ไว้ในตารางเดียว ป้องกัน Zombie Loop เวลารวมบริษัทแล้วมี B/L เข้ามาใหม่
2. **`ExportCountryBrandEntity` (ตารางใหม่):** แทนที่ `ExportMarketListing.resolvedEntityId` (ซึ่งจะถูกลบทิ้งทุกครั้งที่ `searchapi-client.ts` รัน `deleteMany` + `createMany`) และรองรับความจริงที่ 1 แบรนด์ไทยใน 1 ประเทศมีผู้นำเข้าได้ 2–8 ราย พร้อมระดับหลักฐาน (`evidenceType`) และคิวอนุมัติ (`reviewStatus`)
3. **แยก `ExportApiFetchLedger` เป็น 2 ตาราง (`ExportApiCacheEntry` + `ExportApiUsageLog`):** แยก Mutable Cache/Distributed Lease (`IN_FLIGHT` + `lockToken` + `job_mutex`) ออกจาก Append-Only Spend Ledger เพื่อไม่ให้การ Refresh TTL ไปลบประวัติยอดเงินที่ใช้ไปแล้ว และรองรับ Local Antigravity Cron โดยไม่ต้องสร้างตารางคิวเพิ่ม

### แผนผังความสัมพันธ์ Database v2.1 (10 Lean Tables + CRM & Market Bridges)

```mermaid
erDiagram
    ExportEntity ||--o{ ExportEntityAlias : "identities and aliases"
    ExportEntity ||--o{ ExportEntitySource : "source provenance"
    ExportEntity ||--o{ ExportFdaRegistration : "gov FDA SKUs"
    ExportEntity |o--o{ ExportCustomsShipment : "receives BL shipments"
    ExportEntity ||--o{ ExportCountryBrandEntity : "linked brands"
    ExportEntity ||--o{ ExportEntityContact : "employs buyers"
    ExportEntity |o--o{ ExportResearchArtifact : "AI research vault"
    ExportEntity |o--o{ ExportEntity : "merged into or parent group"
    ExportCustomsShipment |o--o{ ExportCustomsShipment : "reconciles duplicate"
    ExportEntity }o--o| Company : "promotes to CRM"
    ExportEntityContact }o--o| Contact : "links CRM contact"
    ExportMarketListing }o..o{ ExportCountryBrandEntity : "read-time join countryCode normalizedBrand"
    ExportApiCacheEntry |o--o{ ExportApiUsageLog : "append-only spend log"
    ExportApiUsageLog |o--o{ ExportResearchArtifact : "tracks AI run cost"
```

### โครงสร้าง Prisma 6 Schema ฉบับสมบูรณ์ (Schema v2.1 — 10 Lean Tables)

> **กลยุทธ์ Zero-Downtime & Additive Migration:**
> - ตารางใหม่ทั้ง 10 ตารางเป็น **Additive 100%** (ใช้ SQL Migration แบบ `CREATE TABLE IF NOT EXISTS` ตามธรรมเนียมของโปรเจกต์ใน `prisma/migrations/`) ไม่ลบ `ExportImporterLead` จนกว่า DB-1 Backfill และ `/plan` Cutover จะผ่านการทดสอบ 100%
> - **ห้ามใช้ `onDelete: Cascade` บน Child Asset Tables** (`ExportEntityAlias`, `ExportEntitySource`, `ExportFdaRegistration`, `ExportCountryBrandEntity`, `ExportEntityContact` ใช้ `onDelete: Restrict`; `ExportCustomsShipment`, `ExportResearchArtifact`, `crmCompany`, `crmContact` ใช้ `onDelete: SetNull`) เพื่อปกป้องข้อมูล B/L, อย., และประวัติการขายที่จ่ายเงินมาแล้ว
> - **กฎ `NULL` vs `""`:** PostgreSQL ใช้ `NULLS DISTINCT` เป็นค่าเริ่มต้น ดังนั้นคอลัมน์ Nullable ที่อยู่ใน `@@unique` (`externalId`, `emailNormalized`, `linkedinSlug`, `agentRunId`) ทำงานได้แบบ Prisma-native โดยไม่มี Migration Drift **ตราบใดที่โค้ดเขียน `null` เสมอ ห้ามเขียน `""`**

```prisma
// ============================================================================
// Export Intelligence Schema v2.1 — 10 Lean Tables (Hardened Knowledge Graph)
// Compatible with Prisma 6 + PostgreSQL (Neon) + Local Antigravity Cron
// Principle: Pay Once / Research Once -> Store Forever -> Zero Duplicate Spend
// ============================================================================

/// 1. GOLDEN MASTER ENTITY: 1 แถว ACTIVE = 1 นิติบุคคล/ผู้นำเข้าจริงในประเทศนั้น
/// รวมข้อมูลจาก Gov FDA + Customs B/L + Corp Registry + Places + Local Antigravity AI
model ExportEntity {
  id                     String    @id @default(cuid())
  countryCode            String    // Strict ISO-2: PH, VN, MY, SG, ID, AE, SA, JP, AU, GB...
  canonicalName          String
  normalizedName         String    // Unified NFD/Unicode/suffix-stripped key
  rootDomain             String?   // PSL-extracted corporate domain (SKIP_DOMAINS filtered)
  brandStemKey           String?   // e.g. "stem:nanabeauty" (group multi-branch chains)
  matchingCoreKey        String?   // Secondary fuzzy core key for candidate blocking

  // Entity Lifecycle, Soft-Merge Tombstone & Corporate Hierarchy
  status                 String    @default("ACTIVE") // ACTIVE | MERGED | ARCHIVED
  mergedIntoEntityId     String?   // Non-null when status="MERGED" (prevents zombie re-spawn)
  mergedAt               DateTime?
  mergedById             String?
  mergeReason            String?
  parentGroupId          String?   // Optional parent holding group (e.g. DKSH regional)

  // Governance, Verification & Field-Level Survivorship
  verificationStatus     String    @default("UNVERIFIED_AI") // VERIFIED_GOV | VERIFIED_BL | HUMAN_VERIFIED | UNVERIFIED_AI | FLAGGED_CONFLICT | REJECTED
  verifiedById           String?
  verifiedAt             DateTime?
  fieldProvenanceJson    Json      @default("{}") // { website: { tier: "T4", rank: 80, source: "SG_ACRA", updatedAt: "..." } }
  lockedFields           String[]  @default([])   // Human-locked fields immutable to all T2-T8 automated writes
  websiteFailCount       Int       @default(0)    // Consecutive HTTP failures (never null-clobber website!)

  // Classification & Factory Readiness
  entityRole             String    @default("UNCLEAR") // IMPORTER_DISTRIBUTOR | RETAIL_CHAIN | WHOLESALER | SALON_EQUIPMENT | BRAND_OWNER | UNCLEAR
  importExperience       String    @default("UNKNOWN") // Monotonic: PROVEN_FDA > PROVEN_BL > PROVEN_WEB > LIKELY > LOW > UNKNOWN
  factoryFit             String    @default("UNKNOWN") // HIGH | MEDIUM | LOW | UNKNOWN
  obmFit                 Boolean   @default(false)
  oemFit                 Boolean   @default(false)
  baseFitScore           Int       @default(0)         // Filter-independent score; HS filter boost applied at read time

  // Canonical Direct Contact (Best verified value per Survivorship Matrix)
  website                String?
  phone                  String?   // E.164 validated via libphonenumber-js
  whatsappDigits         String?   // E.164 digits only for 1-click wa.me
  generalEmail           String?
  address                String?   @db.Text
  city                   String?

  // System-Computed Rollups ONLY (updated via recomputeExportEntityRollups under SELECT ... FOR UPDATE)
  primaryHs6             String?
  fdaHsCountsJson        Json      @default("{}")      // Strictly from ACTIVE ExportFdaRegistration
  blHsCountsJson         Json      @default("{}")      // Strictly from canonical IMPORTER ExportCustomsShipment
  carriedBrandsJson      Json      @default("[]")
  provenOriginsJson      Json      @default("[]")      // Strictly from Gov FDA / Customs B/L child tables
  aiOriginsJson          Json      @default("[]")      // From website/AI audits (never mixes into provenOriginsJson)
  topThaiSuppliersJson   Json      @default("[]")
  totalActiveFdaSkus     Int       @default(0)
  totalBlShipments24m    Int       @default(0)         // Active 24-month rolling window (prevents dormant 2023 bias)
  totalBlValueUsd24m     Decimal   @default(0) @db.Decimal(14, 2)
  totalBlShipments       Int       @default(0)         // Lifetime canonical B/L shipments
  totalBlValueUsd        Decimal   @default(0) @db.Decimal(14, 2)
  avgValuedShipmentUsd   Decimal?  @db.Decimal(14, 2)  // AVG("valueUsd") FILTER (WHERE "valueUsd" > 0 AND "canonicalShipmentId" IS NULL)
  totalWeightKg          Decimal   @default(0) @db.Decimal(14, 4)
  lastFdaDate            DateTime? @db.Date
  lastShipmentDate       DateTime? @db.Date
  rollupsDirtyAt         DateTime?
  rollupsComputedAt      DateTime?

  // AI Qualification, Per-SKU Pitch Memory & Local Antigravity Cron Cooldown
  qualificationSummaryTh String?   @db.Text
  aiPitchesByProductJson Json?     // Keyed by productId/SKU so per-SKU pitches never overwrite each other
  qualifiedAt            DateTime?
  enrichedAt             DateTime?
  nextResearchAfter      DateTime? // Cooldown timestamp driving sleep-safe Local Antigravity Cron selection
  lastResearchRunId      String?   // Latest cron run correlation ID

  // Bridge to Core CRM (non-unique: multi-subsidiary entities e.g. DKSH MY + SG may link 1 Company)
  crmCompanyId           String?
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  // Relations
  crmCompany             Company?                  @relation(fields: [crmCompanyId], references: [id], onDelete: SetNull)
  mergedIntoEntity       ExportEntity?             @relation("ExportEntityMergeTarget", fields: [mergedIntoEntityId], references: [id], onDelete: SetNull)
  mergedFromEntities     ExportEntity[]            @relation("ExportEntityMergeTarget")
  parentGroup            ExportEntity?             @relation("ExportEntityParentGroup", fields: [parentGroupId], references: [id], onDelete: SetNull)
  subsidiaryEntities     ExportEntity[]            @relation("ExportEntityParentGroup")
  aliases                ExportEntityAlias[]
  sources                ExportEntitySource[]
  fdaRegistrations       ExportFdaRegistration[]
  customsShipments       ExportCustomsShipment[]
  brandLinks             ExportCountryBrandEntity[]
  contacts               ExportEntityContact[]
  researchArtifacts      ExportResearchArtifact[]

  @@index([countryCode, status, baseFitScore(sort: Desc)])
  @@index([countryCode, status, normalizedName])
  @@index([countryCode, status, nextResearchAfter])
  @@index([countryCode, entityRole, factoryFit])
  @@index([countryCode, rootDomain])
  @@index([countryCode, brandStemKey])
  @@index([countryCode, matchingCoreKey])
  @@index([mergedIntoEntityId])
  @@index([parentGroupId])
  @@index([rollupsDirtyAt])
  @@index([crmCompanyId])
}

/// 2. UNIFIED IDENTIFIERS, ALIASES & LEGACY LEAD MAP (Prevents Duplicates & Zombie Loops)
/// Rule: Block auto-merge if two ACTIVE entities hold conflicting isAuthoritative=true values for the same keyType
model ExportEntityAlias {
  id              String   @id @default(cuid())
  entityId        String
  countryCode     String   // Strict ISO-2
  keyType         String   // SG_UEN | MY_SSM | ID_NPWP | ID_NIB | PH_LTO | PH_SEC | AU_ABN | UK_CH | FR_SIREN | NO_ORGNR | FI_YTUNNUS | JP_NTA | GOOGLE_PLACE_ID | LEGACY_LEAD_ID | LEGAL_NAME | DBA_NAME | BL_CONSIGNEE | FDA_NAME | VERIFIED_DOMAIN
  normalizedValue String
  rawValue        String?
  isAuthoritative Boolean  @default(false) // Only T1/T2/T4 may set true; T3/T5-T8 MUST write false
  sourceType      String?
  createdAt       DateTime @default(now())

  entity          ExportEntity @relation(fields: [entityId], references: [id], onDelete: Restrict)

  @@unique([countryCode, keyType, normalizedValue])
  @@index([entityId, keyType])
}

/// 3. MULTI-SOURCE PROVENANCE: Structured Observation Log per Source (Merge-Safe, Capped <= 16KB)
model ExportEntitySource {
  id                 String    @id @default(cuid())
  entityId           String
  sourceType         String    // MY_NPRA | SG_HSA | SG_ACRA | ID_BPOM | PH_FDA | BL_VOLZA | BL_CSV | GOOGLE_PLACES | AI_RESEARCH | ANTIGRAVITY_LOCAL_AGENT | UK_CH | AU_ABR | FR_INSEE | NO_BRREG | FI_PRH | JP_NTA
  sourceRecordKey    String    // Deterministic per-observation key, independent of entityId (safe on merge!)
  externalId         String?   // Nullable (place_id, UEN, SIREN, etc.) — MUST write null, NEVER ""
  rawEntityName      String?
  originalEntityId   String?   // Audit pointer if reparented during entity merge
  sourceUrl          String?   @db.Text
  confidenceScore    Int       @default(80)
  sourceSnapshotJson Json?     // Structured JSON ONLY, capped <= 16KB (NEVER persist raw HTML or Jina Markdown!)
  payloadHash        String?   // SHA-256 of canonical structured payload
  fetchedAt          DateTime  @default(now())
  expiresAt          DateTime?

  entity             ExportEntity @relation(fields: [entityId], references: [id], onDelete: Restrict)

  @@unique([sourceType, sourceRecordKey])
  @@unique([sourceType, externalId]) // Postgres NULLS DISTINCT allows multiple nulls without collision
  @@index([entityId, sourceType])
  @@index([sourceType, fetchedAt(sort: Desc)])
}

/// 4. FOREIGN FDA / COSMETIC NOTIFICATIONS (T2 GOV_FDA ONLY — AI/B/L ZERO WRITE ACCESS!)
model ExportFdaRegistration {
  id               String    @id @default(cuid())
  entityId         String
  countryCode      String
  registrySource   String    // MY_NPRA | SG_HSA | ID_BPOM | PH_FDA | SA_SFDA | TW_TFDA
  recordKey        String    // "reg:<UPPER_NO>" or "hsa:<sha256(normCompany|normBrand|normProduct)>"
  registrationNo   String?   // Nullable: SKU-level official IDs only (SG_HSA lacks regNo; PH LTO goes in ExportEntityAlias)
  brandName        String?
  normalizedBrand  String?   // Shared normalizeBrandKey() token
  productName      String
  hsCode6          String?   // Classified 6-digit HS
  originCountry    String?   // e.g. "TH"
  originSource     String    @default("OFFICIAL") // OFFICIAL | BRAND_INFERRED
  manufacturerName String?
  status           String    @default("ACTIVE")   // ACTIVE | EXPIRED | REVOKED
  notifiedDate     DateTime? @db.Date
  expiryDate       DateTime? @db.Date
  lastSeenInSyncAt DateTime  @default(now())      // Drives expiry sweep on every sync
  fetchedAt        DateTime  @default(now())

  entity           ExportEntity @relation(fields: [entityId], references: [id], onDelete: Restrict)

  @@unique([countryCode, registrySource, recordKey])
  @@index([countryCode, registrySource, status, lastSeenInSyncAt])
  @@index([countryCode, normalizedBrand])
  @@index([countryCode, hsCode6])
  @@index([originCountry, countryCode])
  @@index([entityId, status])
}

/// 5. CUSTOMS BILL OF LADING (B/L) VAULT (T3 CUSTOMS_BL ONLY — AI/FDA ZERO WRITE ACCESS!)
/// Note: Add PostgreSQL pg_trgm GIN index on productDescription in DB-3 SQL migration
model ExportCustomsShipment {
  id                  String    @id @default(cuid())
  importerEntityId    String?   // Nullable: FORWARDER_BROKER / BANK_LC / MASKED rows stay unlinked until resolved
  originCountry       String    @default("TH")
  destinationCountry  String
  shipmentDate        DateTime  @db.Date
  hsCode              String    // 6-10 digits as declared
  declaredHs6         String?   // Normalized 6-digit declared HS
  inferredHs6         String?   // Reclassified 6-digit HS from productDescription (resolves HS 330499 bucket)
  consigneeRawName    String?
  notifyPartyRawName  String?   // Promoted when consignee is a Bank/L/C or Freight Forwarder
  consigneeRole       String    @default("IMPORTER") // IMPORTER | FORWARDER_BROKER | BANK_LC | MASKED | CONSOLIDATOR
  exporterName        String?   // Thai competitor factory (e.g. Lolane, Karmart, Srichand)
  normalizedExporter  String?
  productDescription  String?   @db.Text
  detectedBrands      String[]  @default([])
  billOfLadingNo      String?
  declarationNo       String?
  lineItemNo          Int?
  valuationBasis      String?   // FOB | CIF | ASSESSED
  weightBasis         String?   // NET | GROSS
  valueUsd            Decimal?  @db.Decimal(14, 2)
  weightKg            Decimal?  @db.Decimal(14, 4)
  usdPerKg            Decimal?  @db.Decimal(14, 4)
  quantity            Decimal?  @db.Decimal(14, 4)
  quantityUnit        String?
  portOfLoading       String?
  portOfDischarge     String?
  sourceProvider      String    // VOLZA_API | EXIMNEXT_CSV | SEAIR_CSV | BILLOFLADING_CSV | IMPORTYETI
  importBatchId       String
  providerRowKey      String    // Deterministic key within provider (preserves same-day split containers!)
  canonicalShipmentId String?   // Non-null = reconciled cross-provider duplicate (excluded from rollups!)
  importedAt          DateTime  @default(now())

  importer            ExportEntity?          @relation(fields: [importerEntityId], references: [id], onDelete: SetNull)
  canonicalShipment   ExportCustomsShipment? @relation("ExportShipmentCanonical", fields: [canonicalShipmentId], references: [id], onDelete: SetNull)
  duplicateShipments  ExportCustomsShipment[] @relation("ExportShipmentCanonical")

  @@unique([sourceProvider, providerRowKey])
  @@index([billOfLadingNo])
  @@index([canonicalShipmentId])
  @@index([destinationCountry, declaredHs6])
  @@index([destinationCountry, inferredHs6])
  @@index([importerEntityId, shipmentDate(sort: Desc)])
  @@index([normalizedExporter])
  @@index([detectedBrands], type: Gin)
}

/// 6. MULTI-IMPORTER BRAND-TO-ENTITY LINK TABLE (Replaces ExportMarketListing.resolvedEntityId)
/// Survives ExportMarketListing deleteMany rescans & supports 2-8 parallel importers per brand
model ExportCountryBrandEntity {
  id                       String    @id @default(cuid())
  countryCode              String
  normalizedBrand          String
  displayBrand             String?
  entityId                 String
  evidenceType             String    // FDA_SKU_EXACT | FDA_BRAND_ACTIVE | BL_BRAND_RECENT | SELLER_MATCH | AI_RESEARCH_CITED | FDA_EXPIRED
  confidenceScore          Int       // AI_RESEARCH_CITED capped <= 75 (<= 45 if stale >24m)
  reviewStatus             String    @default("APPROVED") // APPROVED for Gov/B/L; PENDING_REVIEW | REJECTED for AI
  activeSkuOrShipmentCount Int       @default(0)
  latestEvidenceDate       DateTime? @db.Date
  isActive                 Boolean   @default(true)
  evidenceRefId            String?   // Optional reference to FDA/Artifact/Batch ID
  updatedAt                DateTime  @updatedAt

  entity                   ExportEntity @relation(fields: [entityId], references: [id], onDelete: Restrict)

  @@unique([countryCode, normalizedBrand, entityId, evidenceType])
  @@index([countryCode, normalizedBrand, isActive, reviewStatus, confidenceScore(sort: Desc)])
  @@index([entityId])
}

/// 7. DECISION MAKERS & ROLE INBOXES (Pay-Once Contact Vault with Survivorship)
model ExportEntityContact {
  id                  String    @id @default(cuid())
  entityId            String
  contactType         String    @default("PERSON") // PERSON | ROLE_INBOX
  fullName            String?   // Nullable for ROLE_INBOX (purchasing@, import@)
  normalizedName      String?
  jobTitle            String?
  department          String?   // PROCUREMENT | EXECUTIVE | COMMERCIAL | BRAND | REGULATORY
  email               String?
  emailNormalized     String?   // Lowercase trimmed — MUST write null, NEVER ""
  emailStatus         String    @default("UNVERIFIED") // VERIFIED | CATCH_ALL | UNVERIFIED | BOUNCED
  phone               String?
  whatsappDigits      String?
  linkedinUrl         String?
  linkedinSlug        String?   // Canonical profile slug — MUST write null, NEVER ""
  employmentStatus    String    @default("ACTIVE") // ACTIVE | DEPARTED | BOUNCED_LEFT
  sourceProvider      String    // APOLLO | HUNTER | PROSPEO | SERP_LINKEDIN | WEBSITE_SCRAPE | AI_RESEARCH | ANTIGRAVITY_LOCAL_AGENT | MANUAL
  confidence          Int       @default(80)
  outreachStatus      String    @default("NEW") // NEW | CONTACTED | REPLIED | MEETING | DISQUALIFIED (T1 Human/CRM ONLY!)
  lockedFields        String[]  @default([])
  providerSignalsJson Json      @default("{}")
  crmContactId        String?
  verifiedAt          DateTime? // NO @default(now())! Set ONLY on actual verification
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt

  entity              ExportEntity @relation(fields: [entityId], references: [id], onDelete: Restrict)
  crmContact          Contact?     @relation(fields: [crmContactId], references: [id], onDelete: SetNull)

  @@unique([entityId, emailNormalized]) // Postgres NULLS DISTINCT
  @@unique([entityId, linkedinSlug])    // Postgres NULLS DISTINCT
  @@index([entityId, normalizedName])
  @@index([entityId, department])
  @@index([email])
  @@index([linkedinSlug])
  @@index([crmContactId])
}

/// 8. AI DEEP RESEARCH & QUARANTINE VAULT (Local Antigravity Cron + Optional Web Gemini API)
model ExportResearchArtifact {
  id                     String    @id @default(cuid())
  entityId               String?
  countryCode            String
  hsCode                 String?
  brandQuery             String?
  researchType           String    // BRAND_IMPORTER_LOOKUP | WEBSITE_DEEP_AUDIT | CONTACT_CATALOG_VERIFY | COMPETITOR_MAP | REGULATORY_CHECK
  sourceChannel          String    @default("LOCAL_ANTIGRAVITY_CRON") // LOCAL_ANTIGRAVITY_CRON | WEB_GEMINI_API | MANUAL
  agentRunId             String?   // Per-item idempotency key (write null, NEVER "", for manual entries)
  promptOrQuery          String    @db.Text
  summaryTh              String    @db.Text
  structuredFindingsJson Json      @default("{}") // Capped <= 16KB
  citationsJson          Json      @default("[]") // Verified non-marketplace URLs (<= 10/item)
  groundingMetadataJson  Json?     // Verified groundingChunks (for WEB_GEMINI_API)
  evidencePublishedAt    DateTime? @db.Date       // Drives 24-month staleness gate
  reviewStatus           String    @default("PENDING_REVIEW") // PENDING_REVIEW | APPROVED | REJECTED | SUPERSEDED
  rejectionReason        String?   // Deterministic 5-Layer Gate or admin rejection reason code
  reviewedById           String?
  reviewedAt             DateTime?
  modelUsed              String    // e.g. "antigravity-ultra-local", "gemini-2.5-flash-grounded"
  costUsd                Decimal   @default(0) @db.Decimal(12, 6) // 0 for LOCAL_ANTIGRAVITY_CRON
  usageLogId             String?
  createdAt              DateTime  @default(now())

  entity                 ExportEntity?      @relation(fields: [entityId], references: [id], onDelete: SetNull)
  usageLog               ExportApiUsageLog? @relation(fields: [usageLogId], references: [id], onDelete: SetNull)

  @@unique([sourceChannel, agentRunId]) // Postgres NULLS DISTINCT -> idempotent retries without blocking manual rows
  @@index([countryCode, brandQuery])
  @@index([entityId, createdAt(sort: Desc)])
  @@index([researchType, createdAt(sort: Desc)])
  @@index([reviewStatus, createdAt(sort: Desc)])
  @@index([sourceChannel, reviewStatus, createdAt(sort: Desc)])
  @@index([usageLogId])
}

/// 9. MUTABLE API CACHE, DISTRIBUTED IN_FLIGHT LEASE & LOCAL CRON MUTEX
/// Eliminates double-spend on slow APIs & replaces any need for an 11th job queue table!
model ExportApiCacheEntry {
  id                  String    @id @default(cuid())
  provider            String    // SERPAPI | GOOGLE_PLACES | GEMINI_GROUNDING | ANTIGRAVITY_LOCAL_AGENT | VOLZA | APIFY | APOLLO | HUNTER | TAVILY | EXA | UN_COMTRADE | MY_NPRA | SG_HSA | SG_ACRA | UK_CH | AU_ABR
  endpointKey         String    // e.g. "job_mutex", "brand_importer_discovery", "website_deep_audit", "contact_catalog_verify", "gov_sync", "people_enrich", "bl_vn_3305"
  requestHash         String    // SHA-256 of canonical request params (or sha256(jobName) for job_mutex)
  canonicalParamsJson Json?
  status              String    @default("IN_FLIGHT") // IN_FLIGHT | SUCCESS | EMPTY | TRANSIENT_ERROR | PERMANENT_ERROR
  lockToken           String?   // UUID verified before IN_FLIGHT -> terminal transition
  lockExpiresAt       DateTime? // Auto-reclaim stuck leases (e.g. 15m on Mac sleep/crash)
  httpStatus          Int?
  recordsReturned     Int       @default(0)
  consecutiveErrors   Int       @default(0)
  responseSummaryJson Json?     // Capped <= 4KB
  lastUsageLogId      String?
  fetchedAt           DateTime?
  expiresAt           DateTime  // NOT NULL! Prevents permanent error poisoning or infinite empty burn
  updatedAt           DateTime  @updatedAt

  usageLogs           ExportApiUsageLog[]

  @@unique([provider, endpointKey, requestHash])
  @@index([expiresAt])
  @@index([status, lockExpiresAt])
}

/// 10. STRICTLY APPEND-ONLY API SPEND & AUDIT LEDGER (Never Overwritten on TTL Refresh!)
model ExportApiUsageLog {
  id                String   @id @default(cuid())
  cacheEntryId      String?
  provider          String   // Includes ANTIGRAVITY_LOCAL_AGENT (creditsCharged=0, estimatedCostUsd=0)
  endpointKey       String
  requestHash       String
  actorUserId       String?
  status            String   // SUCCESS | EMPTY | TRANSIENT_ERROR | PERMANENT_ERROR
  httpStatus        Int?
  recordsReturned   Int      @default(0)
  creditsCharged    Decimal  @default(0) @db.Decimal(12, 4)
  estimatedCostUsd  Decimal  @default(0) @db.Decimal(12, 6)
  latencyMs         Int?
  errorCode         String?  // e.g. "BLOCKED_CAPTCHA", "RATE_LIMITED", "DEAD_URL_404"
  createdAt         DateTime @default(now())

  cacheEntry        ExportApiCacheEntry?     @relation(fields: [cacheEntryId], references: [id], onDelete: SetNull)
  researchArtifacts ExportResearchArtifact[]

  @@index([provider, createdAt(sort: Desc)])
  @@index([provider, status, createdAt(sort: Desc)])
  @@index([cacheEntryId])
}
```

### การแก้ไขขั้นต่ำบนโมเดลเดิมที่มีอยู่ใน `prisma/schema.prisma` (Minimal Additive Delta)

เพิ่มเฉพาะ 3 จุดต่อไปนี้บนโมเดลเดิมใน `prisma/schema.prisma` เพื่อเชื่อม Relation และ Read-Time Join ให้สมบูรณ์โดยไม่กระทบฟีเจอร์ CRM เดิม:

```prisma
// 1. ExportMarketListing — เพิ่ม ONLY normalizedBrand + 2 indexes (ห้ามเพิ่ม resolvedEntityId!)
// เหตุผล: searchapi-client.ts รัน deleteMany + createMany ทุกครั้งที่สแกน การ Join แบบ Read-Time
// ผ่าน (countryCode, normalizedBrand) -> ExportCountryBrandEntity ทำให้ลิงก์ผู้นำเข้าไม่เคยหาย!
model ExportMarketListing {
  // ... existing fields unchanged ...
  normalizedBrand String?  // ADD: shared normalizeBrandKey() token

  @@index([countryCode, platform, fetchedAt(sort: Desc)])
  @@index([countryCode, hsCode])
  @@index([countryCode, normalizedBrand])              // ADD
  @@index([countryCode, hsCode, platform, query])      // ADD: speeds up rescan replace window
}

// 2. Company — เพิ่ม Back-Relation 1 บรรทัด (รองรับ many-to-one เช่น DKSH MY + DKSH SG -> 1 CRM Company)
model Company {
  // ... existing fields & relations unchanged ...
  exportEntities ExportEntity[] // ADD
}

// 3. Contact — เพิ่ม Back-Relation 1 บรรทัด
model Contact {
  // ... existing fields & relations unchanged ...
  exportEntityContacts ExportEntityContact[] // ADD
}
```

### ตารางสรุปการปิดช่องโหว่ v2.0 → v2.1 และ Cron Hooks (100% Traceability)

| หมวดปัญหาที่ตรวจพบ | สิ่งที่พังใน v2.0 | การแก้ไขใน Schema v2.1 (10 ตาราง) |
|---|---|---|
| **FDA & `SG_HSA` / `MY_NPRA`** | `registrationNo` ห้าม `null` (พัง `SG_HSA` & PH `LTO`); `MY_NPRA` regex แตกคอลัมน์; NOT หมดอายุค้าง `ACTIVE` ตลอดกาล | `recordKey` (`reg:` / `hsa:`) + `registrationNo String?` + `originSource` + `lastSeenInSyncAt` Expiry Sweep + `csv-parse/sync` |
| **Entity Merge & Backfill N:1** | `legacyLeadId @unique` รับการรวม N:1 ไม่ได้; ไม่มี Alias/Tombstone ทำให้เกิด Zombie Loop; `externalId=""` ชนกัน | `ExportEntityAlias` (`LEGACY_LEAD_ID`, `isAuthoritative`), `status="MERGED"` + `mergedIntoEntityId`, `sourceRecordKey` + nullable `externalId` |
| **Contact Dedupe & Unverified Stamp** | `@@unique([entityId, normalizedName])` พัง Role Inbox / ชื่อซ้ำ; `verifiedAt @default(now())` หลอกว่า Verify แล้ว | `contactType`, nullable `emailNormalized`/`linkedinSlug` unique (`NULLS DISTINCT`), `verifiedAt DateTime?`, `lockedFields`, `employmentStatus` |
| **B/L 2x Count & Forwarder Noise** | `dedupeHash @unique` นับซ้ำข้ามผู้ขายแต่ตัด Split-Container ทิ้ง; ธนาคาร/Forwarder ถูกนับเป็น `PROVEN_BL` | `providerRowKey` + `canonicalShipmentId` self-FK + nullable `importerEntityId` + `consigneeRole` + `notifyPartyRawName` + `declaredHs6`/`inferredHs6` |
| **Market Listing Link Wiped** | `ExportMarketListing.resolvedEntityId` ถูกลบทุกครั้งที่ `deleteMany` รัน และเก็บได้แค่ 1 ผู้นำเข้าต่อสินค้า | แยกเป็น `ExportCountryBrandEntity` รองรับ 2–8 ผู้นำเข้า/แบรนด์ พร้อม `evidenceType` & `reviewStatus` |
| **Dates, Money & Rollups** | วันที่เก็บเป็น `String` (เรียงเพี้ยน); `Float` เงินไม่แม่น; `avgShipmentUsd` หารผิด (`valueHits` bug); `fitScore` ปน Filter | `DateTime @db.Date` ครบ 5 คอลัมน์, `Decimal` ทุกยอดเงิน/น้ำหนัก, `avgValuedShipmentUsd`, แยก `24m`/lifetime, `fdaHsCountsJson`/`blHsCountsJson`, `provenOriginsJson`/`aiOriginsJson`, `baseFitScore` |
| **Double-Spend & Spend Loss** | `ExportApiFetchLedger` ทับยอดเก่าเวลา TTL หมด; ไม่มี `IN_FLIGHT` Lease; ลืม `endpointKey` | แยกเป็น `ExportApiCacheEntry` (`provider, endpointKey, requestHash`, `IN_FLIGHT` + `lockToken`, non-null `expiresAt`) + `ExportApiUsageLog` (Append-Only) |
| **Local Antigravity Cron Hooks** | ต้องการรัน Cron อัตโนมัติแบบ Sleep-Safe โดยไม่เพิ่มตารางคิวที่ 11 | เพิ่มเพียง 5 คอลัมน์ + 3 Index: `ExportEntity.(nextResearchAfter, lastResearchRunId)` + `ExportResearchArtifact.(sourceChannel, agentRunId, rejectionReason)` + `provider="ANTIGRAVITY_LOCAL_AGENT"` ใน Cache/UsageLog |

---

## Part 3: ระบบธรรมาภิบาลข้อมูลข้ามแหล่ง (Multi-Source Conflict, Deduplication & Operational Guardrails)

### 3.1 Field-Level Trust Precedence Matrix (8 ลำดับชั้นความน่าเชื่อถือ & กฎ 4 ข้อ)

ทุกแหล่งข้อมูลทั้ง API ภายนอก, CSV ใบตราส่ง, ฐานข้อมูลรัฐ, ทีมขาย CRM และ Local Antigravity AI Cron ต้องผ่านฟังก์ชันกลางตัวเดียวคือ `mergeEntityFields()` ใน `src/lib/plan/core/survivorship-merger.ts` ภายใต้ลำดับความน่าเชื่อถือ **8 ระดับ**:

> **`T1 HUMAN_LOCKED (100)` > `T2 GOV_FDA (90)` > `T3 CUSTOMS_BL (85)` > `T4 CORP_REGISTRY (80)` > `T5 VERIFIED_CONTACT_API (70)` > `T6 GOOGLE_PLACES (60)` > `T7 ANTIGRAVITY_LOCAL_AGENT / WEB_GEMINI_API (40)` > `T8 HEURISTIC (20)`**

**กฎเหล็ก 4 ข้อ (Universal Survivorship Laws):**
1. **Lock Law:** ทุกฟิลด์ที่อยู่ใน `ExportEntity.lockedFields` หรือ `ExportEntityContact.lockedFields` **ห้ามแหล่งอัตโนมัติ (`T2–T8`) แก้ไขโดยเด็ดขาด** (บันทึกไว้เฉพาะใน `ExportEntitySource` หรือ `ExportResearchArtifact` เพื่อ Audit เท่านั้น)
2. **No Null-Clobber Law:** ห้ามแหล่งอัตโนมัติ (`T2–T8`) เขียน `null` หรือ `""` ทับค่าที่มีอยู่เดิม หากเว็บไซต์เข้าไม่ได้ (403/5xx/Timeout) ให้บวก `websiteFailCount` เท่านั้น ห้ามลบ `website`
3. **Higher-Wins / Fill-If-Null Law:** แหล่งที่มี Rank ต่ำกว่าสามารถ **เติมเฉพาะฟิลด์ที่ยังเป็น `null`** (และไม่ถูกล็อกและผ่าน Validation) เท่านั้น ห้ามเขียนทับฟิลด์ที่ `fieldProvenanceJson[field].rank` สูงกว่า หาก Rank เท่ากันให้เขียนทับได้เฉพาะเมื่อ `fetchedAt` ใหม่กว่าและค่าไม่ว่าง
4. **System-of-Record Isolation Law:** `T7`/`T8` (AI และ Heuristic) **ไม่มี Code Path สำหรับเขียนลง** `ExportFdaRegistration`, `ExportCustomsShipment`, `ExportEntityAlias(isAuthoritative=true)`, `provenOriginsJson` หรือ `outreachStatus`/`crmContactId`

| ตารางและฟิลด์ | ลำดับความน่าเชื่อถือเฉพาะฟิลด์ | เติมได้เมื่อเป็น `null` | เขียนทับค่าเดิมที่ไม่ใช่ `null` ได้เมื่อ | ห้ามแตะโดยเด็ดขาด |
|---|---|---|---|---|
| `ExportEntity.canonicalName`, `normalizedName` | `T1 > T4 > T2 > T3 > T6 > T7 > T8` *(ชื่อจดทะเบียนนิติบุคคลชนะชื่อย่อบน B/L)* | `T1–T8` | Rank สูงกว่าเท่านั้น (ชื่อเดิมย้ายไปเก็บใน `ExportEntityAlias` เป็น `DBA_NAME`/`BL_CONSIGNEE`/`FDA_NAME`) | `T7–T8` ห้ามทับ `T1–T6` |
| `ExportEntity.verificationStatus` | Monotonic: `T1 (HUMAN_VERIFIED)` / `T2 (VERIFIED_GOV)` / `T3 (VERIFIED_BL)` > `T4–T6` > `T7 (UNVERIFIED_AI)` | แถวใหม่เริ่มตาม Tier ของแหล่ง (`T7` = `UNVERIFIED_AI`) | เลื่อนขั้นขึ้นเท่านั้น (`UNVERIFIED_AI → VERIFIED_BL/VERIFIED_GOV/HUMAN_VERIFIED`) | `T7–T8` ห้ามเลื่อนขั้นตัวเองหรือลดระดับแถวที่ Verify แล้ว |
| `ExportEntity.importExperience` | บันไดเลื่อนขึ้นทางเดียว: `PROVEN_FDA (5) > PROVEN_BL (4) > PROVEN_WEB (3) > LIKELY (2) > LOW (1) > UNKNOWN (0)` | `T1–T8` (`T7` จำกัดสูงสุด `LIKELY` ระหว่าง `PENDING_REVIEW`; ขึ้น `PROVEN_WEB` หลังคนอนุมัติ) | เลื่อนขึ้นทางเดียว (`T1` เท่านั้นที่แก้ลงได้) | `T7–T8` ห้ามตั้ง `PROVEN_FDA`/`PROVEN_BL` หรือลดขั้น |
| `ExportEntity.entityRole`, `factoryFit`, `obmFit`, `oemFit` | `T1 > T2/T3 (พื้นขั้นต่ำ IMPORTER_DISTRIBUTOR) > T7 > T6 > T8` | `T1–T8` | `T1` เสมอ; `T7` อัปเดต `T8`/ผล `T7` เก่าได้ (ถ้าไม่ล็อก) แต่ห้ามลดระดับ `IMPORTER_DISTRIBUTOR` จาก `T2/T3` | `T6`/`T8` ห้ามทับ `T1`/`T2`/`T3`/`T7` |
| `ExportEntity.website`, `rootDomain` | `T1 > T4 > T5 > T6 > T7 > T8` | `T1–T7` (ต้องผ่าน `SKIP_DOMAINS` + HTTP 200 + ตรงประเทศ/แบรนด์) | Rank สูงกว่าเท่านั้น | ห้ามโดเมน Marketplace/Social; ห้ามแหล่งอัตโนมัติตั้งเป็น `null` |
| `ExportEntity.address`, `city` | `T1 > T4 > T2 > T6 > T3 > T7` | `T1–T7` (ต้องผ่าน `isLocationStrictlyInCountry`) | Rank สูงกว่าเท่านั้น (`T4` ที่อยู่จดทะเบียนชนะพิกัด `T6` และชื่อท่าเรือ `T3`) | `T7` ห้ามทับ `T1–T6`; ปฏิเสธที่อยู่ข้ามประเทศ |
| `ExportEntity.phone`, `whatsappDigits` | `T1 > T5 > T6 > T4 > T2 > T7` | `T1–T7` (ผ่าน E.164 `libphonenumber-js` + รหัสประเทศตรง) | Rank สูงกว่าเท่านั้น | `T7` ห้ามทับ `T1–T6` |
| `ExportEntity.generalEmail` | `T1 > T5 (VERIFIED) > T7 (Role Inbox ตรง rootDomain เท่านั้น) > T6` | `T1, T5, T7` (`T7` ได้เฉพาะโดเมนบริษัท) | Rank สูงกว่าเท่านั้น | `T7` ห้ามเขียนฟรีเมล (`gmail.com`) หรือทับ `T1`/`T5` |
| `ExportEntity.qualificationSummaryTh`, `aiOriginsJson` | `T1 > T7 > T8` | `T1, T7, T8` | `T1` หรือ `T7` ที่ใหม่กว่าและผ่าน Gate (ถ้าไม่ล็อก) | ห้ามเขียนลง `provenOriginsJson` เด็ดขาด |
| `ExportEntity` Rollups (`totalActiveFdaSkus`, `totalBlShipments*`, `totalBlValueUsd*`, `fdaHsCountsJson`, `blHsCountsJson`, `provenOriginsJson`, `lastFdaDate`, `lastShipmentDate`, `baseFitScore`) | **System-Computed Only** (`recomputeExportEntityRollups()` ใต้ `SELECT ... FOR UPDATE`) | คำนวณจาก `ExportFdaRegistration` + `ExportCustomsShipment` (`consigneeRole="IMPORTER"`, `canonicalShipmentId IS NULL`) + `APPROVED` `ExportCountryBrandEntity` | คำนวณใหม่แบบ Transactional เมื่อตารางลูกเปลี่ยน | **ห้ามทุก API ดิบ และ `T7/T8` เขียนตรงทุกกรณี** |
| `ExportEntityAlias` (`isAuthoritative=true`) | `T1, T2, T4` เท่านั้น (`SG_UEN`, `UK_CH`, `AU_ABN`, `PH_LTO`, `MY_SSM`) | `T1, T2, T4` | `T1` เท่านั้น (ถ้าพบคีย์ทางการขัดแย้งกัน ห้าม Auto-Merge!) | `T3, T5, T6, T7, T8` ห้ามตั้ง `isAuthoritative=true` |
| `ExportFdaRegistration` | `T2 (GOV_FDA)` เท่านั้น | `T2` | `T2` sync + Expiry Sweep (`lastSeenInSyncAt`) | **`T3, T4, T5, T6, T7, T8` ZERO WRITE ACCESS** |
| `ExportCustomsShipment` | `T3 (CUSTOMS_BL)` เท่านั้น | `T3` | `T3` (`providerRowKey` + `canonicalShipmentId`) | **`T2, T4, T5, T6, T7, T8` ZERO WRITE ACCESS** |
| `ExportCountryBrandEntity` | อยู่ร่วมกันแยกแถวตาม `(countryCode, normalizedBrand, entityId, evidenceType)` | `T2` (`FDA_*`, `APPROVED`), `T3` (`BL_BRAND_RECENT`, `APPROVED`), `T7` (`AI_RESEARCH_CITED`, `PENDING_REVIEW`, score ≤75) | อัปเดตเฉพาะแถว `evidenceType` ของตน; เมื่อ `T2`/`T3` มาถึงให้มาร์ก AI Artifact เดิมเป็น `SUPERSEDED` | `T7` ห้ามเขียน `FDA_*`/`BL_*` หรือ `reviewStatus="APPROVED"` |
| `ExportEntityContact.email`, `emailStatus`, `verifiedAt`, `jobTitle`, `linkedinSlug` | `T1 > T5 (VERIFIED) > T4/T2 > T7 (UNVERIFIED)` | `T1–T7` (`T7` บังคับ `UNVERIFIED`, `verifiedAt=null`, ตรงโดเมนบริษัท) | Rank สูงกว่าเท่านั้น; อีเมล `VERIFIED` ห้ามถูกทับด้วย `UNVERIFIED` | `T7` ห้ามตั้ง `emailStatus="VERIFIED"` หรือ `verifiedAt != null` |
| `ExportEntityContact.outreachStatus`, `crmContactId` | `T1 (HUMAN/CRM)` เท่านั้น | ค่าเริ่มต้น `"NEW"` / `null` | ผู้ใช้ CRM / `push-crm` เท่านั้น | **`T2–T8` ห้ามแตะหรือรีเซ็ตเด็ดขาด** |

---

### 3.2 Entity Resolution, Unicode Normalization, Soft-Merge & Anti-Zombie Rules

1. **Unified Unicode/NFD Entity Normalizer (`src/lib/plan/core/entity-normalizer.ts`):**
   - ใช้ Unicode NFD folding + ลบ Combining Diacritics เพื่อให้ภาษาเวียดนามถูกต้อง (`"Công ty TNHH Mỹ Phẩm"` → `"my pham"` แทนที่จะพังเป็น `"c ng ty tnhh m ph m"`).
   - **รักษาอักษร Non-Latin (Arabic / Japanese / Chinese / Thai)** แทนการตัดทิ้งจนเหลือสตริงว่าง `""`.
   - ตัด Legal Suffixes ข้ามประเทศครบชุด: `sdn bhd`, `pte ltd`, `private limited`, `l.l.c.`, `llc`, `inc`, `corp`, `pt`, `cv`, `tnhh`, `cong ty`, `jsc`, `pty ltd`, `co ltd`, `(m)`, `(s)`.
2. **Hardened PSL Domain Extractor & `SKIP_DOMAINS` Blocklist:**
   - ใช้ `tldts` (หรือตาราง Multi-level ccTLD ที่รองรับ `.com.my`, `.com.sg`, `.co.id`, `.my.id`, `.co.jp`, `.or.jp`, `.com.ph`, `.com.vn`, `.com.au`, `.co.uk`) เพื่อดึง `rootDomain` จริง.
   - บล็อกโดเมน Marketplace, Social, Chat และ Free Email ออกจาก `rootDomain` และ AI Citations 100%: `shopee.*`, `shope.ee`, `lazada.*`, `tokopedia.com`, `blibli.com`, `salla.sa`, `zid.store`, `amazon.*`, `noon.com`, `tiktok.com`, `facebook.com`, `instagram.com`, `youtube.com`, `wa.me`, `zalo.me`, `linktr.ee`, `gmail.com`, `yahoo.com`, `hotmail.com`, `outlook.com`.
3. **Soft-Merge Tombstone & Alias Preservation (หยุดวงจร Zombie Duplicate):**
   - เมื่อรวมบริษัทซ้ำ `B → A`: เปลี่ยน `B.status = "MERGED"`, `B.mergedIntoEntityId = A.id`, บันทึก `mergedAt`/`mergedById`/`mergeReason`, ย้าย `ExportEntityAlias`, `ExportEntitySource` (เก็บ `originalEntityId = B.id`), `ExportFdaRegistration`, `ExportCustomsShipment`, `ExportCountryBrandEntity`, `ExportEntityContact` ไปยัง `A` ภายใน `$transaction` และเก็บชื่อ/โดเมนเก่าของ `B` เป็นแถวใน `ExportEntityAlias` ของ `A`.
   - **Authoritative Conflict Guard:** หาก `A` และ `B` ถือ `ExportEntityAlias(isAuthoritative=true)` คนละค่าใน `keyType` เดียวกัน (เช่น `SG_UEN` ต่างกัน) ระบบต้อง **ห้าม Auto-Merge** และตั้ง `verificationStatus = "FLAGGED_CONFLICT"` เพื่อส่งให้คนตรวจ.
   - ครั้งต่อไปที่มี B/L หรือ FDA ส่งชื่อเก่าของ `B` เข้ามา ตัว Resolver จะค้นเจอใน `ExportEntityAlias` (หรือตาม `mergedIntoEntityId` จนถึง `ACTIVE` root) แล้วผูกเข้ากับ `A` ทันทีโดยไม่สร้างซ้ำ.
4. **Contact Survivorship & CRM Bridge (`push-crm`):**
   - แยก `PERSON` vs `ROLE_INBOX` (อนุญาต `fullName = null` สำหรับ `purchasing@`, `import@`), คัดกรอง Placeholder เช่น `"Executive Contact"` ทิ้งตั้งแต่ตอน ingest/backfill.
   - จับคู่คนด้วย `emailNormalized` หรือ `linkedinSlug` (Prisma-native `@@unique` แบบ `NULLS DISTINCT`) และเก็บ `employmentStatus` (`ACTIVE | DEPARTED | BOUNCED_LEFT`) พร้อม `@@index([linkedinSlug])` เพื่อรองรับการตรวจจับการย้ายงานใน DB-3.
   - **`push-crm` แบบคำนึงถึงประเทศและกันสร้าง Deal ซ้ำ:** ค้นหา `Company` ด้วย `(normalizedName, country)` แทนการจับคู่ชื่อข้ามประเทศ, ใช้ `ExportEntity.crmCompanyId` แบบ non-unique (รองรับหลายสาขาอย่าง `DKSH MY` + `DKSH SG` ผูก 1 `Company`), และตรวจ `Opportunity` เดิมก่อนสร้างทุกครั้งเพื่อป้องกันการกดคลิกซ้ำแล้วเกิด Deal ซ้ำ.

---

### 3.3 B/L Cross-Provider Deduplication, Forwarder/Bank Filter & FDA Integrity

1. **B/L Deduplication 2 ชั้น (ไม่นับซ้ำข้ามผู้ขาย + ไม่ทำ Split-Container หาย):**
   - **ชั้นที่ 1 (Within-Provider Exact Key):** ใช้ `@@unique([sourceProvider, providerRowKey])` ที่อ้างอิงเลข B/L + ใบขน + เลขบรรทัด (`billOfLadingNo`, `declarationNo`, `lineItemNo`) หรือ row fingerprint ภายในไฟล์/API ของผู้ขายรายนั้น ทำให้ตู้ Split-Container วันเดียวกันสินค้าเดียวกันไม่ถูกตัดทิ้ง.
   - **ชั้นที่ 2 (Cross-Provider Fuzzy Reconciliation):** เมื่ออัปโหลดข้อมูลจากหลายผู้ขาย (เช่น `SEAIR_CSV` + `VOLZA_API` ที่วันเรือเข้า/ออกต่างกัน ±7–14 วัน และใช้ `CIF` vs `FOB` หรือ `NET` vs `GROSS`) ตัว Reconciler จะจับคู่ตาม `(originCountry, destinationCountry, importerEntityId, normalizedExporter, declaredHs6, ±14d, weight ±5%)` แล้วมาร์กแถวรองด้วย `canonicalShipmentId = primary.id` — ทุกการคำนวณ Rollup จะนับเฉพาะแถวที่ `canonicalShipmentId IS NULL` (ตัดปัญหามูลค่านับซ้ำ 2x ขาด 100%).
2. **Bank / Forwarder / NVOCC Filter & `notify_party` Promotion:**
   - คัดแยก `consigneeRole` เป็น `BANK_LC` (เช่น `"TO THE ORDER OF BDO UNIBANK"`), `FORWARDER_BROKER` (เช่น DHL, Kuehne+Nagel, DB Schenker, Royal Cargo, Gemadept), `CONSOLIDATOR`, `MASKED`.
   - หาก `consignee` เป็นธนาคารหรือ Forwarder และมี `notifyPartyRawName` ที่เป็นบริษัทนำเข้าจริง ให้โปรโมต `notifyPartyRawName` มาจับคู่ `importerEntityId`; หากไม่มี ให้คง `importerEntityId = null` เพื่อไม่ให้ Forwarder ถูกนับเป็น `PROVEN_BL` Importer.
3. **HS6 & Brand Normalization ที่ถูกต้อง:**
   - เก็บแยก `declaredHs6` (ตามใบขน) และ `inferredHs6` (จำแนกจาก `productDescription` เพื่อดึงสินค้า `"BODY SCRUB"` / `"KERATIN HAIR MASK"` ออกจากถังใหญ่ HS `330499`).
   - แก้ลำดับเงื่อนไข `classifyCosmeticHs6()` ไม่ให้ `"Whitening Body Treatment"` หรือ `"Hair Removal Cream"` หลุดเข้า `330590` และให้ `"Shower Cream Scrub"` ตรงตามหมวดสครับ (คงกฎ `facial foam → 340111` ตาม `constants.ts:62`).
   - ใช้ `normalizeBrandKey()` + `BRAND_ALIAS_MAP` + `GENERIC_BRAND_STOPWORDS` ร่วมกันทั้งระบบ (แทน `.includes()` แบบไม่มีขอบเขตคำใน `CountryDetailDrawer.tsx` และหยุดคัดลอก `seller`/`pageName` จาก `tiktok_ads`/`meta_ads` มาใส่คอลัมน์ `brand`).
4. **FDA Sync & Expiry Sweep (`MY_NPRA` & `SG_HSA`):**
   - `MY_NPRA`: เปลี่ยนมาใช้ `csv-parse/sync` (แก้ปัญหาคอลัมน์เลื่อนเมื่อเจอ `,,`) และรัน `THAI_COSMETIC_BRAND_REGEX` เฉพาะคอลัมน์ชื่อสินค้า (ไม่รันใส่ชื่อบริษัท).
   - `SG_HSA`: ดึงแบบ Paginated ครบทั้ง **4,064 Thai SKUs** (ปลดล็อกขีดจำกัดเดิม 4 หน้า / `.slice(0, 60)`) โดยใช้ `recordKey = "hsa:" + sha256(normCompany|normBrand|normProduct)` และ `registrationNo = null`.
   - **Expiry Sweep:** ทุกครั้งที่ซิงก์ประเทศ/หน่วยงานใดสมบูรณ์ ให้มาร์ก `lastSeenInSyncAt = syncStartedAt` บนแถวที่ยังพบ และอัปเดตแถวเก่าที่ไม่พบแล้วให้เป็น `status = "EXPIRED"` พร้อมลดอันดับ `ExportCountryBrandEntity` (`FDA_EXPIRED`) เพื่อไม่ให้อดีตตัวแทนจำหน่ายเก่าแซงหน้าตัวแทนปัจจุบัน.
5. **Transactional Rollups & Date Safety:**
   - ทุกคอลัมน์วันที่ทั้ง 5 จุด (`ExportEntity.lastFdaDate`, `ExportEntity.lastShipmentDate`, `ExportFdaRegistration.notifiedDate`, `ExportFdaRegistration.expiryDate`, `ExportCustomsShipment.shipmentDate`, รวมถึง `ExportResearchArtifact.evidencePublishedAt`) ใช้ `DateTime @db.Date` ผ่านตัวแปลง `parseIsoDateStrict()` ห้ามเทียบสตริงวันที่ดิบ.
   - `recomputeExportEntityRollups(entityIds)` รันใน `$transaction` ด้วยล็อกเรียงลำดับ `SELECT id FROM "ExportEntity" WHERE id = ANY($1) ORDER BY id FOR UPDATE` (ปลอดภัยบน Neon PgBouncer Transaction Pooling และไม่เกิด Deadlock).
   - คำนวณ `avgValuedShipmentUsd` ด้วย PostgreSQL `AVG("valueUsd") FILTER (WHERE "valueUsd" > 0 AND "canonicalShipmentId" IS NULL)` (เทียบเท่า `SUM("valueUsd") FILTER (...) / NULLIF(COUNT("valueUsd") FILTER (WHERE "valueUsd" > 0 AND "canonicalShipmentId" IS NULL), 0)` — แก้บั๊ก `valueHits` เดิมที่หารด้วยจำนวน shipment รวมจนค่าเฉลี่ยต่ำเกินจริง 2–5 เท่า และหลีกเลี่ยง `COUNT(boolean)` ที่นับค่า `FALSE` รวมด้วยใน PostgreSQL) และคำนวณ `baseFitScore` แบบไม่ขึ้นกับ Filter (นำ HS Filter Boost มาคำนวณตอนอ่านใน `plan-snapshot.ts`).

---

### 3.4 5-Layer AI Anti-Hallucination & Quarantine Gate (ภายใน `scripts/export-agent-job.ts ingest`)

ข้อมูลทุกชิ้นที่มาจาก AI (`LOCAL_ANTIGRAVITY_CRON` หรือ `WEB_GEMINI_API`) ต้องผ่านด่านตรวจเชิงโค้ดแบบ Deterministic **ครบทั้ง 5 ชั้น** ก่อนแตะ Neon DB:

1. **Layer 1 — Strict Zod v4 Schema & Noise Filter:**
   - ตรวจ `runId`, `lockToken`, `jobType`, ISO-2 `countryCode`, Enum ที่อนุญาต, บังคับมี `citations[]` ≥ 1 URL ต่อทุกข้อกล่าวอ้างบริษัท/แบรนด์, จำกัดขนาด (`summaryTh <= 1500` ตัวอักษร, `structuredFindingsJson <= 16KB`, `citations <= 10` รายการ/ชิ้น) และตัด Noise/MNC/โรงงาน OEM/Placeholder (`isNonTargetMncOrNoise()`, `"Executive Contact"`, `"N/A"`).
2. **Layer 2 — Programmatic URL Reachability, Redirect Resolution & `SKIP_DOMAINS` Gate:**
   - ตัว CLI `ingest` บน Node แกะ Redirect Wrapper เป็น Final Canonical URL เอง, บล็อก Private/Loopback IP (SSRF) และตัด URL ที่อยู่ใน `SKIP_DOMAINS` ทิ้งทั้งหมด, ยิง HTTP `HEAD` (Fallback `GET`, Timeout 6s, ≤3 Redirects) ตรวจ `200 <= status < 400` + ไม่ติด CAPTCHA + ไม่ใช่ Soft-404 และตรวจการปรากฏของชื่อแบรนด์/บริษัทบนหน้า HTML ที่โหลดมาได้.
   - URL ที่ไม่ผ่านจะถูกคัดออกทันที หากเหลือ **0 Verified Non-Marketplace Citations → HARD REJECT** (บันทึก `ExportResearchArtifact(reviewStatus="REJECTED", rejectionReason="DEAD_URL_404" | "MARKETPLACE_ONLY_CITATION" | "BLOCKED_CAPTCHA")`, ห้ามสร้าง Entity หรือ Brand Link).
3. **Layer 3 — `evidencePublishedAt` 24-Month Staleness Gate:**
   - แปลงวันที่ด้วย `parseIsoDateStrict()` (`DateTime @db.Date`) และเทียบกับ HTTP `Last-Modified` / Article Meta Date เมื่อมี.
   - หลักฐานที่เก่ากว่า **24 เดือน** จะถูกติดธง `staleEvidence: true` และจำกัด `confidenceScore <= 45` (ป้องกันอดีตตัวแทนจำหน่ายปี 2021 ถูกเลื่อนขั้นเป็นตัวแทนปัจจุบัน).
   - หน้าเว็บที่ไม่ระบุวันที่รับได้ในระดับปกติเฉพาะกรณีเป็น **First-Party** (`urlHost` ตรงกับ `entity.rootDomain`); หากเป็น Third-Party ไม่ระบุวันที่ให้จำกัด `confidenceScore <= 50`.
4. **Layer 4 — Country-Consistency & Corporate Domain Gate:**
   - บังคับผ่าน `isLocationStrictlyInCountry({ targetCountryCode, address, phone, website })`, ปฏิเสธบริษัทไทยในประเทศ (`+66` / ที่อยู่ไทย) ที่ปลอมปนมาเป็นผู้นำเข้าต่างประเทศ, ตรวจเบอร์โทร E.164 ด้วย `libphonenumber-js`, และปฏิเสธอีเมล Contact ที่โดเมนไม่ตรงกับ `entity.rootDomain` (กันอีเมลมโน `@gmail.com` 100%).
5. **Layer 5 — Hard Quarantine & Write-Boundary Isolation:**
   - **Zero Code Path** ไปยัง `ExportFdaRegistration`, `ExportCustomsShipment` และ `ExportEntityAlias(isAuthoritative=true)`.
   - บังคับค่ากักกันทุกจุด: `ExportEntity(verificationStatus="UNVERIFIED_AI", importExperience="LIKELY")` สำหรับบริษัทใหม่, `ExportCountryBrandEntity(evidenceType="AI_RESEARCH_CITED", reviewStatus="PENDING_REVIEW", confidenceScore <= 75)`, `ExportEntityContact(emailStatus="UNVERIFIED", verifiedAt=null)` และ `ExportResearchArtifact(sourceChannel="LOCAL_ANTIGRAVITY_CRON", reviewStatus="PENDING_REVIEW", costUsd=0)`.
   - จะแสดงผลในระดับ Trusted UI ได้ **ก็ต่อเมื่อ Admin กด 1-Click Approve** ใน `/plan` เท่านั้น (หากกด Reject จะตั้ง `reviewStatus="REJECTED"` + Negative Cache **180 วัน** ใน `ExportApiCacheEntry`).

---

### 3.5 Split API Cache Lease + Append-Only Spend Ledger (`ExportApiCacheEntry` + `ExportApiUsageLog`)

- **Atomic `IN_FLIGHT` Lease (กันยิง API เสียเงินชนกัน + กันทับ Cache ที่ยังไม่หมดอายุ):** `withApiFetchCache()` ใช้ SQL อะตอมมิก `INSERT INTO "ExportApiCacheEntry" ... ON CONFLICT (provider, "endpointKey", "requestHash") DO UPDATE SET status = 'IN_FLIGHT', "lockToken" = $token, "lockExpiresAt" = NOW() + interval WHERE ("ExportApiCacheEntry".status != 'IN_FLIGHT' AND "ExportApiCacheEntry"."expiresAt" <= NOW()) OR ("ExportApiCacheEntry".status = 'IN_FLIGHT' AND "ExportApiCacheEntry"."lockExpiresAt" <= NOW())` — ป้องกันทั้งการเขียนทับ Cache Hit ที่ยังไม่หมดอายุและการยิง Apify (60s) / SerpApi (18s) ชนกันหลาย Request พร้อมกัน.
- **Strict Non-Null TTL Policy (`expiresAt` ห้าม `null`):**
  - `SUCCESS` (API เสียเงิน / AI Audit): `90–180 วัน`
  - `EMPTY` / `PERMANENT_ERROR` (เช่น `BLOCKED_CAPTCHA` / 404): `30 วัน` (กันการเผา Credit ซ้ำซากแต่ไม่ล็อกถาวร)
  - `TRANSIENT_ERROR` (5xx / Timeout): `15–60 นาที` พร้อมนับ `consecutiveErrors` — **กฎรักษาข้อมูลเดิม (Refresh-Failure Preservation):** หากเป็นการ Refresh รายการที่เคยเป็น `SUCCESS` แล้วเกิด `TRANSIENT_ERROR` **ต้องคง `responseSummaryJson` เดิมไว้** (ห้ามเขียนทับด้วยสถานะ error; ให้บันทึก error ลง `ExportApiUsageLog`, บวก `consecutiveErrors`, และเลื่อน `expiresAt` ออกไป 15–60 นาทีเท่านั้น)
  - Admin `REJECTED` (AI Brand Claim): `180 วัน`
- **Append-Only Financial Truth (`ExportApiUsageLog`):** ทุกครั้งที่ยิง API ภายนอกจริง (หรือรัน Local Cron ที่ `$0`) จะ `INSERT` แถวใหม่ลง `ExportApiUsageLog` เสมอ — ไม่มีคำสั่ง `UPDATE` หรือ `DELETE` ทำให้ยอดใช้จ่ายจริงและประวัติ Error ครบถ้วน 100% แม้ Cache จะถูก Refresh กี่รอบก็ตาม.

---

### 3.6 Neon PostgreSQL, Prisma 6, Next.js 16 & Vercel Operational Guardrails

7 ข้อบังคับด้านวิศวกรรมที่ต้องปฏิบัติคู่กับ Schema v2.1 เพื่อไม่ให้เกิดปัญหาบน Production:

1. **Prisma `Decimal` → `Number()` Serialization (Next.js 16 RSC/JSON):** คอลัมน์เงินและน้ำหนักทั้งหมด (`totalBlValueUsd*`, `avgValuedShipmentUsd`, `totalWeightKg`, `valueUsd`, `weightKg`, `creditsCharged`, `estimatedCostUsd`, `costUsd`) เป็น `Decimal` — ใน `plan-snapshot.ts` และ API Routes ทุกจุด **ต้องแปลงด้วย `Number(...)` ก่อนส่งข้าม Server→Client Component** เพื่อป้องกัน Next.js serialization error และป้องกัน JSON คืนค่าเป็น String.
2. **Bump `SCHEMA_VERSION` ใน `src/lib/prisma.ts`:** `src/lib/prisma.ts:24` แคช PrismaClient Singleton ด้วย `SCHEMA_VERSION = 'v15_sale_ready_ack_alerts_20261128'` — ใน DB-1 **ต้องอัปเดตเป็น `'v16_export_intelligence_v2_1_...'`** มิฉะนั้น warm dev/serverless globals จะโยน error `prisma.exportEntity is undefined`.
3. **Strict `select` ภายใต้ `relationJoins` & JSONB Egress Cap:** `prisma/schema.prisma` เปิดใช้ `previewFeatures = ["relationJoins"]` — ห้ามเรียก `prisma.exportEntity.findMany()` แบบไม่ระบุ `select` เพื่อไม่ให้ดึง `sourceSnapshotJson` / `structuredFindingsJson` ข้าม Neon Egress โดยไม่จำเป็น; จำกัดขนาด `sourceSnapshotJson <= 16KB`, `responseSummaryJson <= 4KB` และ **ห้ามเก็บ Raw HTML หรือ Jina Markdown ใน PostgreSQL เด็ดขาด**.
4. **Batched Bulk Ingestion (แก้ปัญหา Vercel Timeout & 4.5MB Payload Limit):** เลิกใช้ลูป `await prisma...upsert()` ทีละแถว (30,000 แถว × 25ms RTT = 750 วินาที เกิน Vercel Timeout แน่นอน) เปลี่ยนเป็น Batched `createMany` / multi-row `INSERT ... ON CONFLICT` ขนาด **`500–1,000` แถว/chunk** และรันไฟล์ B/L ขนาดใหญ่ (Stage 1: 10K–30K แถว) ผ่าน Local CLI (`tsx`) หรือ Chunked Upload.
5. **PostgreSQL `pg_trgm` GIN Index (DB-3) & Composite Indexes:** เพิ่ม `CREATE EXTENSION IF NOT EXISTS pg_trgm;` และ `CREATE INDEX IF NOT EXISTS "ExportCustomsShipment_productDescription_trgm_idx" ON "ExportCustomsShipment" USING gin ("productDescription" gin_trgm_ops);` ใน SQL Migration ของ DB-3 เพื่อให้ค้นคำว่า `"BODY SCRUB"` หรือ `"KERATIN"` ใน B/L 30,000 แถวได้ภายในไม่กี่มิลลิวินาที; ทุก Migration ต้องเป็นแบบ Additive (`IF NOT EXISTS`).
6. **Unified Monthly Budget Accounting (`src/lib/plan/config.ts`):** ยกเลิกการนับโควตาแบบ Non-atomic `findUnique → upsert` บน `ExportPlanApiConfig.searchApiUsedCount` เปลี่ยนมาคำนวณยอดใช้จ่ายรายเดือนตรงจาก `ExportApiUsageLog` (หรืออัปเดตแบบ Atomic SQL Increment) เพื่อให้มิเตอร์โควตาบนหน้า `/plan` ตรงกับบัญชีใช้จ่าย 100%.
7. **Zero-Downtime Cutover & Shared `src/lib/plan/core/*`:** โค้ดเดิมใน `src/lib/plan/` มี `import "server-only";` ซึ่งจะพังเมื่อรันบน Node/tsx CLI — ต้องแยก Logic บริสุทธิ์ทั้งหมดออกมาไว้ใน `src/lib/plan/core/*` (ไม่มี `"server-only"`) เพื่อให้ทั้ง Next.js Routes และ `scripts/export-agent-job.ts` ใช้โค้ดชุดเดียวกัน 100%; ตอน Cutover DB-1 ให้แก้ `/api/plan/importers/[id]/{qualify,enrich,analyze,push-crm}` พร้อมกันและรองรับ Fallback ค้นหาจาก `ExportEntityAlias(keyType="LEGACY_LEAD_ID")` ในช่วงเปลี่ยนผ่าน.

---

## Part 4: สถาปัตยกรรม Local Antigravity Scheduled Automation (Google One Ultra — `$0` AI Cost)

ออกแบบบนความสามารถจริงตามเอกสารทางการของ Antigravity (`"builtin": "schedule"` sidecars, `CRON_TZ=Asia/Bangkok`, Scoped `agent_permissions`) เพื่อให้ระบบวิจัยผู้นำเข้าทำงานอัตโนมัติบนเครื่อง Mac ของผู้ใช้ด้วยสิทธิ์ **Google One Ultra (`$0` ค่า AI API)** อย่างปลอดภัยสูงสุด

### 4.1 Single-Chokepoint CLI Architecture & Zero-Wildcard Security Boundary

หัวใจความปลอดภัยคือ **AI Agent ใน Scheduled Cron ห้ามเห็น `.env`, ห้ามอ่าน `prisma/schema.prisma`, ห้ามรัน `psql` หรือ Prisma ตรง และห้ามได้สิทธิ์ Wildcard ใดๆ** — ทุกการติดต่อฐานข้อมูลและดึงหน้าเว็บภายนอกถูกบีบผ่านจุดคอขวดเดียวคือ `scripts/export-agent-job.ts` ผ่าน 4 คำสั่งแคบๆ ใน `package.json` (ใช้ตัวโหลด env ในตัวของ Node 24 ไม่ต้องลง `dotenv`):

```json
{
  "scripts": {
    "export-job:claim": "node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/export-agent-job.ts claim",
    "export-job:fetch-page": "node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/export-agent-job.ts fetch-page",
    "export-job:ingest": "node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/export-agent-job.ts ingest",
    "export-job:sync-gov": "node --env-file-if-exists=.env.local --env-file-if-exists=.env --import tsx scripts/export-agent-job.ts sync-gov"
  }
}
```

**เกราะป้องกัน 5 ชั้นใน `sidecar.json`:**
1. **ไม่ใส่ `workspace_uris` ชี้ไปที่ `/Users/light/my-crm`:** เพราะ `workspace_uris` จะเปิดสิทธิ์อ่าน-เขียนทั้ง Repo (รวม `.env` ที่มีรหัสผ่าน DB และ API Keys).
2. **เปิดสิทธิ์ไฟล์เฉพาะโฟลเดอร์ Staging:** ให้เฉพาะ `write_file(/Users/light/my-crm/.export-agent-tmp)` (เพิ่ม `.export-agent-tmp/` ลง `.gitignore`; สิทธิ์ `write_file` ครอบคลุมการอ่านในโฟลเดอร์นั้นพอดีสำหรับส่งไฟล์ JSON ให้ `ingest`).
3. **Zero Wildcards:** ห้ามใส่ `command(*)`, `read_file(*)`, `write_file(*)`, `read_url(*)`, `mcp(*)` และห้ามอนุญาต `psql`, `npx prisma`, `curl`, `git`, `node -e` โดยเด็ดขาด.
4. **ไม่ต้องเปิด `read_url(*)`:** เพราะ `export-job:fetch-page` เป็น Node Script ที่ตรวจ SSRF + `SKIP_DOMAINS` + Anti-CAPTCHA ก่อนดึง HTML สาธารณะ / `r.jina.ai` (ตัดเหลือ ≤12KB Markdown) ให้ Agent อย่างปลอดภัย.
5. **การเปิดใช้งาน & POSIX Command Matching:** ไฟล์ Sidecar อยู่ที่ `~/.gemini/config/sidecars/<sidecar-id>/sidecar.json` โดยค่าเริ่มต้นจะถูก **ปิด (Disabled)** จนกว่าผู้ใช้จะกดเปิดเองในหน้า **Automations** (`sidecar://dashboard`) และสามารถสั่ง Test Run เพื่อตรวจสอบสิทธิ์ก่อนเปิดจริงได้; Log การทำงานถูกบันทึกอัตโนมัติที่ `~/.gemini/antigravity/sidecar_data/<sidecarId>/logs/`; คำสั่งใน Prompt ต้องระบุให้ Agent เรียก CLI แบบ Literal ตรงตัว (ห้ามใช้ `$(...)`, backticks หรือ brace expansion) เพื่อให้ Prefix Permission Matching ผ่านอัตโนมัติโดยไม่ติด Auto-Deny.

---

### 4.2 ตาราง 4 Scheduled Sidecar Jobs (`"builtin": "schedule"`, `CRON_TZ=Asia/Bangkok`)

ทุกงานใช้ `"builtin": "schedule"`, `"restart_policy": "always"`, **เปิด Conversation ใหม่ทุกรอบ** (ไม่ใส่ `--reuse-conversation` เพื่อไม่ให้ Context บวม), ตั้งเวลากลางวันเวลาประเทศไทยเพื่อตรงช่วงที่เปิด Mac ใช้งาน และจำกัด Batch เล็ก (~10–15 รายการ AI/วัน) เพื่อรักษาโควตา Google One Ultra ไว้ใช้งาน Interactive หลัก:

| # | Sidecar ID & `display_name` | ตารางเวลา (`CRON_TZ=Asia/Bangkok`) | Batch Cap | เป้าหมายหลัก & เครื่องมือที่ใช้ | `agent_permissions.access_grants` (Zero Wildcards) |
|---|---|---|---:|---|---|
| **1** | `export-brand-importer-discovery`<br>*"Export Brand-to-Importer Discovery"* | `CRON_TZ=Asia/Bangkok 15 10 * * *`<br>(ทุกวัน 10:15 น.) | **5** คู่ `(country, brand)` / รอบ | ตลาดที่ อย. ปิด (`PH, VN, ID, AE, SA, TW, AU, JP`): แบรนด์ไทยใน `ExportMarketListing` ที่ยังไม่มีลิงก์ `APPROVED` ใน `ExportCountryBrandEntity` — ใช้ `search_web` (`$0`) → เขียน JSON → `ingest` | `command(npm --prefix /Users/light/my-crm run export-job:claim)`, `command(npm --prefix /Users/light/my-crm run export-job:ingest)`, `write_file(/Users/light/my-crm/.export-agent-tmp)` |
| **2** | `export-website-deep-audit`<br>*"Export Distributor Website Deep Audit"* | `CRON_TZ=Asia/Bangkok 15 14 * * *`<br>(ทุกวัน 14:15 น.) | **5** บริษัท / รอบ | `ACTIVE` entities ที่มี `website != null` และ (`nextResearchAfter <= NOW()` หรือ `qualifiedAt IS NULL`) โดยจัดลำดับ `VERIFIED_GOV`/`VERIFIED_BL` และเว็บ SPA ก่อน — เรียก `fetch-page` (HTML → `r.jina.ai` fallback ≤12KB) → ประเมิน Role/Brands/Origins/OBM/OEM/สรุปไทย → `ingest` | `command(npm --prefix /Users/light/my-crm run export-job:claim)`, `command(npm --prefix /Users/light/my-crm run export-job:fetch-page)`, `command(npm --prefix /Users/light/my-crm run export-job:ingest)`, `write_file(/Users/light/my-crm/.export-agent-tmp)` |
| **3** | `export-contact-catalog-verifier`<br>*"Export Contact & Catalog Verifier"* | `CRON_TZ=Asia/Bangkok 30 16 * * 1,3,5`<br>(จ./พ./ศ. 16:30 น.) | **5** บริษัท / รอบ | บริษัท High-Fit (`baseFitScore >= 60` หรือ `VERIFIED_GOV`/`VERIFIED_BL`) ที่ยังขาด Role Inbox/WhatsApp หรือไม่ได้อัปเดตเกิน 180 วัน — ใช้ `search_web` + `fetch-page` หน้า `/contact`, `/about` เสนอ Role Inbox (`purchasing@`/`import@`) + เช็กเว็บใช้งานได้จริง → `ingest` | `command(npm --prefix /Users/light/my-crm run export-job:claim)`, `command(npm --prefix /Users/light/my-crm run export-job:fetch-page)`, `command(npm --prefix /Users/light/my-crm run export-job:ingest)`, `write_file(/Users/light/my-crm/.export-agent-tmp)` |
| **4** | `export-gov-registry-sync`<br>*"Export Free Gov Registry Sync"* | `CRON_TZ=Asia/Bangkok 0 11 * * 0`<br>(ทุกวันอาทิตย์ 11:00 น.) | Full Batched Sync (`500` แถว/chunk) | รัน Open Gov APIs/CSVs ฟรี (`MY_NPRA`, `SG_HSA`, `SG_ACRA`, `UK_CH` ถ้ามีคีย์, `AU_ABR` ถ้ามี GUID) พร้อม Expiry Sweep (`lastSeenInSyncAt`) **Mode A (Default):** `agentapi new-conversation` รัน `sync-gov` แล้วสรุปความเปลี่ยนแปลงเป็นภาษาไทย 5 บรรทัด (แบรนด์ไทยใหม่ / NOT หมดอายุเปลี่ยนตัวแทน) **Mode B (Zero-Token Option):** `"builtin": "schedule"` รัน `/usr/local/bin/npm --prefix /Users/light/my-crm run export-job:sync-gov` ตรงๆ (ใช้ 0 Ultra tokens) | **Mode A:** `command(npm --prefix /Users/light/my-crm run export-job:sync-gov)` เท่านั้น (**Mode B:** ไม่ต้องใช้ `agent_permissions`) |

#### ตัวอย่างไฟล์อ้างอิง `sidecar.json` (Job 2: `export-website-deep-audit`)

> หมายเหตุ: ตัวอย่างนี้เป็นแบบพิมพ์เขียว (ยังไม่ได้สร้างไฟล์จริงจนกว่าจะเริ่ม Phase DB-2 และได้รับอนุมัติ)

```json
{
  "builtin": "schedule",
  "args": [
    "CRON_TZ=Asia/Bangkok 15 14 * * *",
    "agentapi",
    "new-conversation",
    "--",
    "Run literal command: npm --prefix /Users/light/my-crm run export-job:claim -- --job website_deep_audit --limit 5 (do not use command substitution, backticks, or brace expansion). For each claimed entity, run npm --prefix /Users/light/my-crm run export-job:fetch-page -- --url <url> to inspect public pages, classify B2B distributor role, carried brands, origin countries, OBM/OEM fit, public corporate role emails matching rootDomain, and write a concise Thai summary. Never bypass CAPTCHAs or login walls. Write valid JSON payload to /Users/light/my-crm/.export-agent-tmp/<runId>.json and run npm --prefix /Users/light/my-crm run export-job:ingest -- --file /Users/light/my-crm/.export-agent-tmp/<runId>.json. Report concise Thai counts of accepted, quarantined, and rejected items."
  ],
  "restart_policy": "always",
  "display_name": "Export Distributor Website Deep Audit",
  "description": "Daily at 14:15 Asia/Bangkok, audits up to 5 distributor websites via public HTML/Jina Reader and ingests quarantined findings into Neon DB.",
  "agent_permissions": {
    "access_grants": [
      "command(npm --prefix /Users/light/my-crm run export-job:claim)",
      "command(npm --prefix /Users/light/my-crm run export-job:fetch-page)",
      "command(npm --prefix /Users/light/my-crm run export-job:ingest)",
      "write_file(/Users/light/my-crm/.export-agent-tmp)"
    ]
  }
}
```

---

### 4.3 ความปลอดภัยเมื่อ Mac ปิด/หลับ, พลาดรอบ Cron หรือดับกลางคัน (Sleep & Crash Idempotency)

1. **Mac หลับหรือปิดฝาตอนถึงเวลา Cron:** Local Antigravity `"builtin": "schedule"` จะหยุดตาม macOS sleep และ **ไม่ยิงซ้ำแบบ Burst-Replay** ตอนตื่นขึ้นมา แต่จะรันรอบถัดไปตามปกติ เนื่องจาก `claim` ดึงงานแบบ Dynamic จากฐานข้อมูล (`nextResearchAfter <= NOW()` หรือ `ExportApiCacheEntry` ที่ยังไม่ถูกทำ/หมดอายุแล้ว) แทนการผูกกับปฏิทิน รอบที่พลาดจึงแค่ขยับไปทำรอบถัดไป **ไม่มีงานสูญหายและไม่เกิด API Stampede** *(ผู้ใช้สามารถเปิด Antigravity Settings → Keep computer awake / Run in background เพิ่มได้หากต้องการ แต่ความถูกต้องของระบบไม่พึ่งพา 24/7 Uptime)*
2. **Job-Level Singleton Mutex + Per-Item `IN_FLIGHT` Lease (ไม่ใช้ตารางที่ 11):**
   - ขั้นแรก `claim` จอง Job Mutex ใน `ExportApiCacheEntry` (`provider="ANTIGRAVITY_LOCAL_AGENT"`, `endpointKey="job_mutex"`, `requestHash=sha256(jobName)`, `lockExpiresAt=NOW()+15m`) แบบอะตอมมิก — หากรอบก่อนหน้ายังรันอยู่ จะออกทันที (`claimed: []`)
   - ขั้นถัดมา `claim` จองงานย่อยไม่เกิน `limit` (5 รายการ) ใน `ExportApiCacheEntry` (`status="IN_FLIGHT"`, `lockToken=<uuid>`, `lockExpiresAt=NOW()+15m`, `expiresAt=NOW()+15m`) แล้วส่งคืน `{ runId, items: [{ itemKey, lockToken, ... }] }`
3. **พับฝา Mac หรือ Process ดับกลางคัน:**
   - จะไม่มีการเขียนครึ่งๆ กลางๆ ลงตาราง Entity ก่อนเรียก `ingest`; ใน `ingest` แต่ละรายการจะ Commit แยก Transaction ทีละชิ้น พร้อมตรวจ `lockToken` ตรงกัน แล้วเปลี่ยน `ExportApiCacheEntry` จาก `IN_FLIGHT` → `SUCCESS` (`expiresAt=NOW()+90d`) หรือ `EMPTY`/`PERMANENT_ERROR` (`30d–180d`) และอัปเดต `ExportEntity.nextResearchAfter`
   - รายการที่ยังไม่ได้ ingest จะหมดอายุ Lease อัตโนมัติหลัง **15 นาที** และถูกหยิบไปทำต่อในรอบถัดไปได้ทันที
   - การส่ง `ingest` ซ้ำด้วย `agentRunId` เดิมเป็น **Idempotent 100%** ด้วย `ExportResearchArtifact @@unique([sourceChannel, agentRunId])` และ `ExportEntitySource @@unique([sourceType, sourceRecordKey])`
   - `claim` ช่วยลบไฟล์ `.json` ค้างที่เก่ากว่า 24 ชม. ใน `.export-agent-tmp/` อัตโนมัติ และเมื่อ `ingest` จบจะปล่อย `job_mutex` โดยตั้ง `status = 'SUCCESS'` และ `expiresAt = NOW()` เพื่อให้รอบ Cron ถัดไปสามารถจอง `job_mutex` ใหม่ได้ทันทีภายใต้เงื่อนไข `WHERE` ด้านบน (หรือหมดอายุ `lockExpiresAt` 15 นาทีอัตโนมัติหากโปรเซสค้าง)

---

### 4.4 ขอบเขต Compliance & Anti-CAPTCHA (ห้ามเจาะ/ข้ามด่านทุกกรณี)

- **กฎเด็ดขาด:** ห้ามแก้ คลิกผ่าน รอเวลา คำนวณ หรือข้าม CAPTCHA (reCAPTCHA, hCaptcha, Cloudflare Turnstile, WAF JS challenges) หรือ Login Wall ด้วยเครื่องมือใดๆ ทั้งสิ้น (เบราว์เซอร์, `curl`, Jina, Proxy หรือ Cached URL Workarounds)
- **เกราะป้องกันใน `export-job:fetch-page`:** ตรวจเฉพาะ `http/https` + บล็อก Private/Loopback IP (SSRF) + ปฏิเสธ `SKIP_DOMAINS` + ตรวจ HTTP `403`/`429`/`503`, Header `cf-mitigated` และลายเซ็น HTML ของ CAPTCHA หากพบด่านกั้นให้ **หยุดทันที**, คืนค่า `{ status: "BLOCKED_CAPTCHA" }`, บันทึก `ExportApiCacheEntry(status="PERMANENT_ERROR", expiresAt=NOW()+30d)` และ `ExportApiUsageLog(errorCode="BLOCKED_CAPTCHA")` โดย **ไม่ยิงซ้ำรัวๆ และไม่ลบ `ExportEntity.website`**
- **การจำแนกกลุ่มพอร์ทัล (Portal Classification Matrix):**
  - **✅ Automated Open Portals (`sync-gov`):** `MY_NPRA` (`storage.data.gov.my`), `SG_HSA` & `SG_ACRA` (`data.gov.sg`), `UK_CH` (ฟรี API Key), `AU_ABR` (ฟรี GUID), `JP_NTA` (ฟรี API)
  - **✅ Public Web + Search Grounding (`Jobs 1–3`):** Antigravity `search_web` + เว็บไซต์ทางการของบริษัท (`/`, `/about`, `/brands`, `/contact`) + `r.jina.ai` เฉพาะเว็บ SPA สาธารณะที่ไม่ติด CAPTCHA/Login Wall
  - **⛔ Explicitly Blocked / Manual หรือ B/L-Only (ห้าม Scrape อัตโนมัติ):** `TW TFDA` (`cos.fda.gov.tw` — CAPTCHA/Privacy), `PH FDA` (`verification.fda.gov.ph` — Interactive Portal), `VN DAV` (`vnsw.gov.vn` — B2G Token), `ID BPOM` (`cekbpom.pom.go.id` — WAF/Interactive), `AE Montaji` (App-Only), `SA SFDA` (Interactive), LinkedIn/Facebook/Instagram Login Walls และ Shopee/Lazada Marketplaces

---

### 4.5 บทพิสูจน์การทำงานร่วมกันข้ามแหล่งข้อมูล (5 Multi-Source Coexistence Walkthroughs)

1. **สถานการณ์ที่ 1 — Local AI Cron เจอผู้นำเข้าแบรนด์ก่อน → 3 เดือนต่อมาอัปโหลด B/L CSV:**
   - *วันที่ 1:* Job 1 เจอ `Beauty Hub Philippines Inc.` เป็นตัวแทนจำหน่าย `A Bonne` (`PH`) พร้อม URL เว็บทางการที่ผ่าน Layer 2 → สร้าง `ExportEntity(verificationStatus="UNVERIFIED_AI", importExperience="LIKELY", website="https://beautyhub.com.ph", rootDomain="beautyhub.com.ph")`, `ExportEntityAlias(PH, DBA_NAME, "beauty hub", isAuthoritative=false)`, `ExportResearchArtifact(sourceChannel="LOCAL_ANTIGRAVITY_CRON", reviewStatus="PENDING_REVIEW")` และ `ExportCountryBrandEntity(PH, "a bonne", entityId, evidenceType="AI_RESEARCH_CITED", reviewStatus="PENDING_REVIEW")`.
   - *วันที่ 90:* B/L CSV ระบุ `"BEAUTY HUB PHILIPPINES INC."` นำเข้า HS `330730` (`A Bonne` จากโรงงานไทย มูลค่า `$42K`). ตัว Resolver จับคู่เจอ `ExportEntity.id` เดิมทันที (ไม่สร้างซ้ำ!) → `ExportCustomsShipment` เพิ่มแถวใหม่ → `mergeEntityFields` เลื่อนขั้น `verificationStatus → "VERIFIED_BL"`, `importExperience → "PROVEN_BL"`, คำนวณ Rollups (`totalBlShipments24m`, `totalBlValueUsd24m`, `provenOriginsJson=["TH"]`), สร้าง `ExportCountryBrandEntity(evidenceType="BL_BRAND_RECENT", reviewStatus="APPROVED")`, มาร์ก AI Artifact เก่าเป็น `SUPERSEDED` และ **ยังคงรักษา `website`, `qualificationSummaryTh`, `aiOriginsJson` ที่ AI หามาให้ครบ** (เพราะ B/L ไม่มีเว็บไซต์).
2. **สถานการณ์ที่ 2 — อย. มาเลเซีย `MY_NPRA` มีอยู่แล้ว → Local AI Cron ออดิทเว็บเจอแบรนด์เกาหลี/ญี่ปุ่น + Role Email:**
   - *ตั้งต้น:* `DATTASHREE SDN. BHD.` มีสถานะ `VERIFIED_GOV`, `PROVEN_FDA`, `18` Active `ExportFdaRegistration` SKUs, `provenOriginsJson=["TH"]`, `website=null`.
   - *Job 2 รัน:* พบ `https://dattashree.com.my`, ใช้ `fetch-page` อ่าน `/brands` และ `/contact` เจอแบรนด์ KR/JP และ `purchasing@dattashree.com.my`.
   - *ผลลัพธ์การ Merge:* ข้อมูลรัฐทั้งหมด (`canonicalName`, `VERIFIED_GOV`, `PROVEN_FDA`, `provenOriginsJson`, `ExportFdaRegistration`) **ไม่ถูกแตะ 100%** (`T7 < T2`). AI เติมเฉพาะฟิลด์ที่ว่างคือ `website`/`rootDomain` (ลงบันทึก Rank 40 ใน `fieldProvenanceJson`), อัปเดต `aiOriginsJson=["TH","KR","JP"]` และ `qualificationSummaryTh`, สร้าง `ExportEntityContact(contactType="ROLE_INBOX", emailNormalized="purchasing@dattashree.com.my", emailStatus="UNVERIFIED", verifiedAt=null)` และเก็บหลักฐานลง `ExportResearchArtifact(reviewStatus="PENDING_REVIEW")`.
3. **สถานการณ์ที่ 3 — AI Cron ไปเจอร้าน Shopee / Lazada / Instagram ที่อ้างว่าเป็น "Official Distributor of Yoko Thailand":**
   - Agent ส่ง Citation `https://shopee.ph/yoko-official-store` หรือ `https://instagram.com/yoko_ph`.
   - **Layer 2 Gate (`SKIP_DOMAINS`)** ตัดโดเมน Marketplace/Social ออกทั้งหมด เมื่อเหลือ **0 Verified Non-Marketplace Citations** ตัว `ingest` จะ **Hard Reject** ไม่สร้าง `ExportEntity` และไม่สร้าง `ExportCountryBrandEntity`, บันทึก `ExportResearchArtifact(reviewStatus="REJECTED", rejectionReason="MARKETPLACE_ONLY_CITATION")` และตั้ง `ExportApiCacheEntry(status="EMPTY", expiresAt=NOW()+30d)` กันการเสียเวลาค้นซ้ำ (ขยะรีเซลเลอร์ = 0%).
4. **สถานการณ์ที่ 4 — Cron รันซ้อนกัน 2 รอบ หรือพับฝา MacBook ดับกลางคัน:**
   - *รันซ้อน:* รอบกดมือตอน 10:14 จอง `ExportApiCacheEntry(endpointKey="job_mutex", status="IN_FLIGHT", lockExpiresAt=NOW()+15m)` สำเร็จ → รอบ Cron 10:15 พยายามจอง Mutex เดียวกันไม่สำเร็จจึงออกทันที (งานซ้ำ = 0).
   - *ดับกลางคัน:* หาก Mac หลับหลัง `ingest` ชิ้นที่ 1–2 จาก 5 ชิ้น: ชิ้นที่ 1–2 Commit ลง DB เรียบร้อยแล้ว (`SUCCESS`, `expiresAt=NOW()+90d`) ส่วนชิ้นที่ 3–5 ยังไม่เขียนอะไรลง Entity; หลังผ่านไป 15 นาที `lockExpiresAt` หมดอายุ รอบถัดไปที่ Mac ตื่นจะดึงเฉพาะชิ้นที่ 3–5 มาทำต่อ หากเผลอรัน `ingest` ซ้ำด้วย `agentRunId` เดิมระบบจะเป็น No-Op ทันที.
5. **สถานการณ์ที่ 5 — ทีมขายแก้เบอร์โทร / `entityRole` / `outreachStatus="REPLIED"` ด้วยมือ → สัปดาห์หน้า Google Places / Apollo / AI Cron รันซ้ำ:**
   - ตอนทีมขายบันทึกบนหน้า `/plan` ระบบเพิ่ม `"phone"` และ `"entityRole"` เข้า `ExportEntity.lockedFields` (`fieldProvenanceJson` Rank `100`) และล็อก `ExportEntityContact.email` + ตั้ง `outreachStatus="REPLIED"`.
   - สัปดาห์ต่อมา: Google Places (`T6`, Rank 60) ส่งเบอร์เก่ามา → ถูก `lockedFields` บล็อก (เก็บไว้แค่ใน `ExportEntitySource`). AI Cron (`T7`, Rank 40) เสนอ `entityRole="WHOLESALER"` → ถูก `lockedFields` บล็อก (บันทึกเป็น `conflictWarning` ใน `ExportResearchArtifact`). Apollo (`T5`, Rank 70) จับคู่เจอ `linkedinSlug` เดิม → คง `outreachStatus="REPLIED"` และอีเมลที่ล็อกไว้ เติมเฉพาะ `jobTitle` ที่ยังเป็น `null`. **ข้อมูลทีมขายไม่หายแม้แต่ตัวอักษรเดียว**

---

### 4.6 Admin 1-Click Review Queue Flow (คิวตรวจรับข้อมูล AI บน `/plan`)

เพื่อเชื่อมผลจาก Local Antigravity Cron (`$0`) เข้าสู่การใช้งานของทีมขายอย่างมั่นใจ 100% หน้า `/plan` จะมีแท็บ **AI Review Queue** ที่ดึงรายการ `ExportResearchArtifact(reviewStatus="PENDING_REVIEW")` และ `ExportCountryBrandEntity(evidenceType="AI_RESEARCH_CITED", reviewStatus="PENDING_REVIEW")`:

- **สิ่งที่ Admin เห็นในการ์ด 1 ใบ:** สรุปภาษาไทย (`summaryTh`), ลิงก์อ้างอิงที่ผ่านการตรวจ HTTP 200 แล้ว (`citationsJson`), ป้ายอายุหลักฐานจาก `evidencePublishedAt` (ขึ้นแถบเตือนสีเหลืองหากเก่ากว่า 24 เดือน), และ Diff ของฟิลด์หรือแบรนด์ที่ AI เสนอ
- **กด `Approve` (1 คลิก):** อัปเดต `reviewStatus = "APPROVED"`, `reviewedById`, `reviewedAt` → ปลดล็อกให้ `ExportCountryBrandEntity` ไปแสดงป้ายผู้นำเข้าใน `CountryDetailDrawer` (ติด Tag ชัดเจนว่าเป็นระดับ `AI Cited — Verified by Admin`) และสามารถเลือกเลื่อนขั้น `importExperience` (`LIKELY → PROVEN_WEB`) / `verificationStatus` (`UNVERIFIED_AI → HUMAN_VERIFIED`) ได้ทันที
- **กด `Reject` (1 คลิก):** อัปเดต `reviewStatus = "REJECTED"`, บันทึก `rejectionReason` และเขียน Negative Cache **180 วัน** ลง `ExportApiCacheEntry` เพื่อไม่ให้ Cron เสนอข้อมูลผิดชุดเดิมซ้ำอีก

---

## Part 5: แผนการพัฒนาแบบแบ่งระยะ (Phased Implementation Roadmap) & สรุปงบประมาณปีแรก

### แผนลงมือสร้าง 4 ระยะ (Lean, Zero-Downtime, Verified Every Slice)

1. **Phase 0 — Pre-DB-1 Foundation (1–2 ชม. — ล็อกความถูกต้องก่อนแตะข้อมูลจริง):**
   - เพิ่ม **10 ตาราง Schema v2.1** + Delta 3 จุด (`ExportMarketListing`, `Company`, `Contact`) ลงใน `prisma/schema.prisma` และสร้าง Additive SQL Migration (`IF NOT EXISTS`)
   - อัปเดต `SCHEMA_VERSION` ใน `src/lib/prisma.ts` (`v15_...` → `v16_export_intelligence_v2_1_...`)
   - แยก Pure Shared Logic ออกเป็น `src/lib/plan/core/*` (ไม่มี `import "server-only"`) และเขียน + Unit Test **5 ตัวช่วยหลัก**:
     1. `entity-normalizer.ts` (Unicode/NFD/Non-Latin/Multi-country suffixes) + `domain-extractor.ts` (PSL/ccTLD + `SKIP_DOMAINS`)
     2. `brand-normalizer.ts` (`normalizeBrandKey` + `BRAND_ALIAS_MAP` + `GENERIC_BRAND_STOPWORDS`) + แก้ Precedence `classifyCosmeticHs6()`
     3. `date-parser.ts` (`parseIsoDateStrict()` สำหรับ `DateTime @db.Date`)
     4. `survivorship-merger.ts` (`mergeEntityFields()` ตามตาราง 8-Tier + `lockedFields` + No Null-Clobber) + `rollup-recomputer.ts` (`SELECT ... FOR UPDATE`)
     5. `api-cache-lease.ts` (`withApiFetchCache()` บน `ExportApiCacheEntry` + Append-Only `ExportApiUsageLog`) พร้อมรวมการนับโควตารายเดือนใน `src/lib/plan/config.ts` ให้ตรงกับ `ExportApiUsageLog`
2. **Phase 1 — Milestone DB-1: Safe Backfill & `/plan` Cutover:**
   - รันสคริปต์ Backfill ย้าย 240 แถวจาก `ExportImporterLead` เข้า `ExportEntity` + `ExportEntityAlias(LEGACY_LEAD_ID)` + `ExportEntitySource` + `ExportEntityContact` (คัดกรอง `ECOM_SELLER` noise และ `"Executive Contact"` ทิ้ง)
   - รัน Fresh Raw Sync สำหรับ `MY_NPRA` (`csv-parse/sync` + กรองแบรนด์เฉพาะชื่อสินค้า + Batched Insert + Expiry Sweep) และ `SG_HSA` (Paginated ครบ **4,064 Thai SKUs**) ลง `ExportFdaRegistration` + `ExportCountryBrandEntity` *(ไม่ย้าย SKU เก่าจาก lead ที่ถูกตัดสตริงเหลือ 75 ตัวอักษร)*
   - Cutover `plan-snapshot.ts` (ใช้ `select` ชัดเจน + แปลง `Decimal` → `Number()` + คำนวณ HS Filter Boost ตอนอ่านบน `baseFitScore`), อัปเกรด `CountryDetailDrawer.tsx` (แสดง Multi-Importer Badges พร้อมระดับหลักฐาน `FDA`/`B/L`/`AI`), และอัปเดต `/api/plan/importers/[id]/{qualify,enrich,analyze,push-crm}` (รวม Country-aware `push-crm`, Opportunity Idempotency และ Fallback `LEGACY_LEAD_ID`)
3. **Phase 2 — Milestone DB-2: Local Antigravity AI Cron (`$0` Google One Ultra) + Free Gov Registries + Review Queue:**
   - สร้าง `scripts/export-agent-job.ts` (`claim | fetch-page | ingest | sync-gov`) ครบ **5-Layer Anti-Hallucination Gate**, เพิ่ม 4 scripts ใน `package.json`, และเพิ่ม `.export-agent-tmp/` ใน `.gitignore`
   - สร้างไฟล์ `sidecar.json` ทั้ง 4 งานใน `~/.gemini/config/sidecars/` (ผู้ใช้งานกดเปิดและรัน Test-Run ยืนยัน Permissions เองใน `sidecar://dashboard`)
   - เชื่อม Free Gov Registries (`SG_ACRA`, `UK_CH`, `AU_ABR`, `JP_NTA`) เข้า `sync-gov` รายสัปดาห์
   - เพิ่มหน้า **1-Click Admin AI Review Queue** ใน `/plan` และ (ทางเลือก) อัปเกรด `src/lib/ai/adapters/gemini.ts` (`tools: [{ google_search: {} }]` + `groundingMetadata`) เฉพาะการกดวิจัยสดบนเว็บ Vercel
4. **Phase 3 — Milestone DB-3: Customs B/L Vault & Optional Precision Contact Blitz (`Hunter` / `Apollo`):**
   - เพิ่ม SQL Migration สำหรับ `pg_trgm` GIN Index บน `ExportCustomsShipment.productDescription`
   - สร้าง Chunked CLI / Batch B/L Importer (`500–1,000` แถว/tx) พร้อม Bank/Forwarder/NVOCC Filter + `notify_party` Promotion + `providerRowKey` + Cross-Provider Fuzzy Reconciliation (`canonicalShipmentId`) แล้วนำเข้าชุดข้อมูล **Stage 1 One-Time B/L Dump (`$100–$390`)**
   - เพิ่ม Connector `Hunter.io` (Free 50/เดือน) และ `Apollo.io` (Optional 1-Month Blitz `$49–$65`) ผ่าน `ExportApiCacheEntry`/`ExportApiUsageLog` พร้อม Contact Survivorship และตัวตรวจจับการย้ายงานข้ามบริษัทด้วย `linkedinSlug`

---

### สรุปงบประมาณรวมปีแรก (Year-1 Total Budget Comparison)

| แนวทาง / ระยะการลงทุน | ข้อมูลและความสามารถที่ได้รับ | ต้นทุนปีแรก (USD / THB) | ความเป็นเจ้าของข้อมูล |
|---|---|---:|---|
| **เทียบกับ Enterprise Trade SaaS ทั่วไป**<br>*(TradeAtlas / Tendata / Panjiva + Apollo รายปี)* | ดู B/L ผ่านเว็บ + จำกัดยอดดาวน์โหลด + สัญญาผูกมัดรายปี | **`$4,500 – $15,000 / ปี`**<br>*(~฿155,000 – ฿520,000/ปี)* | **เช่าใช้ — หยุดจ่ายข้อมูลหายทันที** |
| **Stage 0 — Local Antigravity Cron (Google One Ultra) + Free Open Stack** | • Brand→Importer Discovery รายวัน (`~150/เดือน`, `search_web`)<br>• JS/SPA Website Deep Audit รายวัน (`~150/เดือน`, `fetch-page` + `r.jina.ai` ฟรี)<br>• Contact & Catalog Verification 3x/สัปดาห์ (`~60/เดือน`)<br>• Free Gov Sync รายสัปดาห์ (`MY_NPRA`, `SG_HSA`, `SG_ACRA`, `UK_CH`, `AU_ABR`)<br>• Hunter Free (`50 อีเมล/เดือน`) + ImportYeti Free (`US` B/L)<br>*(ตัดค่า API วิจัย SerpApi / Tavily / Exa / Firecrawl / Perplexity / Gemini Batch เหลือ 0)* | **`$0 / เดือน`**<br>*(ใช้ Google One Ultra เดิม; `WEB_GEMINI_API` เฉพาะกดมือบนเว็บ)* | **ถาวร 100% ใน Neon DB** (`ExportEntity`, `ExportResearchArtifact`, `ExportFdaRegistration`) |
| **Stage 1 — One-Time Customs B/L Dump** | ข้อมูลใบตราส่งจริงย้อนหลัง 18–24 เดือน `Origin=Thailand`, `HS 3304/3305/3401/3307` → `VN, PH, ID, NG, AU, JP, AE` (`10K–30K` แถว ผ่าน Seair / BillOfLadingData 1 เดือน / EximNext) | **`$100 – $390`**<br>*(จ่ายครั้งเดียวจบ)* | **ถาวร 100% ใน `ExportCustomsShipment`** |
| **Stage 2 — Optional 1-Month Contact Blitz** | ดึงอีเมลยืนยัน (`VERIFIED`) ของ `Import Manager / Purchasing Director / CEO` ครบ Top 300–500 Proven Importers ผ่าน Apollo Basic (`$65`) หรือ Hunter Starter (`$49`) 1 เดือนแล้วหยุดจ่าย | **`$49 – $65`**<br>*(จ่ายครั้งเดียวเมื่อพร้อมบุก)* | **ถาวร 100% ใน `ExportEntityContact`** |
| **รวมสถาปัตยกรรม SB Interlab (v2.1 + Local Cron)** | **Export Knowledge Graph 10 ตาราง + AI วิจัยอัตโนมัติรายวัน + B/L จริง + รายชื่อผู้จัดซื้อยืนยัน** | **`$149 – $455 / ปี`**<br>*(~฿5,200 – ฿16,000 — ประหยัด ~96%)* | **สินทรัพย์ถาวรของ SB Interlab 100% ต่อยอดทบต้นตลอดไป** |
