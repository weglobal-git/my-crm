export interface TaxonomyOption {
  value: string;
  label: string;
  group: string;
  searchTerms: string[];
}

export interface ContactRoleOption extends TaxonomyOption {
  defaultDepartment: string;
}

export interface TaxonomyGroup<T extends TaxonomyOption = TaxonomyOption> {
  group: string;
  options: T[];
}

export const CONTACT_DEPARTMENT_GROUPS: TaxonomyGroup[] = [
  {
    group: "Executive & Management",
    options: [
      {
        value: "Executive / Management",
        label: "Executive / Management",
        group: "Executive & Management",
        searchTerms: ["executive", "management", "board", "c-suite", "owner", "md", "gm", "ผู้บริหาร", "เจ้าของ"],
      },
    ],
  },
  {
    group: "Commercial & Buying",
    options: [
      {
        value: "Procurement / Purchasing",
        label: "Procurement / Purchasing",
        group: "Commercial & Buying",
        searchTerms: ["procurement", "purchasing", "purchase", "buying", "sourcing", "vendor", "จัดซื้อ", "แผนกจัดซื้อ"],
      },
      {
        value: "Import / Export",
        label: "Import / Export",
        group: "Commercial & Buying",
        searchTerms: ["import", "export", "international trade", "global trade", "trading", "นำเข้า", "ส่งออก"],
      },
      {
        value: "Sales & Business Development",
        label: "Sales & Business Development",
        group: "Commercial & Buying",
        searchTerms: ["sales", "bd", "business development", "commercial", "key account", "ฝ่ายขาย", "ขาย"],
      },
      {
        value: "Marketing & Brand",
        label: "Marketing & Brand",
        group: "Commercial & Buying",
        searchTerms: ["marketing", "brand", "branding", "digital marketing", "pr", "social media", "การตลาด", "แบรนด์"],
      },
      {
        value: "E-Commerce & Retail",
        label: "E-Commerce & Retail",
        group: "Commercial & Buying",
        searchTerms: ["ecommerce", "e-commerce", "online", "marketplace", "retail", "modern trade", "merchandising", "อีคอมเมิร์ซ"],
      },
    ],
  },
  {
    group: "Product, Technical & Creative",
    options: [
      {
        value: "Product Development (NPD)",
        label: "Product Development (NPD)",
        group: "Product, Technical & Creative",
        searchTerms: ["npd", "product development", "product management", "innovation", "พัฒนาสินค้า", "พัฒนาผลิตภัณฑ์"],
      },
      {
        value: "R&D / Formulation",
        label: "R&D / Formulation",
        group: "Product, Technical & Creative",
        searchTerms: ["r&d", "rnd", "research", "formulation", "lab", "laboratory", "chemist", "วิจัย", "พัฒนาสูตร"],
      },
      {
        value: "Quality Assurance (QA/QC)",
        label: "Quality Assurance (QA/QC)",
        group: "Product, Technical & Creative",
        searchTerms: ["qa", "qc", "quality", "quality assurance", "quality control", "inspection", "ควบคุมคุณภาพ"],
      },
      {
        value: "Regulatory Affairs / FDA",
        label: "Regulatory Affairs / FDA",
        group: "Product, Technical & Creative",
        searchTerms: ["regulatory", "ra", "fda", "compliance", "registration", "certification", "halal", "อย", "จดแจ้ง"],
      },
      {
        value: "Design & Packaging",
        label: "Design & Packaging",
        group: "Product, Technical & Creative",
        searchTerms: ["design", "graphic", "artwork", "packaging", "creative", "กราฟิก", "ออกแบบ", "บรรจุภัณฑ์"],
      },
    ],
  },
  {
    group: "Operations & Supply Chain",
    options: [
      {
        value: "Operations",
        label: "Operations",
        group: "Operations & Supply Chain",
        searchTerms: ["operations", "ops", "general operations", "ปฏิบัติการ"],
      },
      {
        value: "Supply Chain & Planning",
        label: "Supply Chain & Planning",
        group: "Operations & Supply Chain",
        searchTerms: ["supply chain", "planning", "demand planning", "inventory", "ซัพพลายเชน", "วางแผน"],
      },
      {
        value: "Logistics & Shipping",
        label: "Logistics & Shipping",
        group: "Operations & Supply Chain",
        searchTerms: ["logistics", "shipping", "freight", "forwarder", "customs", "clearance", "ขนส่ง", "ชิปปิ้ง"],
      },
      {
        value: "Warehouse & Fulfillment",
        label: "Warehouse & Fulfillment",
        group: "Operations & Supply Chain",
        searchTerms: ["warehouse", "fulfillment", "stock", "3pl", "distribution", "คลังสินค้า", "สต็อก"],
      },
      {
        value: "Production & Manufacturing",
        label: "Production & Manufacturing",
        group: "Operations & Supply Chain",
        searchTerms: ["production", "manufacturing", "factory", "plant", "oem", "odm", "ผลิต", "โรงงาน"],
      },
    ],
  },
  {
    group: "Corporate & Support",
    options: [
      {
        value: "Finance & Accounting",
        label: "Finance & Accounting",
        group: "Corporate & Support",
        searchTerms: ["finance", "accounting", "accounts", "billing", "invoice", "payment", "บัญชี", "การเงิน"],
      },
      {
        value: "Legal & Compliance",
        label: "Legal & Compliance",
        group: "Corporate & Support",
        searchTerms: ["legal", "contract", "counsel", "compliance", "กฎหมาย"],
      },
      {
        value: "Administration / HR",
        label: "Administration / HR",
        group: "Corporate & Support",
        searchTerms: ["admin", "administration", "hr", "human resources", "office", "general affairs", "ธุรการ", "บุคคล"],
      },
      {
        value: "Customer Service / Support",
        label: "Customer Service / Support",
        group: "Corporate & Support",
        searchTerms: ["customer service", "cs", "support", "after-sales", "client service", "บริการลูกค้า"],
      },
      {
        value: "IT & Systems",
        label: "IT & Systems",
        group: "Corporate & Support",
        searchTerms: ["it", "tech", "technology", "systems", "software", "digital", "ไอที"],
      },
    ],
  },
  {
    group: "Other",
    options: [
      {
        value: "Other",
        label: "Other",
        group: "Other",
        searchTerms: ["other", "general", "misc", "อื่นๆ"],
      },
    ],
  },
];

