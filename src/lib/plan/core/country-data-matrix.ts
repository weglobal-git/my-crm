import type { ExportCountryRadarRow } from "../plan-snapshot";

export type FinancialAccessTier =
  | "FREE_GOV_API"
  | "PAY_PER_FILE"
  | "RESTRICTED_PRIVATE";

export type CountryActionDecision =
  | "DONE_CONNECTED"
  | "BUILD_FREE_API"
  | "USE_BL_AND_AI"
  | "SKIP_FOR_NOW";

export type FreeGovSyncTargetId =
  | "HK_CR"
  | "TW_MOEA_GCIS"
  | "FR_FINANCES"
  | "JP_GBIZINFO"
  | "KR_MFDS"
  | "UK_CH"
  | "MY_NPRA"
  | "SG_HSA_ACRA";

export interface CountryRegistryProfile {
  countryCode: string;
  countryNameTh: string;
  decision: CountryActionDecision;
  decisionNoteTh: string;
  importerHowToTh: string;
  financialHowToTh: string;
  financialAccessTier: FinancialAccessTier;
  financialCostLabelTh: string;
  portalLabelTh: string | null;
  portalUrl: string | null;
  syncTarget: FreeGovSyncTargetId | null;
}

export interface CountryMasterMatrixRow {
  rank: number;
  countryCode: string;
  countryName: string;
  countryNameTh: string;
  thExportYtdThb: number;
  thExportMonthThb: number;
  avgMonthlyThb: number;
  crmWonYtdThb: number;
  importerLeadsCount: number;
  marketListingsCount: number;
  profile: CountryRegistryProfile;
  isTop30: boolean;
}

export const MATRIX_UI_COPY = {
  title: "สรุปแหล่งข้อมูลผู้นำเข้า & งบการเงินรายประเทศ",
  closeLabel: "ปิด",
  top30Tab: "Top 30 ตลาดหลัก",
  allTabPrefix: "ทั้งหมด",
  searchPlaceholder: "ค้นชื่อประเทศ, ย่อประเทศ, หรือวิธีดึงข้อมูล...",
  colRank: "#",
  colCountry: "ประเทศ / ไทยส่งออก",
  colInDb: "ในระบบ",
  colDecision: "ต้องทำอะไรต่อไหม?",
  colImporter: "วิธีหาชื่อผู้นำเข้า",
  colFinancial: "วิธีเช็ครายได้บริษัท (งบการเงิน)",
  activeSalesBadge: "SB ขายอยู่",
  perMonthSuffix: "/เดือน",
  companiesUnit: "ราย",
  syncButton: "ซิงค์ฟรี $0",
  openPortalButton: "เปิดเว็บ",
  emptyState: "ไม่พบประเทศที่ตรงกับตัวกรองนี้",
  filterAll: "ทั้งหมด",
  filterBuildFree: "ควรต่อเพิ่ม (API ฟรี)",
  filterDone: "ต่อเสร็จแล้ว",
  filterUseBlAi: "ไม่ต้องต่อ API (ใช้ B/L+AI)",
  filterSkip: "ยังไม่ต้องทำ",
  filterHasFinancials: "เช็คงบจริงได้ (ฟรี/ซื้อ PDF)",
  footerTip:
    "สรุปง่ายๆ: ประเทศที่ติดป้าย 'ซื้อ PDF' ให้ซื้อเฉพาะตัวเต็งที่คุยจริง (~120-520฿/เจ้า) แล้วโยนไฟล์เข้า Drawer บริษัทให้ AI แกะงบให้อัตโนมัติ ส่วนประเทศที่รัฐปิดงบไม่ต้องเสียเวลาหา API ครับ",
  footerShowingPrefix: "แสดง",
  footerShowingOf: "จาก",
  footerCountriesUnit: "ประเทศ",
  periodNineHs: "9 หมวดสินค้า SB",
  inDbSummaryPrefix: "มีข้อมูลแล้ว",
  inDbSummarySuffix: "ประเทศ",
} as const;

