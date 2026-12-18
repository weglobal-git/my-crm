# Export Importer Data Architecture — Top 30 Thailand Export Markets & DBD-Equivalent Financial Blueprint

> เอกสารฉบับปรับปรุงตามทิศทางหลัก 2 ข้อ:
> 1. **โฟกัสเฉพาะ 30 ประเทศที่ไทยส่งออกเครื่องสำอางมากที่สุดจริง** (ดึงตรงจากฐานข้อมูล MOC ล่าสุด `2026-10` ครบทั้ง 9 พิกัด HS ของ SB Interlab)
> 2. **ไม่เดารายได้ต่อปีจากข้อมูล B/L ที่ไม่ครบ** — แต่ตรวจสอบข้อกฎหมาย **"แหล่งเช็คงบการเงินภาครัฐ (เทียบเท่า DBD DataWarehouse ของไทย)"** ทีละประเทศครบทั้ง 30 ประเทศ เพื่อให้เห็นภาพจริง 100% ว่าประเทศไหนมีงบจริงให้ดึง ประเทศไหนต้องซื้อรายฉบับ และประเทศไหนกฎหมายปิดเป็นความลับ

---

## 1. สถานะข้อมูลจริงวันนี้ในระบบ SB CRM (Live DB vs Top 30 MOC)