export const CONTACT_ROLE_GROUPS: TaxonomyGroup<ContactRoleOption>[] = [
  {
    group: "Executive & Ownership",
    options: [
      {
        value: "Owner / Founder",
        label: "Owner / Founder",
        group: "Executive & Ownership",
        defaultDepartment: "Executive / Management",
        searchTerms: ["owner", "founder", "co-founder", "brand owner", "proprietor", "เจ้าของ", "เจ้าของแบรนด์"],
      },
      {
        value: "CEO / President",
        label: "CEO / President",
        group: "Executive & Ownership",
        defaultDepartment: "Executive / Management",
        searchTerms: ["ceo", "chief executive officer", "president", "chairman", "ซีอีโอ", "ประธาน"],
      },
      {
        value: "Managing Director (MD)",
        label: "Managing Director (MD)",
        group: "Executive & Ownership",
        defaultDepartment: "Executive / Management",
        searchTerms: ["md", "managing director", "กรรมการผู้จัดการ"],
      },
      {
        value: "General Manager (GM)",
        label: "General Manager (GM)",
        group: "Executive & Ownership",
        defaultDepartment: "Executive / Management",
        searchTerms: ["gm", "general manager", "ผู้จัดการทั่วไป"],
      },
      {
        value: "Director / VP",
        label: "Director / VP",
        group: "Executive & Ownership",
        defaultDepartment: "Executive / Management",
        searchTerms: ["director", "vp", "vice president", "board member", "ผู้อำนวยการ"],
      },
      {
        value: "Executive Assistant / Secretary",
        label: "Executive Assistant / Secretary",
        group: "Executive & Ownership",
        defaultDepartment: "Administration / HR",
        searchTerms: ["ea", "pa", "executive assistant", "personal assistant", "secretary", "เลขา", "ผู้ช่วยผู้บริหาร"],
      },
    ],
  },
  {
    group: "Procurement & Sourcing",
    options: [
      {
        value: "Head of Procurement",
        label: "Head of Procurement",
        group: "Procurement & Sourcing",
        defaultDepartment: "Procurement / Purchasing",
        searchTerms: ["head of procurement", "procurement director", "purchasing director", "vp procurement", "หัวหน้าจัดซื้อ"],
      },
      {
        value: "Purchasing Manager",
        label: "Purchasing Manager",
        group: "Procurement & Sourcing",
        defaultDepartment: "Procurement / Purchasing",
        searchTerms: ["purchasing manager", "procurement manager", "sourcing manager", "buying manager", "ผู้จัดการจัดซื้อ"],
      },
      {
        value: "Buyer / Purchasing Officer",
        label: "Buyer / Purchasing Officer",
        group: "Procurement & Sourcing",
        defaultDepartment: "Procurement / Purchasing",
        searchTerms: ["buyer", "purchase", "purchasing", "purchasing officer", "procurement specialist", "จัดซื้อ", "พนักงานจัดซื้อ"],
      },
      {
        value: "Sourcing Specialist",
        label: "Sourcing Specialist",
        group: "Procurement & Sourcing",
        defaultDepartment: "Procurement / Purchasing",
        searchTerms: ["sourcing", "global sourcing", "vendor manager", "supplier sourcing", "oem sourcing", "จัดหาสินค้า"],
      },
      {
        value: "Import / Export Manager",
        label: "Import / Export Manager",
        group: "Procurement & Sourcing",
        defaultDepartment: "Import / Export",
        searchTerms: ["import manager", "export manager", "trade manager", "ผู้จัดการนำเข้า", "ส่งออก"],
      },
      {
        value: "Import / Export Coordinator",
        label: "Import / Export Coordinator",
        group: "Procurement & Sourcing",
        defaultDepartment: "Import / Export",
        searchTerms: ["import officer", "export officer", "trade coordinator", "import coordinator", "ประสานงานนำเข้า"],
      },
    ],
  },
  {
    group: "Brand, Marketing & Product",
    options: [
      {
        value: "Brand Manager",
        label: "Brand Manager",
        group: "Brand, Marketing & Product",
        defaultDepartment: "Marketing & Brand",
        searchTerms: ["brand manager", "brand director", "brand lead", "brand executive", "ผู้จัดการแบรนด์"],
      },
      {
        value: "Product Development Manager",
        label: "Product Development Manager",
        group: "Brand, Marketing & Product",
        defaultDepartment: "Product Development (NPD)",
        searchTerms: ["product manager", "npd", "product development", "product lead", "พัฒนาสินค้า"],
      },
      {
        value: "Marketing Manager",
        label: "Marketing Manager",
        group: "Brand, Marketing & Product",
        defaultDepartment: "Marketing & Brand",
        searchTerms: ["marketing manager", "marketing director", "cmo", "head of marketing", "ผู้จัดการการตลาด"],
      },
      {
        value: "Marketing Specialist",
        label: "Marketing Specialist",
        group: "Brand, Marketing & Product",
        defaultDepartment: "Marketing & Brand",
        searchTerms: ["marketing", "digital marketing", "social media", "content", "pr", "การตลาด"],
      },
      {
        value: "Graphic / Packaging Designer",
        label: "Graphic / Packaging Designer",
        group: "Brand, Marketing & Product",
        defaultDepartment: "Design & Packaging",
        searchTerms: ["graphic", "designer", "artwork", "packaging designer", "creative", "กราฟิก", "ออกแบบ"],
      },
    ],
  },
  {
    group: "R&D, Quality & Regulatory",
    options: [
      {
        value: "R&D Manager / Formulator",
        label: "R&D Manager / Formulator",
        group: "R&D, Quality & Regulatory",
        defaultDepartment: "R&D / Formulation",
        searchTerms: ["r&d", "rnd", "formulator", "chemist", "cosmetic chemist", "research", "วิจัย", "นักเคมี"],
      },
      {
        value: "QA / QC Manager",
        label: "QA / QC Manager",
        group: "R&D, Quality & Regulatory",
        defaultDepartment: "Quality Assurance (QA/QC)",
        searchTerms: ["qa", "qc", "quality assurance", "quality control", "quality manager", "ควบคุมคุณภาพ"],
      },
      {
        value: "Regulatory / FDA Specialist",
        label: "Regulatory / FDA Specialist",
        group: "R&D, Quality & Regulatory",
        defaultDepartment: "Regulatory Affairs / FDA",
        searchTerms: ["regulatory", "ra", "fda", "registration", "compliance", "halal", "อย", "จดแจ้ง"],
      },
    ],
  },
  {
    group: "Sales, Commercial & Retail",
    options: [
      {
        value: "Sales Director / Head of Sales",
        label: "Sales Director / Head of Sales",
        group: "Sales, Commercial & Retail",
        defaultDepartment: "Sales & Business Development",
        searchTerms: ["sales director", "head of sales", "vp sales", "commercial director", "ผู้อำนวยการฝ่ายขาย"],
      },
      {
        value: "Sales Manager",
        label: "Sales Manager",
        group: "Sales, Commercial & Retail",
        defaultDepartment: "Sales & Business Development",
        searchTerms: ["sales manager", "bdm", "business development manager", "key account manager", "kam", "ผู้จัดการฝ่ายขาย"],
      },
      {
        value: "Sales Representative / Executive",
        label: "Sales Representative / Executive",
        group: "Sales, Commercial & Retail",
        defaultDepartment: "Sales & Business Development",
        searchTerms: ["sales", "sales rep", "sales executive", "account executive", "ae", "bd", "เซลส์", "ฝ่ายขาย"],
      },
      {
        value: "Category / Merchandising Manager",
        label: "Category / Merchandising Manager",
        group: "Sales, Commercial & Retail",
        defaultDepartment: "E-Commerce & Retail",
        searchTerms: ["category manager", "merchandising", "merchandiser", "retail buyer", "modern trade"],
      },
      {
        value: "E-Commerce Manager",
        label: "E-Commerce Manager",
        group: "Sales, Commercial & Retail",
        defaultDepartment: "E-Commerce & Retail",
        searchTerms: ["ecommerce", "e-commerce", "marketplace", "online manager", "shopee", "lazada", "amazon", "tiktok"],
      },
    ],
  },
  {
    group: "Operations, Supply Chain & Logistics",
    options: [
      {
        value: "Operations Manager",
        label: "Operations Manager",
        group: "Operations, Supply Chain & Logistics",
        defaultDepartment: "Operations",
        searchTerms: ["operations", "ops manager", "coo", "head of operations", "ผู้จัดการปฏิบัติการ"],
      },
      {
        value: "Supply Chain Manager",
        label: "Supply Chain Manager",
        group: "Operations, Supply Chain & Logistics",
        defaultDepartment: "Supply Chain & Planning",
        searchTerms: ["supply chain", "planner", "demand planner", "inventory manager", "ซัพพลายเชน"],
      },
      {
        value: "Logistics / Shipping Officer",
        label: "Logistics / Shipping Officer",
        group: "Operations, Supply Chain & Logistics",
        defaultDepartment: "Logistics & Shipping",
        searchTerms: ["logistics", "shipping", "freight", "forwarder", "customs", "clearance", "ชิปปิ้ง", "ขนส่ง"],
      },
      {
        value: "Warehouse / Inventory Manager",
        label: "Warehouse / Inventory Manager",
        group: "Operations, Supply Chain & Logistics",
        defaultDepartment: "Warehouse & Fulfillment",
        searchTerms: ["warehouse", "inventory", "stock", "storekeeper", "fulfillment", "คลังสินค้า"],
      },
      {
        value: "Production / Factory Manager",
        label: "Production / Factory Manager",
        group: "Operations, Supply Chain & Logistics",
        defaultDepartment: "Production & Manufacturing",
        searchTerms: ["production", "factory", "plant manager", "manufacturing", "โรงงาน", "ฝ่ายผลิต"],
      },
    ],
  },
  {
    group: "Finance, Legal & Administration",
    options: [
      {
        value: "CFO / Finance Manager",
        label: "CFO / Finance Manager",
        group: "Finance, Legal & Administration",
        defaultDepartment: "Finance & Accounting",
        searchTerms: ["cfo", "finance", "finance manager", "financial controller", "การเงิน"],
      },
      {
        value: "Accountant / Billing Officer",
        label: "Accountant / Billing Officer",
        group: "Finance, Legal & Administration",
        defaultDepartment: "Finance & Accounting",
        searchTerms: ["accountant", "accounting", "ap", "ar", "billing", "invoice", "บัญชี"],
      },
      {
        value: "Legal / Compliance Officer",
        label: "Legal / Compliance Officer",
        group: "Finance, Legal & Administration",
        defaultDepartment: "Legal & Compliance",
        searchTerms: ["legal", "counsel", "contract", "compliance", "กฎหมาย"],
      },
      {
        value: "Admin / Office Coordinator",
        label: "Admin / Office Coordinator",
        group: "Finance, Legal & Administration",
        defaultDepartment: "Administration / HR",
        searchTerms: ["admin", "administration", "office manager", "coordinator", "hr", "ธุรการ"],
      },
    ],
  },
  {
    group: "Other",
    options: [
      {
        value: "Consultant / Agent",
        label: "Consultant / Agent",
        group: "Other",
        defaultDepartment: "Other",
        searchTerms: ["consultant", "agent", "broker", "freelance", "advisor", "representative", "ตัวแทน", "ที่ปรึกษา"],
      },
      {
        value: "Other",
        label: "Other",
        group: "Other",
        defaultDepartment: "Other",
        searchTerms: ["other", "general", "misc", "อื่นๆ"],
      },
    ],
  },
];

