import type { ProgressBoardBucket, ProgressStepConfig } from './flow-types';

export interface DefaultTemplateGroupSeed {
  order: number;
  code: string;
  title: string;
  description: string;
  ownerDepartmentName: string;
  boardBucket: ProgressBoardBucket;
  isOptional: boolean;
  allowRepeat: boolean;
  slaWorkingDays: number | null;
  config: ProgressStepConfig;
}

export const DEFAULT_EQUIPMENT_OPTIONS = [
  'Bottle',
  'Jar',
  'Carton',
  'Box',
  'Label',
  'Cap / Pump',
  'Other Packaging',
];

export const DEFAULT_INGREDIENT_OPTIONS = [
  'Chemical',
  'Fragrance',
  'Extract / Active',
  'Other Raw Material',
];

export const DEFAULT_PRODUCTION_FLOW_NAME = 'Standard Production & Fulfillment Flow';
export const DEFAULT_PRODUCTION_FLOW_DESCRIPTION =
  'ขั้นตอนการทำงานมาตรฐานเชื่อมโยง Sale → Warehouse → Factory ตั้งแต่เปิดใบจอง ลงแผนผลิต ยืนยันแผนเข้าคลัง และติดตามการเปลี่ยนแปลงหลังยืนยันแผน';

export const THAI_STEP_TITLES_BY_CODE: Record<string, string> = {
  RESERVE_BOOKING: 'เปิดใบจอง',
  WAREHOUSE_PLAN: 'ลงแผนผลิตสินค้า',
  FACTORY_CONFIRM: 'ยืนยันแผนเข้าคลัง (Leadtime 7 วัน)',
  SALE_CONFIRM_LOADING: 'รับทราบและแจ้งลูกค้า',
  CUSTOMER_POSTPONE: 'เปลี่ยนแปลงแผนหลังยืนยัน',
};

export const THAI_STEP_DESCRIPTIONS_BY_CODE: Record<string, string> = {
  RESERVE_BOOKING:
    'กรอกเลขที่ใบจอง (Reserve ID) และช่วงเดือนที่ลูกค้าต้องการโหลดสินค้า',
  WAREHOUSE_PLAN:
    'ลงแผนผลิตเข้าระบบและส่งต่อให้โรงงานรับแผน (เริ่มนับ Leadtime 7 วันทำการ)',
  FACTORY_CONFIRM:
    'ระบุวันคาดการณ์พร้อมรายการรอของ หรือยืนยันวันสินค้าพร้อมเข้าคลังภายใน 7 วันทำการ',
  SALE_CONFIRM_LOADING:
    'ฝ่ายขายรับทราบวันสินค้าพร้อมและแจ้งลูกค้ายืนยันวันโหลดสินค้าครั้งแรก',
  CUSTOMER_POSTPONE:
    'บันทึกการเลื่อนหรือยกเลิกหลังยืนยันแผน (Sale หรือ Factory/Warehouse แจ้งก่อนได้ใช้รอบนี้)',
};

export const DEFAULT_PRODUCTION_FLOW_GROUPS: DefaultTemplateGroupSeed[] = [
  {
    order: 1,
    code: 'RESERVE_BOOKING',
    title: THAI_STEP_TITLES_BY_CODE.RESERVE_BOOKING,
    description: THAI_STEP_DESCRIPTIONS_BY_CODE.RESERVE_BOOKING,
    ownerDepartmentName: 'Export',
    boardBucket: 'WAITING_PLAN',
    isOptional: false,
    allowRepeat: false,
    slaWorkingDays: null,
    config: {
      kind: 'RESERVE_BOOKING',
      syncField: 'reserveId',
    },
  },
  {
    order: 2,
    code: 'WAREHOUSE_PLAN',
    title: THAI_STEP_TITLES_BY_CODE.WAREHOUSE_PLAN,
    description: THAI_STEP_DESCRIPTIONS_BY_CODE.WAREHOUSE_PLAN,
    ownerDepartmentName: 'Warehouse',
    boardBucket: 'WAITING_PLAN',
    isOptional: false,
    allowRepeat: false,
    slaWorkingDays: null,
    config: {
      kind: 'SIMPLE_CHECK',
    },
  },
  {
    order: 3,
    code: 'FACTORY_CONFIRM',
    title: THAI_STEP_TITLES_BY_CODE.FACTORY_CONFIRM,
    description: THAI_STEP_DESCRIPTIONS_BY_CODE.FACTORY_CONFIRM,
    ownerDepartmentName: 'Factory',
    boardBucket: 'WAITING_FACTORY',
    isOptional: false,
    allowRepeat: false,
    slaWorkingDays: 7,
    config: {
      kind: 'FACTORY_CONFIRM_SLA',
      syncField: 'factoryConfirmedReadyDate',
      equipmentOptions: DEFAULT_EQUIPMENT_OPTIONS,
      ingredientOptions: DEFAULT_INGREDIENT_OPTIONS,
    },
  },
  {
    order: 4,
    code: 'SALE_CONFIRM_LOADING',
    title: THAI_STEP_TITLES_BY_CODE.SALE_CONFIRM_LOADING,
    description: THAI_STEP_DESCRIPTIONS_BY_CODE.SALE_CONFIRM_LOADING,
    ownerDepartmentName: 'Export',
    boardBucket: 'READY_CONFIRMED',
    isOptional: false,
    allowRepeat: false,
    slaWorkingDays: null,
    config: {
      kind: 'SIMPLE_CHECK',
    },
  },
  {
    order: 5,
    code: 'CUSTOMER_POSTPONE',
    title: THAI_STEP_TITLES_BY_CODE.CUSTOMER_POSTPONE,
    description: THAI_STEP_DESCRIPTIONS_BY_CODE.CUSTOMER_POSTPONE,
    ownerDepartmentName: 'Export',
    boardBucket: 'POSTPONED',
    isOptional: true,
    allowRepeat: true,
    slaWorkingDays: null,
    config: {
      kind: 'POSTPONE_MULTI_ROUND',
      factoryDeptName: 'Factory',
      warehouseDeptName: 'Warehouse',
    },
  },
];