- ปัจจุบันฐานข้อมูลมี Active Importers รวม **366 บริษัท** (ใน 12 ประเทศ) — แต่มีถึง **105 บริษัท** อยู่ในประเทศนอก Top 30 (`NO` 35, `FI` 35 และอื่นๆ)
- ในกลุ่ม **Top 30 ประเทศที่ไทยส่งออกมากที่สุด**:
  - **19 จาก 30 ประเทศ ยังมี 0 บริษัทในระบบ** (รวมตลาดยักษ์ใน Top 10 อย่าง **ญี่ปุ่น #2, จีน #5, ลาว #8, เกาหลีใต้ #9, ฮ่องกง #10**)
  - **11 ประเทศที่มีข้อมูลแล้ว:** มีแหล่งรัฐ (`VERIFIED_GOV`) จริงเพียง **3 ประเทศ** (`SG` 113, `MY` 41, `FR` 35) ส่วนอีก 8 ประเทศ (`PH`, `AU`, `MM`, `VN`, `AE`, `ID`, `SA`) ยังมาจาก Google Places / AI เป็นหลัก

---

## 2. Diagram 1 (As-Is): 7 ช่องทางข้อมูล Importer ในระบบปัจจุบัน (`T1`–`T7`)

```mermaid
flowchart LR
    subgraph CH1["T1: Human Intake (Trust 100)"]
        M1["Manual Add Company\n(Exhibition / Business Card / Referral)"]
    end

    subgraph CH2["T2: Gov Cosmetic / FDA (Trust 90)"]
        G1["SG HSA Cosmetics\n(data.gov.sg — 163)"]
        G2["MY NPRA Cosmetics\n(data.gov.my — 71)"]
    end

    subgraph CH3["T3: Customs B/L (Trust 85)"]
        B1["B/L CSV Bulk Import (6 Providers)\nSeair / Volza / EximNext /\nTradeOrbit / ImportYeti / BoLData"]
        B2["B/L Live API (รอ Key)\nใช้พิสูจน์การนำเข้าจริง (ไม่ใช้เดารายได้)"]
    end

    subgraph CH4["T4: Gov Corp Registry (Trust 80)"]
        C1["SG ACRA (data.gov.sg — 109)"]
        C2["FR INSEE (35) / UK CH (รอ Free Key)"]
        C3["NO Brreg (35) / FI PRH (35) — นอก Top 30"]
        C4["Apify Wrapper (ID BPOM / NG)"]
    end

    subgraph CH5["T5: Contact Enrichment (Trust 70)"]
        E1["Website Scrape -> Hunter (90d)\n-> Apollo (180d) -> LinkedIn X-Ray"]
    end

    subgraph CH6["T6: Commercial Discovery (Trust 60)"]
        D1["Google Places B2B Search (112)"]
        D2["SearchAPI / SerpApi\n(Lazada / Watsons / Shopee / Amazon)"]
    end

    subgraph CH7["T7: AI Agent Research (Trust 40)"]
        A1["Antigravity Deep Research (48)\n+ Gemini Qualifier & Pitch"]
    end

    CORE["Entity Resolver & Deduplication\n+ Survivorship Merger\n(ExportEntity Schema v2.1)"]
    UI["/radar Workspace\nProgress Tracking + Market Intelligence"]

    CH1 --> CORE
    CH2 --> CORE
    CH3 --> CORE
    CH4 --> CORE
    CH5 --> CORE
    CH6 --> CORE
    CH7 --> CORE
    CORE --> UI
```

---

## 3. ความจริงของโลก: "DBD DataWarehouse" ใน 30 ประเทศที่ไทยส่งออกมากที่สุด

จากการตรวจสอบกฎหมายการเปิดเผยงบการเงินบริษัทเอกชนครบทั้ง **30 ประเทศอันดับแรกของไทย** พบข้อเท็จจริงสำคัญมากที่ต้องรู้ก่อนออกแบบระบบ:

```mermaid
flowchart TD
    TOP30["Top 30 Thailand Cosmetic Export Markets\n(ยอดส่งออกรวม ~฿60.3B / ปี)"]

    TOP30 --> TA["กลุ่ม A: มี DBD เปิดสาธารณะ / ฟรี API\n(5 ประเทศ + 1 เฉพาะรายใหญ่)"]
    TOP30 --> TB["กลุ่ม B: มี DBD แบบจ่ายรายฉบับ (ซื้อ AFS ได้ถูก!)\n(6 ประเทศ — 120 ถึง 500 บาท/บริษัท)"]
    TOP30 --> TC["กลุ่ม C: กฎหมายปิดงบบริษัทเอกชนเป็นความลับ\n(18 ประเทศ — ไม่มี DBD ให้ค้นงบได้!)"]

    TA --> TA_LIST["KR OpenDART (ฟรี API)\nGB Companies House iXBRL (ฟรี)\nRU bo.nalog.ru GIRO BFO (ฟรี)\nFR INPI Actes et Bilans (ฟรี)\nDE Unternehmensregister (เปิดสาธารณะ)\nNZ Companies Office (เฉพาะ Large > NZ$11M)"]

    TB --> TB_LIST["PH SEC Express AFS (~230-310฿/เจ้า)\nMY SSM Financial Comp. (~120-160฿/เจ้า)\nSG ACRA BizFile+ (~280-520฿/เจ้า)\nIN MCA Form AOC-4 / Tofler API\nBD RJSC / PK SECP (Paid e-Services)"]

    TC --> TC_LIST["ASEAN/Asia: MM, CN, VN, LA, HK, TW, ID, KH, BT\nDeveloped: JP, AU, US, IL\nMENA/Other: AE, SA, NG, MX, TZ\n(งบส่งเฉพาะสรรพากร — ห้ามเปิดสาธารณะ)"]
```

**ข้อเท็จจริงสำคัญเรื่อง Global Aggregators (`Moody's Orbis` / `D&B Direct` / `Creditsafe`):**
- **18 จาก 30 ประเทศ (60%)** กฎหมาย **ไม่อนุญาตให้สาธารณะค้นดูงบการเงินของบริษัทเอกชน** — แม้แต่ **ญี่ปุ่น (#2), ออสเตรเลีย (#3), สหรัฐฯ (#15), ฮ่องกง (#10), ไต้หวัน (#14), จีน (#5), เวียดนาม (#6), อินโดนีเซีย (#17)** ก็ไม่มี DBD DataWarehouse แบบไทย
- **Orbis (\$30K–\$100K+/ปี)** และ **D&B Direct** ไม่สามารถเสกงบตรวจสอบใน 18 ประเทศที่กฎหมายปิดลับได้เช่นกัน (มักแสดงเป็น N/A หรือตัวเลขประมาณการจากโมเดล/สัมภาษณ์)
- แต่ในตลาดสำคัญอย่าง **#1 ฟิลิปปินส์, #7 มาเลเซีย, #9 เกาหลีใต้, #11 อินเดีย, #12 สิงคโปร์, #13 UK, #18 รัสเซีย** เราสามารถเข้าถึง **งบตรวจสอบทางการ (Audited Financial Statements)** ได้ฟรี หรือจ่ายเพียง **120–500 บาทต่อบริษัท**!

---

## 4. ตาราง Master Matrix ครบทั้ง 30 ประเทศ (MOC `2026-10` — เรียง #1 ถึง #30)

| # | ประเทศ | ไทยส่งออก (ล้านบาท) | ใน DB ตอนนี้ | แหล่ง อย./เครื่องสำอางของรัฐ | แหล่ง DBD-Equivalent (งบการเงินรัฐ) | ข้อมูลที่ได้จริงจากรัฐ | ประเภทการเข้าถึงรายได้ |
| ---: | :--- | ---: | ---: | :--- | :--- | :--- | :--- |
| **1** | **Philippines (`PH`)** | **7,076** | 15 | FDA Verification (`verification.fda.gov.ph` — NN + Importer LTO, ติด CAPTCHA) | **SEC Express / CIFSS e-SEARCH** (`secexpress.ph`) | **งบตรวจสอบ AFS เต็มฉบับ** (รายได้, กำไร, สินทรัพย์, ผู้ถือหุ้น GIS) | 🟡 **ซื้อรายฉบับ (~230–310฿/เจ้า)** |
| **2** | **Japan (`JP`)** | **6,335** | 0 | PMDA / Prefectural License | **METI gBizINFO API** (ฟรี) + **FSA EDINET** (เฉพาะ Listed); เอกชนใช้ **TDB/TSR** | รัฐเปิดฟรี: **ทุนจดทะเบียน + จำนวนพนักงาน + ใบรับรอง** (งบ SME ปิด) | 🔴 **ปิดงบ SME** (ซื้อ TDB/TSR รายฉบับ) |
| **3** | **Australia (`AU`)** | **6,180** | 3 | **AICIS Register** (`industrialchemicals.gov.au` — ผู้นำเข้าทุกคนต้องจด!) | **ABR ABN Lookup** (ฟรี API) + **ATO Tax** (`data.gov.au` เฉพาะ ≥ A\$100M) | ชื่อ/สถานะ GST/AICIS (ASIC **ห้ามเปิดงบ Pty Ltd** แม้รายใหญ่) | 🔴 **กฎหมายปิดงบ Pty Ltd** |
| **4** | **Myanmar (`MM`)** | **5,649** | 22 | MM FDA (`fda.gov.mm` — ประกาศรายชื่อ `MN`) | DICA **MyCO** | ชื่อ, เลขทะเบียน, กรรมการ, สถานะ (งบเอกชนปิด) | 🔴 **ปิดงบเอกชน** |
| **5** | **China (`CN`)** | **5,375** | 0 | **NMPA** (`hzpba.nmpa.gov.cn` — ระบุ `境内责任人` บริษัทนำเข้าจีน) | SAMR / NECIPS (ผ่าน **Qichacha / Tianyancha**) | **ทุนจดทะเบียน + จำนวนพนักงานที่จ่ายประกันสังคมจริง** (งบเอกชนปิด) | 🔴 **ปิดงบเอกชน** (ใช้ประกันสังคม+ทุนวัดขนาด) |
| **6** | **Vietnam (`VN`)** | **4,800** | 16 | **DAV MOH** (`congbomypham.cqldvn.gov.vn` — ใบจดแจ้ง `Phiếu công bố`) | NBRP (`dangkykinhdoanh.gov.vn`) | ชื่อ, Tax code, ที่อยู่, ผู้แทนกฎหมาย (งบส่งสรรพากรเป็นความลับ) | 🔴 **ปิดงบเอกชน** (ซื้อ VietnamCredit เฉพาะตัวเต็ง) |
| **7** | **Malaysia (`MY`)** | **3,638** | 41 | **MY NPRA** (`data.gov.my` — **ต่อแล้ว!**) | **SSM e-Info / MYDATA** (`ssm-einfo.my`) | **งบตรวจสอบ 2–10 ปีย้อนหลัง** (รายได้, กำไรก่อน/หลังภาษี, สินทรัพย์) | 🟡 **ซื้อรายฉบับ (~120–160฿/เจ้า)** |
| **8** | **Laos (`LA`)** | **3,142** | 0 | FDD Laos (ไม่มีฐานข้อมูลเปิด) | MoIC **NED** | ชื่อ, เลขทะเบียน, หมวดธุรกิจ, ที่อยู่ (งบส่งสรรพากรปิดลับ) | 🔴 **ปิดงบเอกชน** |
| **9** | **South Korea (`KR`)** | **2,942** | 0 | **MFDS Open API** (`data.go.kr` ฟรี 10,000 req/day) | **OpenDART** (`opendart.fss.or.kr` — ฟรี API 10,000 req/day!) | **งบการเงิน IFRS ตัวจริง (JSON/XBRL)** ของบริษัทนอกตลาดที่ต้องตรวจบัญชี (สินทรัพย์ ≥ 12B KRW) | 🟢 **ฟรี REST API (เหมือน DBD!)** |
| **10** | **Hong Kong (`HK`)** | **2,739** | 0 | ไม่มี pre-market cosmetic FDA | **CR Open Data** (`data.gov.hk` ฟรี) + ICRIS | ชื่อ, สถานะ, กรรมการ, ผู้ถือหุ้น (กฎหมายยกเว้น Private Co. ไม่ต้องส่งงบ) | 🔴 **กฎหมายยกเว้นไม่ต้องเปิดงบ** |
| **11** | **India (`IN`)** | **2,268** | 0 | **CDSCO SUGAM** (`Form COS-2` Imported Cosmetics) | **MCA21 (`Form AOC-4`)** ผ่าน **Tofler API** | **งบ P&L และ Balance Sheet ทางการ** ของ Pvt Ltd ทุกแห่งในอินเดีย | 🟡 **Paid API ราคาย่อมเยา (Tofler/MCA)** |
| **12** | **Singapore (`SG`)** | **1,506** | 113 | **SG HSA** (`data.gov.sg` — **ต่อแล้ว!**) | **ACRA** (`data.gov.sg` ฟรี) + **BizFile+ Financial Profile** | ทุนจดทะเบียน/SSIC ฟรี; ซื้อ Financial Profile ได้งบ XBRL (รายได้/กำไร) | 🟡 **ซื้อรายฉบับ (~280–520฿/เจ้า)** |
| **13** | **United Kingdom (`GB`)** | **1,314** | 0 | OPSS SCPN (ปิดสาธารณะ) | **Companies House API** + **Daily Bulk iXBRL** (ฟรี!) | ชื่อ/กรรมการ/งบดุลทุกบริษัท + **Turnover/P&L สำหรับบริษัทกลาง-ใหญ่** | 🟢 **ฟรี API + Bulk iXBRL (ต่อโค้ดไว้แล้ว)** |
| **14** | **Taiwan (`TW`)** | **1,254** | 0 | **TFDA Open Data** (`data.gov.tw` — ฟรี CSV/JSON/XML) | MOEA **GCIS / Findbiz** (ฟรี) | **ทุนจดทะเบียนชำระแล้ว**, ที่อยู่, ผู้บริหาร (งบเอกชนไม่เปิด) | 🔴 **ปิดงบเอกชน** (เปิดเฉพาะ Listed ใน MOPS) |
| **15** | **United States (`US`)** | **1,198** | 0 | **FDA MoCRA Facility Portal** (21,000+ ราย Excel รายไตรมาส) | US SEC (เฉพาะ Listed) + **US CBP Public Manifests** | ชื่อ/ที่อยู่ Facility (ไม่มีกฎหมายบังคับบริษัทเอกชนเปิดรายได้) | 🔴 **กฎหมายไม่บังคับเปิดงบเอกชน** |
| **16** | **UAE (`AE`)** | **1,151** | 17 | **Dubai Municipality Montaji** (ทะเบียนเครื่องสำอางดูไบ) | DED / National Economic Register | ใบอนุญาตการค้า, กิจกรรม, สถานะ (งบ LLC ไม่เปิดสาธารณะ) | 🔴 **ปิดงบเอกชน** |
| **17** | **Indonesia (`ID`)** | **1,064** | 19 | **Satu Data BPOM API** (`satudata.pom.go.id` — **ฟรี Open API!** เลข `NA`) | **AHU Online** (`ahu.go.id`) | เลขทะเบียนเครื่องสำอาง + ชื่อผู้นำเข้าฟรี; AHU ขาย Profile ทุน/ผู้ถือหุ้น (งบปิด) | 🔴 **ปิดงบเอกชน** (BPOM API ฟรีหาตัวตนได้ดีมาก!) |
| **18** | **Russia (`RU`)** | **928** | 0 | EAC Declaration Registry | **FNS GIRO BFO** (`bo.nalog.ru`) | **งบการเงินเต็ม (รายได้/กำไร/สินทรัพย์)** ของบริษัทจำกัดรัสเซียเกือบทุกแห่ง! | 🟢 **ฟรี Public Portal + REST API (เหมือน DBD!)** |
| **19** | **Bhutan (`BT`)** | **769** | 0 | BAFRA / MoH | MoICE / MoF | ทะเบียนพาณิชย์พื้นฐาน (งบเอกชนปิดลับ) | 🔴 **ปิดงบเอกชน** |
| **20** | **New Zealand (`NZ`)** | **764** | 0 | EPA Cosmetic Rules | **NZBN API** (ฟรี) + **Companies Office** | ชื่อ/ที่อยู่/ติดต่อฟรี; **งบตรวจสอบเปิดฟรีเฉพาะบริษัท Large (> NZ\$11M)** | 🟢 **ฟรีเฉพาะบริษัท Large** |
| **21** | **Nigeria (`NG`)** | **573** | 0 | **NAFDAC Greenbook** (`greenbook.nafdac.gov.ng`) | CAC (`icrp.cac.gov.ng`) | ชื่อ, สถานะ, กรรมการ, รายชื่อสินค้าที่ขึ้นทะเบียน NAFDAC (งบต้องยื่นคำขอ) | 🔴 **งบเข้าถึงยาก (Restricted)** |
| **22** | **Israel (`IL`)** | **458** | 0 | MoH Cosmetics Registry | Corporations Authority | ชื่อ, กรรมการ, ทุนเรือนหุ้น (กฎหมายยกเว้นเอกชนไม่ต้องส่งงบให้ทะเบียน) | 🔴 **กฎหมายยกเว้นไม่ต้องเปิดงบ** |
| **23** | **Saudi Arabia (`SA`)** | **402** | 15 | **SFDA GHAD / eCosma** (`api.sfda.gov.sa` สารต้องห้าม) | MoC / **Qawaem** | Qawaem เก็บงบ XBRL เพื่อส่งรัฐ/ZATCA (ไม่เปิดสาธารณะค้นดู) | 🔴 **ปิดงบเอกชน** |
| **24** | **Bangladesh (`BD`)** | **389** | 0 | BSTI / DGDA | **RJSC** (`roc.gov.bd`) | Profile + สรุปงบการเงิน (ต้องยื่นคำขอเสียค่าธรรมเนียม) | 🟡 **ซื้อรายฉบับผ่าน RJSC** |
| **25** | **France (`FR`)** | **365** | 35 | EU CPNP (ปิด) | **INSEE** (**ต่อแล้ว!**) + **INPI Actes et Bilans** (ฟรี Open Data) | **รายได้ต่อปี (Chiffre d'affaires) + กำไรสุทธิ** ของบริษัทที่ไม่ยื่นปิดลับ | 🟢 **ฟรี Open API (ต่อยอดจาก FR_INSEE)** |
| **26** | **Mexico (`MX`)** | **359** | 0 | COFEPRIS | SIGER / RPC | นิติกรรมจัดตั้ง/ผู้ถือหุ้น (งบส่ง SAT สรรพากรเท่านั้น) | 🔴 **ปิดงบเอกชน** |
| **27** | **Tanzania (`TZ`)** | **306** | 0 | TMDA | BRELA ORS | สถานะนิติบุคคล (งบเอกชนไม่เปิดสาธารณะ) | 🔴 **ปิดงบเอกชน** |
| **28** | **Germany (`DE`)** | **270** | 0 | EU CPNP (ปิด) | **Unternehmensregister / Bundesanzeiger** | **Jahresabschluss เปิดสาธารณะ** (ขนาดกลาง-ใหญ่เห็นรายได้เต็ม, เล็กเห็นงบดุล) | 🟢 **เปิดสาธารณะ (เหมือน DBD!)** |
| **29** | **Cambodia (`KH`)** | **225** | 0 | **MoH DDF CamPORS** (`ddfcambodia.com`) | MoC / ACAR | ทะเบียนพื้นฐาน (งบตรวจสอบส่ง ACAR ไม่เปิดค้นสาธารณะ) | 🔴 **ปิดงบเอกชน** |
| **30** | **Pakistan (`PK`)** | **223** | 0 | DRAP / PSQCA | **SECP** e-Services | Profile + งบการเงินสำหรับบริษัทที่เข้าเกณฑ์ทุนจดทะเบียน | 🟡 **ซื้อรายฉบับผ่าน SECP** |

---

## 5. Diagram 2 (To-Be Architecture): ระบบ Importer & Financial Intelligence ที่ใช้งานได้จริงสำหรับ Top 30

แทนที่จะเดารายได้จาก B/L ที่ไม่ครบ หรือเสียเวลาสร้าง Scraper 30 ประเทศที่พังง่าย เราออกแบบระบบแบบ **แยก 2 โจทย์ชัดเจน (Discovery vs Financial Vetting)** + **3-Track Revenue Strategy**:

```mermaid
flowchart TD
    subgraph STEP1["STEP 1: หาตัวตนผู้นำเข้าใน Top 30 (Free Gov Open Data ก่อน)"]
        G_FREE["7 Free Gov APIs ใหม่ใน Top 30 ($0)\nID: Satu Data BPOM (NA Cosmetics)\nKR: MFDS data.go.kr\nJP: METI gBizINFO\nAU: AICIS + ABR ABN\nTW: TFDA data.gov.tw\nHK: data.gov.hk CR\nGB: Companies House (Free Key)"]
        G_EXIST["มีแล้วในระบบ\nSG: HSA + ACRA\nMY: NPRA\nFR: INSEE"]
        G_OTHER["ประเทศที่รัฐไม่เปิด API (PH, VN, CN, MM, LA, AE, SA)\nใช้ B/L (ยืนยันว่านำเข้าจริง) + Retail Scan + AI Research"]
    end

    STEP1 --> FILTER["คัดกรองเข้า Progress Tracking (/radar)\nส่ง Pitch Email -> รอตอบกลับ (Shortlist 10-30 บริษัท/ปี)"]

    FILTER --> T1["Track 1: Auto Free Gov Financials\n(5 ประเทศ: KR, GB, RU, FR, DE + NZ Large)\nดึงรายได้จริงเข้า DB อัตโนมัติ ($0)"]
    FILTER --> T2["Track 2: Pay-per-AFS + AI PDF Parser\n(6 ประเทศทองคำ: PH, MY, SG, IN, BD, PK)\nซื้อ PDF งบจริงเฉพาะตัวเต็ง (~150-500฿/เจ้า)\nโยนเข้า /radar -> AI แกะ Revenue/Profit/Assets ลง DB!"]
    FILTER --> T3["Track 3: Verified Scale Indicators (ห้ามเดารายได้มั่ว!)\n(18 ประเทศปิดงบ: JP, AU, CN, VN, ID, MM, LA, AE, SA, US...)\nแสดง ทุนจดทะเบียน + พนักงาน + จำนวน FDA SKUs + จำนวนห้าง\n+ ตัวเลือกซื้อ Local Credit Report (TDB / VietnamCredit / D&B)"]

    T1 --> PROFILE["/radar Company Financial Card\nแสดงตัวเลขพร้อม Provenance Badge ชัดเจน:\nAudited Gov Filing vs Scale Profile (ไม่มีตัวเลขเดาหลอกตา)"]
    T2 --> PROFILE
    T3 --> PROFILE
```

### ทำไมแนวคิด "Track 2: Upload Official AFS PDF -> AI Auto-Extract" ถึงเก่งกว่าซื้อ Orbis / D&B?

1. **ความแม่นยำ 100% เทียบเท่า DBD DataWarehouse ของไทย:**
   - **#1 ฟิลิปปินส์:** ซื้อ **SEC AFS** แค่ **~230–310 บาท/บริษัท**
   - **#7 มาเลเซีย:** ซื้อ **SSM Financial Comparison** แค่ **~120–160 บาท/บริษัท** (ได้งบ 2–10 ปี)
   - **#12 สิงคโปร์:** ซื้อ **ACRA Financial Profile** แค่ **~280–520 บาท/บริษัท**
2. **คุมงบทั้งปีไม่เกิน 5,000–10,000 บาท** (เทียบกับ Orbis/D&B หลักแสน–หลักล้านบาทต่อปี) เพราะซื้อเฉพาะ 15–30 ตัวเต็งที่ตอบเมลกลับมาและกำลังจะเจรจาจริง
3. **ไม่ต้องเขียน Scraper ที่พังตาม CAPTCHA:** แค่มีปุ่ม **"Upload Official Financial PDF (SEC / SSM / ACRA / Credit Report)"** ใน Drawer ของ `/radar` แล้วให้ Gemini แกะตาราง งบกำไรขาดทุน & งบดุล (`Revenue`, `Gross Profit`, `Net Profit`, `Total Assets`, `Total Liabilities`, `Fiscal Year`) บันทึกลงฐานข้อมูล `ExportEntity` ทันที!
4. **สำหรับ 18 ประเทศที่กฎหมายปิดงบ (VN, ID, CN, JP, AU, MM, LA, AE, SA):**
   - **ไม่ฝืนโชว์ตัวเลข "Annual Revenue" ที่เดาจาก B/L ไม่ครบ**
   - แสดง **"Scale & Purchasing Power Indicators"** ที่ตรวจสอบได้จริงแทน: Paid-up Capital, Verified Headcount, Active FDA SKUs / Retail Chains, และ Observed Imports (B/L)

---

## 6. ลำดับการลงมือทำที่แนะนำ (Focused Strictly on Top 30)

1. **Phase 1 — เติมฐานผู้นำเข้า Top 30 จาก Free Gov Open APIs (ต้นทุน \$0):**
   - เชื่อม **Indonesia (`satudata.pom.go.id` BPOM)**, **South Korea (`data.go.kr` MFDS + `OpenDART`)**, **Japan (`METI gBizINFO`)**, **Australia (`AICIS` + `ABR`)**, **Taiwan (`TFDA`)**, **Hong Kong (`data.gov.hk`)**, และเปิดใช้งาน **UK Companies House**
2. **Phase 2 — ระบบ Financial Profile & Official AFS PDF Parser ใน `/radar`:**
   - เพิ่มฟิลด์การเงินแบบมีแหล่งที่มาชัดเจนใน `ExportEntity` (`auditedRevenueLocal`, `auditedRevenueUsd`, `auditedNetProfitLocal`, `auditedTotalAssetsLocal`, `fiscalYear`, `financialSource`, `paidUpCapitalLocal`, `employeeCount`)
   - สร้างตัวดึงงบฟรีอัตโนมัติสำหรับ **KR (`OpenDART`) + GB (`UK CH`) + FR (`INPI`)**
   - เพิ่มปุ่ม **Upload Official Financial Statement PDF (SEC PH / SSM MY / ACRA SG / Credit Report)** ใน `Company Info Drawer` เพื่อให้ AI แกะงบตรวจสอบเก็บลงระบบอัตโนมัติใน 5 วินาที!