export const CONTACT_ROLE_OPTIONS: ContactRoleOption[] = CONTACT_ROLE_GROUPS.flatMap(
  (g) => g.options
);

export const CONTACT_DEPARTMENT_OPTIONS: TaxonomyOption[] = CONTACT_DEPARTMENT_GROUPS.flatMap(
  (g) => g.options
);

const ROLE_BY_LOWER = new Map<string, ContactRoleOption>(
  CONTACT_ROLE_OPTIONS.map((o) => [o.value.toLowerCase(), o])
);

const DEPT_BY_LOWER = new Map<string, TaxonomyOption>(
  CONTACT_DEPARTMENT_OPTIONS.map((o) => [o.value.toLowerCase(), o])
);

const LEGACY_ROLE_ALIASES: Record<string, string> = {
  owner: "Owner / Founder",
  founder: "Owner / Founder",
  "brand owner": "Owner / Founder",
  ceo: "CEO / President",
  president: "CEO / President",
  md: "Managing Director (MD)",
  "managing director": "Managing Director (MD)",
  gm: "General Manager (GM)",
  "general manager": "General Manager (GM)",
  director: "Director / VP",
  purchase: "Buyer / Purchasing Officer",
  purchasing: "Buyer / Purchasing Officer",
  buyer: "Buyer / Purchasing Officer",
  procurement: "Buyer / Purchasing Officer",
  "จัดซื้อ": "Buyer / Purchasing Officer",
  "เจ้าของ": "Owner / Founder",
  sales: "Sales Representative / Executive",
  "sales rep": "Sales Representative / Executive",
  "ฝ่ายขาย": "Sales Representative / Executive",
  marketing: "Marketing Specialist",
  "r&d": "R&D Manager / Formulator",
  qa: "QA / QC Manager",
  qc: "QA / QC Manager",
  fda: "Regulatory / FDA Specialist",
  logistics: "Logistics / Shipping Officer",
  shipping: "Logistics / Shipping Officer",
  accounting: "Accountant / Billing Officer",
  accountant: "Accountant / Billing Officer",
  admin: "Admin / Office Coordinator",
};