export const DECISION_META: Record<
  CountryActionDecision,
  { labelTh: string; pillClass: string; dotClass: string }
> = {
  BUILD_FREE_API: {
    labelTh: "ควรต่อเพิ่ม (มี API ฟรี)",
    pillClass: "bg-[#242D16] border-[#688523] text-[#C7F33C]",
    dotClass: "bg-[#C7F33C]",
  },
  DONE_CONNECTED: {
    labelTh: "พร้อมใช้แล้ว (ต่อฟรีแล้ว)",
    pillClass: "bg-[#192836] border-[#2C4B68] text-sky-300",
    dotClass: "bg-sky-400",
  },
  USE_BL_AND_AI: {
    labelTh: "ไม่ต้องต่อ API (ใช้ B/L + AI)",
    pillClass: "bg-[#312617] border-[#664B20] text-amber-300",
    dotClass: "bg-amber-400",
  },
  SKIP_FOR_NOW: {
    labelTh: "ยังไม่ต้องทำ (ตลาดรอง)",
    pillClass: "bg-[#252728] border-[#3A3B3C] text-slate-400",
    dotClass: "bg-slate-500",
  },
};

export const FINANCIAL_TIER_META: Record<
  FinancialAccessTier,
  { labelTh: string; pillClass: string }
> = {
  FREE_GOV_API: {
    labelTh: "งบฟรีจากรัฐ ($0)",
    pillClass: "bg-[#242D16] border-[#688523] text-[#C7F33C]",
  },
  PAY_PER_FILE: {
    labelTh: "ซื้อ PDF งบจริงได้",
    pillClass: "bg-[#312617] border-[#664B20] text-amber-300",
  },
  RESTRICTED_PRIVATE: {
    labelTh: "กฎหมายปิดงบเอกชน",
    pillClass: "bg-[#252728] border-[#3A3B3C] text-slate-400",
  },
};

const THAI_MONTHS = [
  "ม.ค.",
  "ก.พ.",
  "มี.ค.",
  "เม.ย.",
  "พ.ค.",
  "มิ.ย.",
  "ก.ค.",
  "ส.ค.",
  "ก.ย.",
  "ต.ค.",
  "พ.ย.",
  "ธ.ค.",
] as const;

export function formatMocPeriodLabel(year: number, month: number): string {
  const safeMonth = Math.max(1, Math.min(12, Math.trunc(month || 1)));
  if (safeMonth === 12) {
    return `MOC ทั้งปี ${year} (12 เดือน)`;
  }
  const endMonth = THAI_MONTHS[safeMonth - 1] ?? `เดือน ${safeMonth}`;
  return `MOC สะสม ม.ค.-${endMonth} ${year} (${safeMonth} เดือน)`;
}

/**
 * Plain-Thai decision matrix for Thailand's Top 30 cosmetic export markets.
 * Focused on answering: "Should we build/connect more for this country, or skip?"
 */