const LEGACY_DEPT_ALIASES: Record<string, string> = {
  purchase: "Procurement / Purchasing",
  purchasing: "Procurement / Purchasing",
  procurement: "Procurement / Purchasing",
  sourcing: "Procurement / Purchasing",
  "จัดซื้อ": "Procurement / Purchasing",
  "แผนกจัดซื้อ": "Procurement / Purchasing",
  sales: "Sales & Business Development",
  "ฝ่ายขาย": "Sales & Business Development",
  bd: "Sales & Business Development",
  marketing: "Marketing & Brand",
  "การตลาด": "Marketing & Brand",
  import: "Import / Export",
  export: "Import / Export",
  "r&d": "R&D / Formulation",
  qa: "Quality Assurance (QA/QC)",
  qc: "Quality Assurance (QA/QC)",
  fda: "Regulatory Affairs / FDA",
  ra: "Regulatory Affairs / FDA",
  logistics: "Logistics & Shipping",
  shipping: "Logistics & Shipping",
  warehouse: "Warehouse & Fulfillment",
  production: "Production & Manufacturing",
  finance: "Finance & Accounting",
  accounting: "Finance & Accounting",
  "บัญชี": "Finance & Accounting",
  admin: "Administration / HR",
  hr: "Administration / HR",
  legal: "Legal & Compliance",
  it: "IT & Systems",
  management: "Executive / Management",
  executive: "Executive / Management",
};

export function findStandardContactRole(value?: string | null): ContactRoleOption | undefined {
  const key = (value || "").trim().toLowerCase();
  if (!key) return undefined;
  return ROLE_BY_LOWER.get(key);
}

export function findStandardContactDepartment(value?: string | null): TaxonomyOption | undefined {
  const key = (value || "").trim().toLowerCase();
  if (!key) return undefined;
  return DEPT_BY_LOWER.get(key);
}

/**
 * Maps legacy free-text role strings (e.g. "Owner", "Purchase", "Sales") to their canonical English option.
 */
export function suggestStandardContactRole(value?: string | null): ContactRoleOption | null {
  const key = (value || "").trim().toLowerCase();
  if (!key) return null;
  if (ROLE_BY_LOWER.has(key)) return null;
  const aliasTarget = LEGACY_ROLE_ALIASES[key];
  if (aliasTarget) {
    return ROLE_BY_LOWER.get(aliasTarget.toLowerCase()) ?? null;
  }
  return null;
}

/**
 * Maps legacy free-text department strings (e.g. "Purchase", "แผนกจัดซื้อ", "Sales") to their canonical English option.
 */
export function suggestStandardContactDepartment(value?: string | null): TaxonomyOption | null {
  const key = (value || "").trim().toLowerCase();
  if (!key) return null;
  if (DEPT_BY_LOWER.has(key)) return null;
  const aliasTarget = LEGACY_DEPT_ALIASES[key];
  if (aliasTarget) {
    return DEPT_BY_LOWER.get(aliasTarget.toLowerCase()) ?? null;
  }
  return null;
}

/**
 * Returns the default standard department associated with a selected standard role (used to auto-fill blank Department).
 */
export function getDefaultDepartmentForRole(roleValue?: string | null): string | null {
  const role = findStandardContactRole(roleValue);
  if (!role || role.defaultDepartment === "Other") return null;
  return role.defaultDepartment;
}