export const COUNTRY_REGISTRY_MATRIX: Record<string, CountryRegistryProfile> = {
  PH: {
    countryCode: "PH",
    countryNameTh: "ฟิลิปปินส์",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ตลาดอันดับ 1 แต่เว็บ อย. ติด CAPTCHA — ไม่ต้องทำระบบดึงเอง",
    importerHowToTh: "อัปโหลด B/L CSV + กดปุ่ม Find Importers (AI)",
    financialHowToTh:
      "ซื้อไฟล์งบจริง SEC AFS เฉพาะตัวเต็งที่คุยจริง แล้วโยน PDF เข้า Drawer",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "~฿230-310 / เจ้า",
    portalLabelTh: "SEC Express",
    portalUrl: "https://secexpress.ph/",
    syncTarget: null,
  },
  JP: {
    countryCode: "JP",
    countryNameTh: "ญี่ปุ่น",
    decision: "BUILD_FREE_API",
    decisionNoteTh: "ต่อโค้ดเสร็จแล้ว! เหลือแค่ขอ Token ฟรี gBizINFO ใส่ .env แล้วกด Sync",
    importerHowToTh: "ต่อโค้ด gBizINFO เสร็จแล้ว (ใส่ JP_GBIZINFO_API_TOKEN แล้วกดซิงค์)",
    financialHowToTh:
      "รัฐเปิดฟรีเฉพาะ 'ทุนจดทะเบียน + จำนวนพนักงาน' (งบ SME ปิดลับ)",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "ทุนฟรี / งบปิด",
    portalLabelTh: "gBizINFO",
    portalUrl: "https://info.gbiz.go.jp/",
    syncTarget: "JP_GBIZINFO",
  },
  AU: {
    countryCode: "AU",
    countryNameTh: "ออสเตรเลีย",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "รัฐปิดงบเอกชนเกือบหมด — ใช้ AI หาผู้นำเข้าก็เพียงพอ",
    importerHowToTh: "กด Find Importers (AI) + เช็คชื่อผู้นำเข้าบนเว็บ AICIS",
    financialHowToTh:
      "กฎหมายห้ามเปิดงบเอกชน (Pty Ltd) — ดูขนาดจากจำนวนร้าน/แบรนด์แทน",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "ABR Lookup",
    portalUrl: "https://abr.business.gov.au/",
    syncTarget: null,
  },
  MM: {
    countryCode: "MM",
    countryNameTh: "พม่า",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ตลาดหลักแต่ไม่มี API รัฐ — หา Distributor ผ่าน AI/B/L/หน้างาน",
    importerHowToTh: "ใช้ Find Importers (AI) + B/L CSV + คอนเนกชันเดิม",
    financialHowToTh:
      "ไม่มีแหล่งเช็คงบการเงิน — ประเมินขนาดจากสายส่งและร้านค้าส่งที่เขาดูแล",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "DICA MyCO",
    portalUrl: "https://www.myco.dica.gov.mm/",
    syncTarget: null,
  },
  CN: {
    countryCode: "CN",
    countryNameTh: "จีน",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "เว็บ อย. จีนติด CAPTCHA และงบเอกชนปิด — ใช้ AI + ออกบูธแทน",
    importerHowToTh: "ใช้ Find Importers (AI) + ออกบูธ + B/L CSV",
    financialHowToTh:
      "งบเอกชนปิดลับ — เช็คขนาดจริงจาก 'ทุนจดทะเบียน + พนักงานประกันสังคม' บน Qichacha",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "ดูทุน+พนักงาน",
    portalLabelTh: "Qichacha",
    portalUrl: "https://www.qcc.com/",
    syncTarget: null,
  },
  VN: {
    countryCode: "VN",
    countryNameTh: "เวียดนาม",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ตลาดหลักแต่ไม่มี API ฟรี — ใช้ B/L + AI แทนได้เลย",
    importerHowToTh: "อัปโหลด B/L CSV + กด Find Importers (AI)",
    financialHowToTh:
      "งบส่งสรรพากรเป็นความลับ — ถ้าจะเซ็น Exclusive ค่อยซื้อรายงาน VietnamCredit",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "NBRP เวียดนาม",
    portalUrl: "https://dangkykinhdoanh.gov.vn/",
    syncTarget: null,
  },
  MY: {
    countryCode: "MY",
    countryNameTh: "มาเลเซีย",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "ต่อ อย. มาเลเซีย (NPRA) เสร็จแล้ว + ซื้อ PDF งบง่ายและถูกที่สุด!",
    importerHowToTh: "ซิงค์จาก อย. มาเลเซีย (NPRA) เสร็จแล้ว + อัปโหลด B/L เพิ่มได้",
    financialHowToTh:
      "ซื้อ PDF งบย้อนหลัง 2-10 ปีที่ SSM MYDATA (จ่ายบัตรไทยได้ไฟล์ทันที) แล้วโยนเข้า Drawer",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "~฿120-160 / เจ้า",
    portalLabelTh: "SSM MYDATA",
    portalUrl: "https://www.mydata-ssm.com.my/",
    syncTarget: "MY_NPRA",
  },
  LA: {
    countryCode: "LA",
    countryNameTh: "ลาว",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ไม่มีฐานข้อมูลออนไลน์ — ไม่ต้องทำระบบดึงข้อมูล",
    importerHowToTh: "ใช้ Find Importers (AI) + ทีมขาย / ออกบูธ",
    financialHowToTh:
      "ไม่มีแหล่งเช็คงบการเงิน — ดูขนาดจากคลังสินค้าและจำนวนจุดกระจายสินค้า",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  KR: {
    countryCode: "KR",
    countryNameTh: "เกาหลีใต้",
    decision: "BUILD_FREE_API",
    decisionNoteTh: "ต่อโค้ดเสร็จทั้ง MFDS + OpenDART แล้ว! เหลือแค่ใส่ Free Key ใน .env",
    importerHowToTh: "ต่อโค้ด อย. เกาหลี (MFDS) เสร็จแล้ว (ใส่ KR_DATA_GO_KR_API_KEY แล้วกดซิงค์)",
    financialHowToTh:
      "ต่อโค้ด OpenDART IFRS เสร็จแล้ว (ใส่ KR_OPENDART_API_KEY เพื่อดึงงบจริงฟรี $0)",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0 API)",
    portalLabelTh: "OpenDART",
    portalUrl: "https://opendart.fss.or.kr/",
    syncTarget: "KR_MFDS",
  },
  HK: {
    countryCode: "HK",
    countryNameTh: "ฮ่องกง",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "ต่อ API ทะเบียนบริษัทฟรีเสร็จแล้ว — กด Sync ได้เลย ไม่ต้องทำเพิ่ม",
    importerHowToTh: "ต่อ API ทะเบียนบริษัทฮ่องกงเสร็จแล้ว (กดซิงค์ฟรีได้ทันที)",
    financialHowToTh:
      "กฎหมายฮ่องกงยกเว้นไม่ต้องส่งงบ — ประเมินขนาดจากเว็บไซต์และแบรนด์ที่นำเข้า",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "HK CR",
    portalUrl: "https://www.icris.cr.gov.hk/",
    syncTarget: "HK_CR",
  },
  IN: {
    countryCode: "IN",
    countryNameTh: "อินเดีย",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "หาคนนำเข้าจาก B/L + AI แล้วเช็คงบจริงผ่าน Tofler ได้ทุกบริษัท",
    importerHowToTh: "อัปโหลด B/L CSV + กด Find Importers (AI)",
    financialHowToTh:
      "ซื้อรายงานงบจริง (MCA Form AOC-4) ที่ Tofler ได้ทุกบริษัท Pvt Ltd แล้วโยนเข้า Drawer",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "~฿200-600 / เจ้า",
    portalLabelTh: "Tofler",
    portalUrl: "https://www.tofler.in/",
    syncTarget: null,
  },
  SG: {
    countryCode: "SG",
    countryNameTh: "สิงคโปร์",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "ต่อ อย. + ACRA เสร็จแล้ว (มีข้อมูลเยอะ) + ซื้อ PDF งบจริงได้ทันที",
    importerHowToTh: "เชื่อม อย. สิงคโปร์ (HSA) + ACRA เสร็จแล้ว",
    financialHowToTh:
      "ซื้อ Financial Profile บนเว็บ ACRA BizFile+ (จ่ายบัตรไทยได้ PDF ทันที) แล้วโยนเข้า Drawer",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "~฿280-520 / เจ้า",
    portalLabelTh: "ACRA BizFile+",
    portalUrl: "https://www.bizfile.gov.sg/",
    syncTarget: "SG_HSA_ACRA",
  },
  GB: {
    countryCode: "GB",
    countryNameTh: "อังกฤษ",
    decision: "BUILD_FREE_API",
    decisionNoteTh: "ต่อโค้ดเสร็จแล้ว! เหลือแค่ขอ Key ฟรี Companies House ใส่ .env + โหลด PDF งบฟรี",
    importerHowToTh: "ต่อโค้ด Companies House เสร็จแล้ว (ใส่ UK_COMPANIES_HOUSE_API_KEY แล้วกดซิงค์)",
    financialHowToTh:
      "ดาวน์โหลด PDF งบประจำปีฟรีบนเว็บ Companies House แล้วโยนเข้า Drawer ให้ AI แกะ",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0 PDF)",
    portalLabelTh: "Companies House",
    portalUrl: "https://find-and-update.company-information.service.gov.uk/",
    syncTarget: "UK_CH",
  },
  TW: {
    countryCode: "TW",
    countryNameTh: "ไต้หวัน",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "ต่อ API รัฐฟรีเสร็จแล้ว (ได้ทั้งชื่อบริษัท + ทุนจดทะเบียน TWD)",
    importerHowToTh: "ต่อ API กระทรวงเศรษฐกิจไต้หวันเสร็จแล้ว (กดซิงค์ฟรีได้ทันที)",
    financialHowToTh:
      "ดึง 'ทุนจดทะเบียนชำระแล้ว (TWD)' ฟรีให้แล้ว ส่วนงบกำไรขาดทุนเอกชนปิดลับ",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "ทุนฟรี / งบปิด",
    portalLabelTh: "MOEA Findbiz",
    portalUrl: "https://findbiz.nat.gov.tw/",
    syncTarget: "TW_MOEA_GCIS",
  },
  US: {
    countryCode: "US",
    countryNameTh: "สหรัฐอเมริกา",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "B/L สหรัฐฯ เปิดสาธารณะ (ใช้ ImportYeti/B/L) แต่กฎหมายปิดงบเอกชน",
    importerHowToTh: "อัปโหลด B/L CSV (ImportYeti / Seair) + Find Importers (AI)",
    financialHowToTh:
      "กฎหมายไม่บังคับบริษัทเอกชนเปิดงบ — ดูขนาดจริงจากจำนวนตู้คอนเทนเนอร์ใน B/L แทน",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "SEC EDGAR",
    portalUrl: "https://www.sec.gov/edgar/searchedgar/companysearch",
    syncTarget: null,
  },
  AE: {
    countryCode: "AE",
    countryNameTh: "สหรัฐอาหรับเอมิเรตส์ (ดูไบ)",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ไม่มี API เปิดและงบ LLC ปิดลับ — ใช้ AI + ออกบูธ Beautyworld แทน",
    importerHowToTh: "ใช้ Find Importers (AI) + ออกบูธ + B/L CSV",
    financialHowToTh:
      "งบ LLC ดูไบปิดเป็นความลับ — ประเมินขนาดจากจำนวนสาขาและแบรนด์ที่ถือแทน",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "UAE NER",
    portalUrl: "https://ner.economy.ae/",
    syncTarget: null,
  },
  ID: {
    countryCode: "ID",
    countryNameTh: "อินโดนีเซีย",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "เช็คชื่อผู้นำเข้าบนเว็บ BPOM ได้ แต่ไม่มี API ตรงและงบเอกชนปิด",
    importerHowToTh: "ใช้ Find Importers (AI) + เช็คชื่อผู้นำเข้าบนเว็บ BPOM + B/L",
    financialHowToTh:
      "งบเอกชนปิดลับ — ดูขนาดจริงจากจำนวนสินค้าที่ขึ้นทะเบียน อย. BPOM แทน",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "Cek BPOM",
    portalUrl: "https://cekbpom.pom.go.id/",
    syncTarget: null,
  },
  RU: {
    countryCode: "RU",
    countryNameTh: "รัสเซีย",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "มีเว็บงบฟรีจากรัฐ (bo.nalog.ru) — ค่อยใช้เมื่อจะบุกรัสเซียเพิ่ม",
    importerHowToTh: "ใช้ B/L CSV + Find Importers (AI)",
    financialHowToTh:
      "เปิดดูงบการเงินเต็ม (รายได้/กำไร) ฟรีได้เกือบทุกบริษัทบนเว็บสรรพากร bo.nalog.ru",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0 เว็บ)",
    portalLabelTh: "bo.nalog.ru",
    portalUrl: "https://bo.nalog.ru/",
    syncTarget: null,
  },
  BT: {
    countryCode: "BT",
    countryNameTh: "ภูฏาน",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดเล็กและไม่มีฐานข้อมูลออนไลน์ — ยังไม่ต้องทำอะไร",
    importerHowToTh: "ใช้ Find Importers (AI) หรือติดต่อผ่านตัวแทน",
    financialHowToTh: "ไม่มีแหล่งเช็คงบการเงินออนไลน์",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  NZ: {
    countryCode: "NZ",
    countryNameTh: "นิวซีแลนด์",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรอง — ค่อยเปิดดูเว็บทะเบียนฟรีเมื่อมีลูกค้าติดต่อมา",
    importerHowToTh: "ใช้ Find Importers (AI) + เว็บทะเบียน NZBN",
    financialHowToTh:
      "เปิดดูงบฟรีได้เฉพาะบริษัทขนาดใหญ่ (รายได้ > NZ$33M) ส่วน SME ปิดลับ",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี (เฉพาะรายใหญ่)",
    portalLabelTh: "NZ Companies",
    portalUrl: "https://companies-register.companiesoffice.govt.nz/",
    syncTarget: null,
  },
  NG: {
    countryCode: "NG",
    countryNameTh: "ไนจีเรีย",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "มีลูกค้าเดิมอยู่แล้ว (Humphrey) — ยังไม่ต้องทำระบบเพิ่ม",
    importerHowToTh: "ใช้ Find Importers (AI) + เช็คชื่อบน NAFDAC Greenbook",
    financialHowToTh: "งบเอกชนเข้าถึงยาก — ดูจากประวัติการนำเข้าและขนาดร้านค้าส่ง",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "เข้าถึงยาก",
    portalLabelTh: "NAFDAC",
    portalUrl: "https://greenbook.nafdac.gov.ng/",
    syncTarget: null,
  },
  IL: {
    countryCode: "IL",
    countryNameTh: "อิสราเอล",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรองและกฎหมายปิดงบเอกชน — ยังไม่ต้องทำอะไร",
    importerHowToTh: "ใช้ Find Importers (AI) + B/L CSV",
    financialHowToTh: "กฎหมายยกเว้นบริษัทเอกชนไม่ต้องเปิดเผยงบการเงิน",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  SA: {
    countryCode: "SA",
    countryNameTh: "ซาอุดีอาระเบีย",
    decision: "USE_BL_AND_AI",
    decisionNoteTh: "ตลาดเติบโตดีแต่รัฐปิดงบ — ใช้ AI + ออกบูธเมื่อพร้อมบุกตะวันออกกลาง",
    importerHowToTh: "ใช้ Find Importers (AI) + B/L CSV (ในระบบมีแล้ว 15 ราย)",
    financialHowToTh: "งบเอกชนส่งรัฐไม่เปิดสาธารณะ — ดูจากจำนวนสาขาและแบรนด์ที่ขาย",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: "Saudi MoC",
    portalUrl: "https://mc.gov.sa/",
    syncTarget: null,
  },
  BD: {
    countryCode: "BD",
    countryNameTh: "บังกลาเทศ",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรอง — ถ้าจะบุกค่อยใช้ B/L CSV และขอคัดงบรายเจ้าที่ RJSC",
    importerHowToTh: "อัปโหลด B/L CSV + Find Importers (AI)",
    financialHowToTh: "ยื่นขอคัดสำเนางบการเงินรายบริษัทแบบเสียค่าธรรมเนียมรัฐได้ที่ RJSC",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "ยื่นขอเสียค่าธรรมเนียม",
    portalLabelTh: "RJSC",
    portalUrl: "https://app.roc.gov.bd/",
    syncTarget: null,
  },
  FR: {
    countryCode: "FR",
    countryNameTh: "ฝรั่งเศส",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "ต่อ API รัฐฟรีเสร็จสมบูรณ์แล้ว! ดึงรายได้จริง (EUR) + พนักงานให้อัตโนมัติ",
    importerHowToTh: "ต่อ API รัฐฝรั่งเศสเสร็จแล้ว (กดซิงค์ฟรีได้ทันที)",
    financialHowToTh:
      "ดึง 'รายได้จริงต่อปี (EUR) + กำไร + พนักงาน' ฟรีอัตโนมัติเข้า Drawer แล้ว",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0 ออโต้)",
    portalLabelTh: "Annuaire FR",
    portalUrl: "https://annuaire-entreprises.data.gouv.fr/",
    syncTarget: "FR_FINANCES",
  },
  MX: {
    countryCode: "MX",
    countryNameTh: "เม็กซิโก",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรองและรัฐปิดงบเอกชน — ยังไม่ต้องทำอะไร",
    importerHowToTh: "อัปโหลด B/L CSV + Find Importers (AI)",
    financialHowToTh: "งบการเงินส่งเฉพาะสรรพากร ไม่เปิดสาธารณะ",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  TZ: {
    countryCode: "TZ",
    countryNameTh: "แทนซาเนีย",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรองและไม่มีข้อมูลงบเปิด — ยังไม่ต้องทำอะไร",
    importerHowToTh: "ใช้ Find Importers (AI) + B/L CSV",
    financialHowToTh: "รัฐปิดงบเอกชน — ดูจากขนาดธุรกิจและเครือข่ายกระจายสินค้า",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  DE: {
    countryCode: "DE",
    countryNameTh: "เยอรมนี",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรอง (แต่มีเว็บดูงบฟรี) — ค่อยเปิดดูเมื่อมีลูกค้ายุโรปติดต่อมา",
    importerHowToTh: "ใช้ Find Importers (AI) + ค้นชื่อบน Unternehmensregister",
    financialHowToTh:
      "เปิดดูงบประจำปีฟรีบนเว็บ Unternehmensregister แล้วโยนไฟล์เข้า Drawer ได้",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0 เว็บ)",
    portalLabelTh: "Unternehmensreg.",
    portalUrl: "https://www.unternehmensregister.de/",
    syncTarget: null,
  },
  KH: {
    countryCode: "KH",
    countryNameTh: "กัมพูชา",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ชะลอตลาดนี้ไว้ก่อนตามแผน + ไม่มี API และรัฐปิดงบเอกชน",
    importerHowToTh: "ใช้ Find Importers (AI) + B/L CSV เมื่อตลาดพร้อม",
    financialHowToTh: "งบตรวจสอบส่งหน่วยงานรัฐ ไม่เปิดให้สาธารณะค้นดู",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "รัฐปิดงบ",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  },
  PK: {
    countryCode: "PK",
    countryNameTh: "ปากีสถาน",
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดรอง — ถ้าจะบุกค่อยใช้ B/L CSV และขอคัดงบรายเจ้าที่ SECP",
    importerHowToTh: "อัปโหลด B/L CSV + Find Importers (AI)",
    financialHowToTh: "ยื่นขอคัดสำเนางบการเงินรายบริษัทแบบเสียค่าธรรมเนียมรัฐได้ที่ SECP",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "ยื่นขอเสียค่าธรรมเนียม",
    portalLabelTh: "SECP",
    portalUrl: "https://eservices.secp.gov.pk/",
    syncTarget: null,
  },
  NO: {
    countryCode: "NO",
    countryNameTh: "นอร์เวย์",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "อยู่นอก Top 30 แต่ต่อ API ฟรีไว้แล้ว — ไม่ต้องทำเพิ่ม",
    importerHowToTh: "ต่อ API ทะเบียนนอร์เวย์ (Brreg) ไว้แล้ว",
    financialHowToTh: "เปิดดูงบประจำปีฟรีได้ที่เว็บ Brreg",
    financialAccessTier: "FREE_GOV_API",
    financialCostLabelTh: "ฟรี ($0)",
    portalLabelTh: "Brreg",
    portalUrl: "https://www.brreg.no/",
    syncTarget: null,
  },
  FI: {
    countryCode: "FI",
    countryNameTh: "ฟินแลนด์",
    decision: "DONE_CONNECTED",
    decisionNoteTh: "อยู่นอก Top 30 แต่ต่อ API ฟรีไว้แล้ว — ไม่ต้องทำเพิ่ม",
    importerHowToTh: "ต่อ API ทะเบียนฟินแลนด์ (PRH) ไว้แล้ว",
    financialHowToTh: "ซื้อไฟล์งบการเงินรายบริษัทได้ที่ PRH Virre",
    financialAccessTier: "PAY_PER_FILE",
    financialCostLabelTh: "ซื้อ PDF (EUR)",
    portalLabelTh: "PRH Virre",
    portalUrl: "https://virre.prh.fi/",
    syncTarget: null,
  },
};

export function getCountryRegistryProfile(
  countryCode: string,
  fallbackNameTh?: string
): CountryRegistryProfile {
  const cc = countryCode.trim().toUpperCase();
  const known = COUNTRY_REGISTRY_MATRIX[cc];
  if (known) return known;
  return {
    countryCode: cc,
    countryNameTh: fallbackNameTh || cc,
    decision: "SKIP_FOR_NOW",
    decisionNoteTh: "ตลาดนอก Top 30 — ยังไม่ต้องทำระบบเพิ่ม",
    importerHowToTh: "ใช้ B/L CSV หรือกด Find Importers (AI) เมื่อต้องการบุกตลาดนี้",
    financialHowToTh:
      "ถ้ามี PDF งบการเงินหรือ Credit Report สามารถอัปโหลดใน Drawer ให้ AI แกะได้",
    financialAccessTier: "RESTRICTED_PRIVATE",
    financialCostLabelTh: "อัปโหลด PDF / กรอกเอง",
    portalLabelTh: null,
    portalUrl: null,
    syncTarget: null,
  };
}

export function buildCountryMasterMatrixRows(
  countries: ExportCountryRadarRow[],
  periodMonth: number
): CountryMasterMatrixRow[] {
  const safeMonths = Math.max(1, Math.min(12, Math.trunc(periodMonth || 10)));
  const sorted = [...countries].sort(
    (a, b) => (b.thExportYtdThb || 0) - (a.thExportYtdThb || 0)
  );
  return sorted.map((c, idx) => {
    const profile = getCountryRegistryProfile(c.countryCode, c.countryNameTh);
    return {
      rank: idx + 1,
      countryCode: c.countryCode,
      countryName: c.countryName,
      countryNameTh: profile.countryNameTh || c.countryNameTh || c.countryName,
      thExportYtdThb: c.thExportYtdThb || 0,
      thExportMonthThb: c.thExportMonthThb || 0,
      avgMonthlyThb: (c.thExportYtdThb || 0) / safeMonths,
      crmWonYtdThb: c.crmWonYtdThb || 0,
      importerLeadsCount: c.importerLeadsCount || 0,
      marketListingsCount: c.marketListingsCount || 0,
      profile,
      isTop30: idx < 30,
    };
  });
}
