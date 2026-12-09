"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { Prisma, ProductStatus, QuoteStatus } from "@prisma/client";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { notifyPrivatePipelineUpdate } from "@/lib/pipeline-security";
import { buildPrismaTokenSearchWhere } from "@/lib/smart-search";
import {
  CustomerLastQuotedPriceDTO,
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_IMPORTANT_NOTES,
  DEFAULT_QUOTATION_LAYOUT_OPTIONS,
  LinkedDocumentSummaryDTO,
  QUOTATION_DOCUMENT_TYPE_META,
  QuotationBankAccount,
  QuotationCurrency,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
  QuotationDetailDTO,
  QuotationDiscountType,
  QuotationDocumentType,
  QuotationHistoryStats,
  QuotationItemDTO,
  QuotationItemInput,
  QuotationItemType,
  QuotationLayoutOptions,
  QuotationListItemDTO,
  QuotationSalesRepOptionDTO,
  RequoteSeed,
  RequoteWarningDTO,
  calculateQuotationTotals,
  formatDocumentNumber,
  formatQuotationMoney,
  getDocumentNumberPrefix,
  normalizeDiscountType,
  normalizeDocumentType,
  normalizeFreeKeyCategory,
  parseBankAccountSnapshot,
  parseImportantNotes,
  parseQuotationLayoutOptions,
  parseQuoteSequence,
  parseStepTiersSnapshot,
  sanitizeDocumentNumber,
} from "@/lib/quotation/quotation-dto";
import {
  DEFAULT_USD_THB_RATE,
  ProductListItemDTO,
  ProductOverviewDTO,
  extractFallbackGrossWeight,
} from "@/lib/product/product-dto";

async function requireQuotationAccess() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new Error("Unauthorized");
  await requireAnyMenuPermission(session.user.id, session.user.role, [
    "quotation",
    "product",
    "pipeline.information",
    "pipeline.quotation",
  ]);
  return session;
}

function getBangkokYearMonth(date: Date = new Date()): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value) || date.getUTCFullYear();
  const month = Number(parts.find((p) => p.type === "month")?.value) || date.getUTCMonth() + 1;
  return { year, month };
}

async function computeNextSequentialDocumentNumber(
  documentType: QuotationDocumentType,
  date: Date = new Date(),
  offset: number = 0
): Promise<{ documentNumber: string; prefix: string; nextSeq: number }> {
  const { year, month } = getBangkokYearMonth(date);
  const prefix = getDocumentNumberPrefix(documentType, year, month);

  const existing = await prisma.quotation.findMany({
    where: {
      quoteNumber: {
        startsWith: prefix,
        mode: "insensitive",
      },
    },
    select: { quoteNumber: true },
  });

  let maxSeq = 0;
  for (const row of existing) {
    const seq = parseQuoteSequence(row.quoteNumber, prefix);
    if (seq > maxSeq) maxSeq = seq;
  }

  const nextSeq = maxSeq + 1 + offset;
  return {
    documentNumber: formatDocumentNumber(documentType, year, month, nextSeq),
    prefix,
    nextSeq,
  };
}

export async function getNextDocumentNumber(
  documentType: QuotationDocumentType,
  documentDateIso?: string | null
): Promise<{ documentNumber: string; prefix: string }> {
  await requireQuotationAccess();
  const safeType = normalizeDocumentType(documentType);
  const parsedDate = documentDateIso ? new Date(documentDateIso) : new Date();
  const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const { documentNumber, prefix } = await computeNextSequentialDocumentNumber(
    safeType,
    safeDate,
    0
  );
  return { documentNumber, prefix };
}

export async function checkDocumentNumberAvailable(
  rawDocumentNumber: string,
  documentType: QuotationDocumentType = "QUOTATION",
  documentDateIso?: string | null,
  excludeQuotationId?: string | null
): Promise<{
  available: boolean;
  normalized: string;
  suggested: string;
}> {
  await requireQuotationAccess();
  const normalized = sanitizeDocumentNumber(rawDocumentNumber || "");
  const safeType = normalizeDocumentType(documentType);
  const parsedDate = documentDateIso ? new Date(documentDateIso) : new Date();
  const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const { documentNumber: suggested } = await computeNextSequentialDocumentNumber(
    safeType,
    safeDate,
    0
  );

  if (!normalized) {
    return { available: false, normalized: "", suggested };
  }

  const conflict = await prisma.quotation.findFirst({
    where: {
      quoteNumber: {
        equals: normalized,
        mode: "insensitive",
      },
      ...(excludeQuotationId ? { id: { not: excludeQuotationId } } : {}),
    },
    select: { id: true },
  });

  return {
    available: !conflict,
    normalized,
    suggested,
  };
}

function parseCustomerSnapshot(
  raw: unknown,
  fallback: {
    companyId: string;
    companyName: string;
    country?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    taxId?: string | null;
  }
): QuotationCustomerSnapshot {
  if (raw && typeof raw === "object") {
    const obj = raw as Partial<QuotationCustomerSnapshot>;
    return {
      companyId: obj.companyId || fallback.companyId,
      companyName: obj.companyName || fallback.companyName,
      contactName: obj.contactName ?? null,
      email: obj.email ?? fallback.email ?? null,
      phone: obj.phone ?? fallback.phone ?? null,
      address: obj.address ?? fallback.address ?? null,
      country: obj.country ?? fallback.country ?? null,
      taxId: obj.taxId ?? fallback.taxId ?? null,
    };
  }
  return {
    companyId: fallback.companyId,
    companyName: fallback.companyName,
    contactName: null,
    email: fallback.email ?? null,
    phone: fallback.phone ?? null,
    address: fallback.address ?? null,
    country: fallback.country ?? null,
    taxId: fallback.taxId ?? null,
  };
}

function formatCompanyAddress(addr?: {
  formattedAddress?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  subdistrict?: string | null;
  district?: string | null;
  province?: string | null;
  postalCode?: string | null;
  country?: string | null;
} | null): string | null {
  if (!addr) return null;
  if (addr.formattedAddress?.trim()) return addr.formattedAddress.trim();
  const parts = [
    addr.addressLine1,
    addr.addressLine2,
    addr.subdistrict,
    addr.district,
    addr.province,
    addr.postalCode,
    addr.country,
  ]
    .map((p) => p?.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export async function getQuotationCustomers(): Promise<QuotationCustomerOptionDTO[]> {
  await requireQuotationAccess();

  const companies = await prisma.company.findMany({
    select: {
      id: true,
      name: true,
      displayName: true,
      country: true,
      email: true,
      emails: true,
      phone: true,
      phones: true,
      address: true,
      contacts: {
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
        },
        orderBy: [{ createdAt: "asc" }],
      },
      addresses: {
        select: {
          taxId: true,
          formattedAddress: true,
          addressLine1: true,
          addressLine2: true,
          subdistrict: true,
          district: true,
          province: true,
          postalCode: true,
          country: true,
          isDefault: true,
        },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        take: 1,
      },
      opportunities: {
        where: { status: "OPEN" },
        select: {
          id: true,
          topic: true,
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 10,
      },
      quotations: {
        select: {
          quoteNumber: true,
          createdAt: true,
          _count: {
            select: { items: true },
          },
        },
        orderBy: [{ createdAt: "desc" }],
        take: 1,
      },
      _count: {
        select: { quotations: true },
      },
    },
  });

  const mapped: QuotationCustomerOptionDTO[] = companies.map((c) => {
    const latestQuote = c.quotations[0] || null;
    const defaultAddr = c.addresses[0] || null;
    const resolvedAddress =
      formatCompanyAddress(defaultAddr) || c.address?.trim() || null;
    const primaryEmail = c.email?.trim() || c.emails?.[0]?.trim() || null;
    const primaryPhone = c.phone?.trim() || c.phones?.[0]?.trim() || null;

    return {
      id: c.id,
      name: c.name,
      displayName: c.displayName,
      country: c.country || defaultAddr?.country || null,
      email: primaryEmail,
      phone: primaryPhone,
      address: resolvedAddress,
      taxId: defaultAddr?.taxId?.trim() || null,
      contacts: c.contacts.map((ct) => ({
        id: ct.id,
        name: ct.name,
        email: ct.email,
        phone: ct.phone,
        role: ct.role,
      })),
      openOpportunities: c.opportunities.map((op) => ({
        id: op.id,
        topic: op.topic,
      })),
      lastQuotedAt: latestQuote ? latestQuote.createdAt.toISOString() : null,
      lastQuoteNumber: latestQuote?.quoteNumber || null,
      lastQuoteItemCount: latestQuote?._count.items || 0,
      quoteCount: c._count.quotations,
    };
  });

  return mapped.sort((a, b) => {
    if (a.lastQuotedAt && b.lastQuotedAt) {
      return b.lastQuotedAt.localeCompare(a.lastQuotedAt);
    }
    if (a.lastQuotedAt) return -1;
    if (b.lastQuotedAt) return 1;
    const nameA = (a.displayName || a.name || "").trim();
    const nameB = (b.displayName || b.name || "").trim();
    return nameA.localeCompare(nameB, undefined, { sensitivity: "base" });
  });
}

export async function getQuotationSalesReps(): Promise<QuotationSalesRepOptionDTO[]> {
  const session = await requireQuotationAccess();

  const exportUsers = await prisma.user.findMany({
    where: {
      departments: {
        some: {
          name: {
            equals: "Export",
            mode: "insensitive",
          },
        },
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      departments: {
        select: { name: true },
        take: 1,
      },
    },
    orderBy: [{ name: "asc" }],
  });

  const repMap = new Map<string, QuotationSalesRepOptionDTO>();
  for (const u of exportUsers) {
    repMap.set(u.id, {
      id: u.id,
      name: (u.name || u.email || "Sales Export").trim(),
      email: u.email,
      departmentName: u.departments[0]?.name || "Export",
    });
  }

  // Ensure current logged-in user is also selectable if Admin/Management outside Export
  if (session.user.id && !repMap.has(session.user.id)) {
    const me = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        name: true,
        email: true,
        departments: { select: { name: true }, take: 1 },
      },
    });
    if (me) {
      repMap.set(me.id, {
        id: me.id,
        name: (me.name || me.email || "Sales").trim(),
        email: me.email,
        departmentName: me.departments[0]?.name || null,
      });
    }
  }

  return Array.from(repMap.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getCustomerLastQuotedPrices(
  companyId: string
): Promise<CustomerLastQuotedPriceDTO[]> {
  await requireQuotationAccess();
  if (!companyId || !companyId.trim()) return [];

  const rows = await prisma.quotationItem.findMany({
    where: {
      itemType: "PRODUCT",
      unitPrice: { gt: 0 },
      quotation: {
        companyId,
        status: {
          in: [QuoteStatus.SENT, QuoteStatus.APPROVED, QuoteStatus.INVOICED],
        },
      },
    },
    select: {
      productId: true,
      variantId: true,
      unitPrice: true,
      quantity: true,
      units: true,
      quotation: {
        select: {
          quoteNumber: true,
          documentType: true,
          documentDate: true,
          createdAt: true,
          currency: true,
          status: true,
        },
      },
    },
    orderBy: [
      { quotation: { documentDate: "desc" } },
      { quotation: { createdAt: "desc" } },
    ],
    take: 300,
  });

  const seenVariant = new Set<string>();
  const seenProduct = new Set<string>();
  const results: CustomerLastQuotedPriceDTO[] = [];

  for (const row of rows) {
    const key = row.variantId
      ? `v:${row.variantId}`
      : row.productId
      ? `p:${row.productId}`
      : null;
    if (!key) continue;

    if (row.variantId) {
      if (seenVariant.has(row.variantId)) continue;
      seenVariant.add(row.variantId);
    } else if (row.productId) {
      if (seenProduct.has(row.productId)) continue;
      seenProduct.add(row.productId);
    }

    const docDate = row.quotation.documentDate || row.quotation.createdAt;
    results.push({
      productId: row.productId,
      variantId: row.variantId,
      unitPrice: row.unitPrice,
      currency: row.quotation.currency === "USD" ? "USD" : "THB",
      quoteNumber: row.quotation.quoteNumber,
      documentType: normalizeDocumentType(row.quotation.documentType),
      documentDate: docDate.toISOString(),
      cartons: row.quantity,
      units: row.units,
      status: row.quotation.status,
    });
  }

  return results;
}

/**
 * Controlled sync of FG line-item prices from a saved Quotation/Invoice back to CompanyPrice (stored in THB
 * so Overview Report margin formulas stay 100% consistent), recording sourceQuotationId & updatedAt.
 */
export async function syncQuotationPricesToCompanyPrice(
  quotationId: string
): Promise<{ success: true; syncedCount: number; productCount: number }> {
  await requireQuotationAccess();

  const quote = await prisma.quotation.findUnique({
    where: { id: quotationId },
    include: {
      items: {
        where: { itemType: "PRODUCT", unitPrice: { gt: 0 } },
        orderBy: [{ sortOrder: "asc" }],
      },
    },
  });
  if (!quote) {
    throw new Error("Quotation not found.");
  }

  const fxRate =
    quote.currency === "USD" && quote.exchangeRate && quote.exchangeRate > 0
      ? quote.exchangeRate
      : DEFAULT_USD_THB_RATE;

  const productPriceMap = new Map<string, number>();
  const variantPriceMap = new Map<string, number>();

  for (const item of quote.items) {
    const thbPrice =
      quote.currency === "USD"
        ? Math.round(item.unitPrice * fxRate * 100) / 100
        : Math.round(item.unitPrice * 100) / 100;
    if (thbPrice <= 0) continue;

    if (item.variantId) {
      variantPriceMap.set(item.variantId, thbPrice);
    }
    if (item.productId && !productPriceMap.has(item.productId)) {
      productPriceMap.set(item.productId, thbPrice);
    }
  }

  const targetVariantIds = Array.from(variantPriceMap.keys());
  if (targetVariantIds.length === 0) {
    return { success: true, syncedCount: 0, productCount: 0 };
  }

  const validVariants = await prisma.productVariant.findMany({
    where: { id: { in: targetVariantIds } },
    select: { id: true, productId: true },
  });

  const now = new Date();
  let syncedCount = 0;
  const touchedProductIds = new Set<string>();

  await prisma.$transaction(
    validVariants.map((v) => {
      const price = variantPriceMap.get(v.id)!;
      syncedCount += 1;
      touchedProductIds.add(v.productId);
      return prisma.companyPrice.upsert({
        where: {
          variantId_companyId: {
            variantId: v.id,
            companyId: quote.companyId,
          },
        },
        update: {
          price,
          currency: "THB",
          updatedAt: now,
          sourceQuotationId: quote.id,
        },
        create: {
          variantId: v.id,
          companyId: quote.companyId,
          price,
          currency: "THB",
          updatedAt: now,
          sourceQuotationId: quote.id,
        },
      });
    })
  );

  return {
    success: true,
    syncedCount,
    productCount: touchedProductIds.size,
  };
}

export interface CreateQuotationInput {
  documentType?: QuotationDocumentType;
  documentDate?: string | null;
  customQuoteNumber?: string | null;
  companyId: string;
  contactId?: string | null;
  opportunityId?: string | null;
  salesOwnerId?: string | null;
  revisionOfId?: string | null;
  title?: string | null;
  status?: QuoteStatus;
  currency: QuotationCurrency;
  exchangeRate?: number | null;
  incoterm?: string | null;
  shippedFrom?: string | null;
  shippedTo?: string | null;
  preparedBy?: string | null;
  countryOfOrigin?: string | null;
  shippingMark?: string | null;
  paymentTerm?: string | null;
  note?: string | null;
  discountType?: QuotationDiscountType;
  discountValue?: number;
  discountLabel?: string | null;
  vatRate?: number;
  bankAccountSnapshot?: QuotationBankAccount | null;
  importantNotes?: string[];
  validDays?: number;
  includeOrderQty: boolean;
  customerSnapshot: QuotationCustomerSnapshot;
  layoutOptions: QuotationLayoutOptions;
  items: QuotationItemInput[];
}

type FullQuotationRecord = Prisma.QuotationGetPayload<{
  include: {
    company: {
      select: {
        id: true;
        name: true;
        displayName: true;
        country: true;
        email: true;
        phone: true;
        address: true;
      };
    };
    creator: {
      select: {
        id: true;
        name: true;
        email: true;
        image: true;
      };
    };
    salesOwner: {
      select: {
        id: true;
        name: true;
        email: true;
      };
    };
    contact: {
      select: {
        id: true;
        name: true;
        email: true;
        phone: true;
      };
    };
    opportunity: {
      select: {
        id: true;
        topic: true;
      };
    };
    revisionOf: {
      select: {
        id: true;
        quoteNumber: true;
      };
    };
    revisions: {
      select: {
        id: true;
        quoteNumber: true;
        documentType: true;
        status: true;
        createdAt: true;
        totalAmount: true;
        currency: true;
      };
    };
    items: true;
  };
}>;

function mapQuotationRecordToDetailDTO(record: FullQuotationRecord): QuotationDetailDTO {
  const companyDisplayName = record.company.displayName || record.company.name;
  const customerSnapshot = parseCustomerSnapshot(record.customerSnapshot, {
    companyId: record.companyId,
    companyName: companyDisplayName,
    country: record.company.country,
    email: record.company.email,
    phone: record.company.phone,
    address: record.company.address,
  });
  const layoutOptions = parseQuotationLayoutOptions(record.layoutOptions);
  const currency: QuotationCurrency = record.currency === "USD" ? "USD" : "THB";
  const documentType = normalizeDocumentType(record.documentType);
  const discountType = normalizeDiscountType(record.discountType);

  const sortedItems = [...record.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const items: QuotationItemDTO[] = sortedItems.map((it) => {
    const itemType: QuotationItemType =
      it.itemType === "FREE_KEY" ? "FREE_KEY" : "PRODUCT";
    const resolvedUnits =
      it.units > 0
        ? it.units
        : it.quantity > 0
        ? it.quantity * (it.cartonQtySnapshot && it.cartonQtySnapshot > 0 ? it.cartonQtySnapshot : 1)
        : 0;

    return {
      id: it.id,
      quotationId: it.quotationId,
      sortOrder: it.sortOrder,
      itemType,
      freeKeyCategory:
        itemType === "FREE_KEY" && it.freeKeyCategory
          ? normalizeFreeKeyCategory(it.freeKeyCategory)
          : null,
      productId: it.productId || null,
      variantId: it.variantId || null,
      productNameSnapshot: it.productNameSnapshot || "Item",
      formulaNameSnapshot: it.formulaNameSnapshot || null,
      thaiDescriptionSnapshot: it.thaiDescriptionSnapshot || null,
      brandSnapshot: it.brandSnapshot,
      categorySnapshot: it.categorySnapshot,
      imageUrlSnapshot: it.imageUrlSnapshot,
      websiteUrlSnapshot: it.websiteUrlSnapshot || null,
      formulasSnapshot: it.formulasSnapshot || [],
      hsCodeSnapshot: it.hsCodeSnapshot,
      cartonQtySnapshot: it.cartonQtySnapshot,
      netWeightSnapshot: it.netWeightSnapshot ?? null,
      cartonGwSnapshot: it.cartonGwSnapshot,
      cartonDimSnapshot: it.cartonDimSnapshot,
      cbmSnapshot: it.cbmSnapshot,
      stepTiersSnapshot: parseStepTiersSnapshot(it.stepTiersSnapshot),
      quantity: it.quantity,
      units: resolvedUnits,
      unitPrice: it.unitPrice,
      discount: it.discount,
      totalPrice: it.totalPrice,
      totalNetWeight:
        typeof it.totalNetWeight === "number"
          ? it.totalNetWeight
          : it.quantity > 0 && it.netWeightSnapshot && it.netWeightSnapshot > 0
          ? Math.round(
              it.quantity *
                (it.cartonQtySnapshot && it.cartonQtySnapshot > 0 ? it.cartonQtySnapshot : 1) *
                it.netWeightSnapshot *
                1000
            ) / 1000
          : null,
      totalWeight: it.totalWeight,
      totalCBM: it.totalCBM,
      isManualPrice: it.isManualPrice,
    };
  });

  const documentDateIso = record.documentDate
    ? record.documentDate.toISOString()
    : record.createdAt.toISOString();

  const salesOwnerName =
    record.salesOwner?.name ||
    record.salesOwner?.email ||
    record.preparedBy ||
    record.creator.name ||
    record.creator.email ||
    "Sales";

  const linkedChildren: LinkedDocumentSummaryDTO[] = (record.revisions || [])
    .slice()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((rev) => ({
      id: rev.id,
      quoteNumber: rev.quoteNumber,
      documentType: normalizeDocumentType(rev.documentType),
      status: rev.status,
      createdAt: rev.createdAt.toISOString(),
      totalAmount: rev.totalAmount,
      currency: rev.currency === "USD" ? "USD" : "THB",
    }));

  return {
    id: record.id,
    quoteNumber: record.quoteNumber,
    documentType,
    documentDate: documentDateIso,
    title: record.title,
    status: record.status,
    currency,
    exchangeRate: record.exchangeRate,
    incoterm: record.incoterm || "FACTORY EX-WORK",
    shippedFrom: record.shippedFrom || "Bangkok, Thailand",
    shippedTo: record.shippedTo || customerSnapshot.country || null,
    preparedBy: salesOwnerName,
    countryOfOrigin: record.countryOfOrigin || "Thailand",
    shippingMark: record.shippingMark || null,
    paymentTerm: record.paymentTerm,
    note: record.note,
    discountType,
    discountValue: record.discountValue || 0,
    discountLabel: record.discountLabel || null,
    discountAmount: record.discountAmount || 0,
    vatRate: record.vatRate || 0,
    vatAmount: record.vatAmount || 0,
    subtotalAmount: record.subtotalAmount || record.totalAmount,
    includeOrderQty: record.includeOrderQty,
    totalCartons: record.totalCartons,
    totalPieces: record.totalPieces,
    totalAmount: record.totalAmount,
    totalNetWeight:
      record.totalNetWeight > 0
        ? record.totalNetWeight
        : Math.round(
            items.reduce((sum, i) => sum + (i.totalNetWeight || 0), 0) * 1000
          ) / 1000,
    totalWeight: record.totalWeight,
    totalCBM: record.totalCBM,
    companyId: record.companyId,
    companyName: companyDisplayName,
    contactId: record.contactId || null,
    contactName: record.contact?.name || customerSnapshot.contactName,
    country: customerSnapshot.country || record.company.country,
    opportunityId: record.opportunityId,
    opportunityTopic: record.opportunity?.topic || null,
    creatorId: record.creatorId,
    creatorName: record.creator.name || record.creator.email || "Sales",
    creatorImage: record.creator.image,
    salesOwnerId: record.salesOwnerId || record.creatorId,
    salesOwnerName,
    revisionOfId: record.revisionOfId,
    revisionOfQuoteNumber: record.revisionOf?.quoteNumber || null,
    linkedChildren,
    validUntil: record.validUntil ? record.validUntil.toISOString() : null,
    sentAt: record.sentAt ? record.sentAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    itemCount: items.length,
    previewProductNames: items.slice(0, 4).map((i) => i.productNameSnapshot),
    customerSnapshot: {
      ...customerSnapshot,
      companyName: companyDisplayName,
      contactName: record.contact?.name || customerSnapshot.contactName,
    },
    bankAccountSnapshot: parseBankAccountSnapshot(record.bankAccountSnapshot),
    importantNotes: parseImportantNotes(record.importantNotes),
    layoutOptions,
    items,
  };
}

export async function createQuotation(
  input: CreateQuotationInput
): Promise<{ success: true; quotation: QuotationDetailDTO }> {
  const session = await requireQuotationAccess();
  const creatorId = session.user.id;

  if (!input.companyId || !input.companyId.trim()) {
    throw new Error("Please select a customer account before saving.");
  }
  if (!input.items || input.items.length === 0) {
    throw new Error("At least 1 line item is required.");
  }

  const company = await prisma.company.findUnique({
    where: { id: input.companyId },
    select: {
      id: true,
      name: true,
      displayName: true,
      country: true,
      email: true,
      phone: true,
      address: true,
    },
  });
  if (!company) {
    throw new Error("Selected customer account was not found.");
  }

  let validContactId: string | null = null;
  let resolvedContactName: string | null = input.customerSnapshot?.contactName?.trim() || null;
  if (input.contactId) {
    const ct = await prisma.contact.findUnique({
      where: { id: input.contactId },
      select: { id: true, name: true, companyId: true },
    });
    if (ct && ct.companyId === company.id) {
      validContactId = ct.id;
      resolvedContactName = ct.name;
    }
  }

  let validSalesOwnerId: string = creatorId;
  let resolvedPreparedBy: string =
    input.preparedBy?.trim() || session.user.name || session.user.email || "Sales";
  if (input.salesOwnerId) {
    const owner = await prisma.user.findUnique({
      where: { id: input.salesOwnerId },
      select: { id: true, name: true, email: true },
    });
    if (owner) {
      validSalesOwnerId = owner.id;
      resolvedPreparedBy = (owner.name || owner.email || resolvedPreparedBy).trim();
    }
  }

  let validOpportunityId: string | null = null;
  if (input.opportunityId) {
    const opp = await prisma.opportunity.findUnique({
      where: { id: input.opportunityId },
      select: { id: true, companyId: true },
    });
    if (opp && (!opp.companyId || opp.companyId === company.id)) {
      validOpportunityId = opp.id;
    }
  }

  let validRevisionOfId: string | null = null;
  if (input.revisionOfId) {
    const parentQuote = await prisma.quotation.findUnique({
      where: { id: input.revisionOfId },
      select: { id: true },
    });
    if (parentQuote) {
      validRevisionOfId = parentQuote.id;
    }
  }

  const requestedVariantIds = input.items
    .map((i) => i.variantId)
    .filter((id): id is string => Boolean(id));
  const existingVariantIdSet = new Set(
    requestedVariantIds.length > 0
      ? (
          await prisma.productVariant.findMany({
            where: { id: { in: requestedVariantIds } },
            select: { id: true },
          })
        ).map((v) => v.id)
      : []
  );

  const sanitizedItems = input.items.map((item, idx) => {
    const isFreeKey = item.itemType === "FREE_KEY";
    const cartons = Math.max(0, Math.floor(item.quantity || 0));
    const units = Math.max(0, Math.floor(item.units || 0));
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const totalPrice =
      units > 0
        ? Math.round(units * unitPrice * 100) / 100
        : Math.max(0, Number(item.totalPrice) || 0);

    return {
      sortOrder: idx,
      itemType: isFreeKey ? "FREE_KEY" : "PRODUCT",
      freeKeyCategory: isFreeKey
        ? normalizeFreeKeyCategory(item.freeKeyCategory)
        : null,
      productId: isFreeKey ? null : item.productId || null,
      variantId:
        !isFreeKey && item.variantId && existingVariantIdSet.has(item.variantId)
          ? item.variantId
          : null,
      productNameSnapshot: item.productNameSnapshot.trim() || (isFreeKey ? "Custom Item" : "Product"),
      formulaNameSnapshot: item.formulaNameSnapshot?.trim() || null,
      thaiDescriptionSnapshot: item.thaiDescriptionSnapshot?.trim() || null,
      brandSnapshot: item.brandSnapshot || null,
      categorySnapshot: item.categorySnapshot || null,
      imageUrlSnapshot: isFreeKey ? null : item.imageUrlSnapshot || null,
      websiteUrlSnapshot: isFreeKey ? null : item.websiteUrlSnapshot || null,
      formulasSnapshot: Array.isArray(item.formulasSnapshot)
        ? item.formulasSnapshot.filter((f) => Boolean(f && f.trim()))
        : [],
      hsCodeSnapshot: item.hsCodeSnapshot || null,
      cartonQtySnapshot:
        typeof item.cartonQtySnapshot === "number" && item.cartonQtySnapshot > 0
          ? Math.floor(item.cartonQtySnapshot)
          : null,
      netWeightSnapshot:
        typeof item.netWeightSnapshot === "number" && item.netWeightSnapshot > 0
          ? item.netWeightSnapshot
          : null,
      cartonGwSnapshot:
        typeof item.cartonGwSnapshot === "number" && item.cartonGwSnapshot > 0
          ? item.cartonGwSnapshot
          : null,
      cartonDimSnapshot: item.cartonDimSnapshot || null,
      cbmSnapshot:
        typeof item.cbmSnapshot === "number" && item.cbmSnapshot > 0
          ? item.cbmSnapshot
          : null,
      stepTiersSnapshot: (item.stepTiersSnapshot || []) as unknown as Prisma.InputJsonValue,
      quantity: cartons,
      units,
      unitPrice,
      discount: Math.max(0, Number(item.discount) || 0),
      totalPrice,
      totalNetWeight:
        typeof item.totalNetWeight === "number" && item.totalNetWeight > 0
          ? Math.round(item.totalNetWeight * 1000) / 1000
          : null,
      totalWeight:
        typeof item.totalWeight === "number" && item.totalWeight > 0
          ? Math.round(item.totalWeight * 1000) / 1000
          : null,
      totalCBM:
        typeof item.totalCBM === "number" && item.totalCBM > 0
          ? Math.round(item.totalCBM * 10000) / 10000
          : null,
      isManualPrice: Boolean(item.isManualPrice),
    };
  });

  const documentType = normalizeDocumentType(input.documentType);
  const discountType = normalizeDiscountType(input.discountType);
  const discountValue = Math.max(0, Number(input.discountValue) || 0);
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));

  const totals = calculateQuotationTotals(sanitizedItems, {
    discountType,
    discountValue,
    vatRate,
  });

  const status: QuoteStatus = input.status || QuoteStatus.SENT;
  const now = new Date();
  const parsedDocDate = input.documentDate ? new Date(input.documentDate) : now;
  const documentDate = Number.isNaN(parsedDocDate.getTime()) ? now : parsedDocDate;
  const validDays =
    typeof input.validDays === "number" && input.validDays > 0 && input.validDays <= 365
      ? Math.floor(input.validDays)
      : 30;
  const validUntil = new Date(documentDate.getTime() + validDays * 24 * 60 * 60 * 1000);

  // Strictly lock companyName to the verified CRM Company record so snapshots can never drift from companyId
  const canonicalCompanyName = company.displayName || company.name;
  const customerSnapshot: QuotationCustomerSnapshot = {
    companyId: company.id,
    companyName: canonicalCompanyName,
    contactName: resolvedContactName || canonicalCompanyName,
    email: input.customerSnapshot?.email?.trim() || company.email || null,
    phone: input.customerSnapshot?.phone?.trim() || company.phone || null,
    address: input.customerSnapshot?.address?.trim() || company.address || null,
    country: input.customerSnapshot?.country?.trim() || company.country || null,
    taxId: input.customerSnapshot?.taxId?.trim() || null,
  };

  const bankAccountSnapshot =
    input.bankAccountSnapshot !== undefined
      ? input.bankAccountSnapshot
      : DEFAULT_BANK_ACCOUNT;

  const importantNotes = Array.isArray(input.importantNotes)
    ? input.importantNotes.map((n) => n.trim()).filter(Boolean)
    : [...DEFAULT_IMPORTANT_NOTES];

  const layoutOptions: QuotationLayoutOptions = {
    ...DEFAULT_QUOTATION_LAYOUT_OPTIONS,
    ...input.layoutOptions,
    includeOrderQty: Boolean(input.includeOrderQty),
  };

  const customNumber = input.customQuoteNumber
    ? sanitizeDocumentNumber(input.customQuoteNumber)
    : "";

  const includeRelations = {
    company: {
      select: {
        id: true,
        name: true,
        displayName: true,
        country: true,
        email: true,
        phone: true,
        address: true,
      },
    },
    creator: {
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
      },
    },
    salesOwner: {
      select: {
        id: true,
        name: true,
        email: true,
      },
    },
    contact: {
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
      },
    },
    opportunity: {
      select: {
        id: true,
        topic: true,
      },
    },
    revisionOf: {
      select: {
        id: true,
        quoteNumber: true,
      },
    },
    revisions: {
      select: {
        id: true,
        quoteNumber: true,
        documentType: true,
        status: true,
        createdAt: true,
        totalAmount: true,
        currency: true,
      },
    },
    items: true,
  } as const;

  const buildCreateData = (quoteNumber: string) => ({
    quoteNumber,
    documentType,
    documentDate,
    title: input.title?.trim() || null,
    status,
    currency: input.currency === "USD" ? "USD" : "THB",
    exchangeRate:
      typeof input.exchangeRate === "number" && input.exchangeRate > 0
        ? input.exchangeRate
        : null,
    incoterm: input.incoterm?.trim() || "FACTORY EX-WORK",
    shippedFrom: input.shippedFrom?.trim() || "Bangkok, Thailand",
    shippedTo: input.shippedTo?.trim() || null,
    preparedBy: resolvedPreparedBy,
    countryOfOrigin: input.countryOfOrigin?.trim() || "Thailand",
    shippingMark: input.shippingMark?.trim() || null,
    paymentTerm: input.paymentTerm?.trim() || null,
    note: input.note?.trim() || null,
    discountType,
    discountValue,
    discountLabel: input.discountLabel?.trim() || null,
    discountAmount: totals.discountAmount,
    vatRate,
    vatAmount: totals.vatAmount,
    subtotalAmount: totals.subtotalAmount,
    includeOrderQty: Boolean(input.includeOrderQty),
    totalCartons: totals.totalCartons,
    totalPieces: totals.totalPieces,
    totalAmount: totals.totalAmount,
    totalNetWeight: totals.totalNetWeight,
    totalWeight: totals.totalWeight,
    totalCBM: totals.totalCBM,
    customerSnapshot: customerSnapshot as unknown as Prisma.InputJsonValue,
    bankAccountSnapshot: (bankAccountSnapshot ?? null) as unknown as Prisma.InputJsonValue,
    importantNotes: importantNotes as unknown as Prisma.InputJsonValue,
    layoutOptions: layoutOptions as unknown as Prisma.InputJsonValue,
    companyId: company.id,
    contactId: validContactId,
    opportunityId: validOpportunityId,
    creatorId,
    salesOwnerId: validSalesOwnerId,
    revisionOfId: validRevisionOfId,
    validUntil,
    sentAt: status === QuoteStatus.SENT ? now : null,
    items: {
      create: sanitizedItems,
    },
  });

  let created: FullQuotationRecord | null = null;

  if (customNumber) {
    // 100% duplicate protection for manually edited document numbers:
    // Case-insensitive pre-check + PostgreSQL UNIQUE constraint guard.
    const existingConflict = await prisma.quotation.findFirst({
      where: {
        quoteNumber: {
          equals: customNumber,
          mode: "insensitive",
        },
      },
      select: { quoteNumber: true },
    });
    if (existingConflict) {
      throw new Error(
        `Document number "${customNumber}" is already in use. Please enter a different number or click Auto.`
      );
    }

    try {
      created = await prisma.quotation.create({
        data: buildCreateData(customNumber),
        include: includeRelations,
      });
    } catch (err) {
      const prismaErr = err as { code?: string };
      if (prismaErr?.code === "P2002") {
        throw new Error(
          `Document number "${customNumber}" is already in use. Please enter a different number or click Auto.`
        );
      }
      throw err;
    }
  } else {
    // 100% duplicate-proof automatic sequential numbering with concurrent P2002 retry
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const { documentNumber } = await computeNextSequentialDocumentNumber(
        documentType,
        documentDate,
        attempt
      );
      try {
        created = await prisma.quotation.create({
          data: buildCreateData(documentNumber),
          include: includeRelations,
        });
        break;
      } catch (err) {
        lastError = err;
        const prismaErr = err as { code?: string };
        if (prismaErr?.code === "P2002") {
          continue;
        }
        throw err;
      }
    }

    if (!created) {
      throw lastError instanceof Error
        ? lastError
        : new Error("Unable to generate an automatic document number. Please try again.");
    }
  }

  if (validOpportunityId && status === QuoteStatus.SENT) {
    await prisma.opportunity.updateMany({
      where: { id: validOpportunityId, quotedAt: null },
      data: { quotedAt: now },
    });
  }

  // Automatic System Activity Log on the linked Deal card whenever a Quotation/PI/Invoice/Packing List is saved
  if (validOpportunityId) {
    const docLabel =
      QUOTATION_DOCUMENT_TYPE_META[documentType]?.computerNoticeSubject || "Quotation";
    const statusSuffix = status === QuoteStatus.DRAFT ? " (Draft)" : "";
    const valueSummary =
      documentType === "PACKING_LIST"
        ? totals.totalCartons > 0
          ? ` (${totals.totalCartons} CTN)`
          : ""
        : totals.totalAmount > 0
        ? ` (${formatQuotationMoney(totals.totalAmount, input.currency === "USD" ? "USD" : "THB")})`
        : "";
    const systemContent = `Created ${docLabel} ${created.quoteNumber}${valueSummary}${statusSuffix}`;

    try {
      const createdLog = await prisma.activityLog.create({
        data: {
          opportunityId: validOpportunityId,
          userId: creatorId,
          type: "SYSTEM_UPDATE",
          content: systemContent,
        },
        include: {
          user: true,
          replies: { include: { user: true }, orderBy: { createdAt: "asc" } },
        },
      });
      void notifyPrivatePipelineUpdate(validOpportunityId, {
        action: "ACTIVITY_ADDED",
        dealId: validOpportunityId,
        activityLog: createdLog,
      }).catch((err) => {
        console.warn("[createQuotation] Failed to push quotation activity log:", err);
      });
    } catch (logErr) {
      console.warn("[createQuotation] Failed to create opportunity system log:", logErr);
    }
  }

  // Bidirectional QT -> INV lifecycle sync: when an Invoice is created from a parent Quotation/PI,
  // mark the parent document as INVOICED automatically.
  if (validRevisionOfId && documentType === "INVOICE") {
    await prisma.quotation.updateMany({
      where: {
        id: validRevisionOfId,
        documentType: { in: ["QUOTATION", "PROFORMA_INVOICE"] },
      },
      data: { status: QuoteStatus.INVOICED },
    });
  }

  return {
    success: true,
    quotation: mapQuotationRecordToDetailDTO(created),
  };
}

/**
 * Updates an existing saved Quotation / PI / Invoice / Packing List in place,
 * keeping its original ID & document number (unless explicitly changed to another unused number).
 */
export async function updateQuotation(
  id: string,
  input: CreateQuotationInput
): Promise<{ success: true; quotation: QuotationDetailDTO }> {
  const session = await requireQuotationAccess();
  const actorId = session.user.id;

  const existing = await prisma.quotation.findUnique({
    where: { id },
    select: {
      id: true,
      quoteNumber: true,
      documentType: true,
      status: true,
      sentAt: true,
      revisionOfId: true,
    },
  });
  if (!existing) {
    throw new Error("Quotation not found.");
  }

  if (!input.companyId || !input.companyId.trim()) {
    throw new Error("Please select a customer account before saving.");
  }
  if (!input.items || input.items.length === 0) {
    throw new Error("At least 1 line item is required.");
  }

  const company = await prisma.company.findUnique({
    where: { id: input.companyId },
    select: {
      id: true,
      name: true,
      displayName: true,
      country: true,
      email: true,
      phone: true,
      address: true,
    },
  });
  if (!company) {
    throw new Error("Selected customer account was not found.");
  }

  let validContactId: string | null = null;
  let resolvedContactName: string | null =
    input.customerSnapshot?.contactName?.trim() || null;
  if (input.contactId) {
    const ct = await prisma.contact.findUnique({
      where: { id: input.contactId },
      select: { id: true, name: true, companyId: true },
    });
    if (ct && ct.companyId === company.id) {
      validContactId = ct.id;
      resolvedContactName = ct.name;
    }
  }

  let validSalesOwnerId: string = actorId;
  let resolvedPreparedBy: string =
    input.preparedBy?.trim() || session.user.name || session.user.email || "Sales";
  if (input.salesOwnerId) {
    const owner = await prisma.user.findUnique({
      where: { id: input.salesOwnerId },
      select: { id: true, name: true, email: true },
    });
    if (owner) {
      validSalesOwnerId = owner.id;
      resolvedPreparedBy = (owner.name || owner.email || resolvedPreparedBy).trim();
    }
  }

  let validOpportunityId: string | null = null;
  if (input.opportunityId) {
    const opp = await prisma.opportunity.findUnique({
      where: { id: input.opportunityId },
      select: { id: true, companyId: true },
    });
    if (opp && (!opp.companyId || opp.companyId === company.id)) {
      validOpportunityId = opp.id;
    }
  }

  const requestedVariantIds = input.items
    .map((i) => i.variantId)
    .filter((vid): vid is string => Boolean(vid));
  const existingVariantIdSet = new Set(
    requestedVariantIds.length > 0
      ? (
          await prisma.productVariant.findMany({
            where: { id: { in: requestedVariantIds } },
            select: { id: true },
          })
        ).map((v) => v.id)
      : []
  );

  const sanitizedItems = input.items.map((item, idx) => {
    const isFreeKey = item.itemType === "FREE_KEY";
    const cartons = Math.max(0, Math.floor(item.quantity || 0));
    const units = Math.max(0, Math.floor(item.units || 0));
    const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
    const totalPrice =
      units > 0
        ? Math.round(units * unitPrice * 100) / 100
        : Math.max(0, Number(item.totalPrice) || 0);

    return {
      sortOrder: idx,
      itemType: isFreeKey ? "FREE_KEY" : "PRODUCT",
      freeKeyCategory: isFreeKey
        ? normalizeFreeKeyCategory(item.freeKeyCategory)
        : null,
      productId: isFreeKey ? null : item.productId || null,
      variantId:
        !isFreeKey && item.variantId && existingVariantIdSet.has(item.variantId)
          ? item.variantId
          : null,
      productNameSnapshot:
        item.productNameSnapshot.trim() || (isFreeKey ? "Custom Item" : "Product"),
      formulaNameSnapshot: item.formulaNameSnapshot?.trim() || null,
      thaiDescriptionSnapshot: item.thaiDescriptionSnapshot?.trim() || null,
      brandSnapshot: item.brandSnapshot || null,
      categorySnapshot: item.categorySnapshot || null,
      imageUrlSnapshot: isFreeKey ? null : item.imageUrlSnapshot || null,
      websiteUrlSnapshot: isFreeKey ? null : item.websiteUrlSnapshot || null,
      formulasSnapshot: Array.isArray(item.formulasSnapshot)
        ? item.formulasSnapshot.filter((f) => Boolean(f && f.trim()))
        : [],
      hsCodeSnapshot: item.hsCodeSnapshot || null,
      cartonQtySnapshot:
        typeof item.cartonQtySnapshot === "number" && item.cartonQtySnapshot > 0
          ? Math.floor(item.cartonQtySnapshot)
          : null,
      netWeightSnapshot:
        typeof item.netWeightSnapshot === "number" && item.netWeightSnapshot > 0
          ? item.netWeightSnapshot
          : null,
      cartonGwSnapshot:
        typeof item.cartonGwSnapshot === "number" && item.cartonGwSnapshot > 0
          ? item.cartonGwSnapshot
          : null,
      cartonDimSnapshot: item.cartonDimSnapshot || null,
      cbmSnapshot:
        typeof item.cbmSnapshot === "number" && item.cbmSnapshot > 0
          ? item.cbmSnapshot
          : null,
      stepTiersSnapshot: (item.stepTiersSnapshot || []) as unknown as Prisma.InputJsonValue,
      quantity: cartons,
      units,
      unitPrice,
      discount: Math.max(0, Number(item.discount) || 0),
      totalPrice,
      totalNetWeight:
        typeof item.totalNetWeight === "number" && item.totalNetWeight > 0
          ? Math.round(item.totalNetWeight * 1000) / 1000
          : null,
      totalWeight:
        typeof item.totalWeight === "number" && item.totalWeight > 0
          ? Math.round(item.totalWeight * 1000) / 1000
          : null,
      totalCBM:
        typeof item.totalCBM === "number" && item.totalCBM > 0
          ? Math.round(item.totalCBM * 10000) / 10000
          : null,
      isManualPrice: Boolean(item.isManualPrice),
    };
  });

  const documentType = normalizeDocumentType(input.documentType);
  const discountType = normalizeDiscountType(input.discountType);
  const discountValue = Math.max(0, Number(input.discountValue) || 0);
  const vatRate = Math.max(0, Math.min(100, Number(input.vatRate) || 0));

  const totals = calculateQuotationTotals(sanitizedItems, {
    discountType,
    discountValue,
    vatRate,
  });

  const status: QuoteStatus = input.status || existing.status || QuoteStatus.SENT;
  const now = new Date();
  const parsedDocDate = input.documentDate ? new Date(input.documentDate) : now;
  const documentDate = Number.isNaN(parsedDocDate.getTime()) ? now : parsedDocDate;
  const validDays =
    typeof input.validDays === "number" && input.validDays > 0 && input.validDays <= 365
      ? Math.floor(input.validDays)
      : 30;
  const validUntil = new Date(documentDate.getTime() + validDays * 24 * 60 * 60 * 1000);

  const canonicalCompanyName = company.displayName || company.name;
  const customerSnapshot: QuotationCustomerSnapshot = {
    companyId: company.id,
    companyName: canonicalCompanyName,
    contactName: resolvedContactName || canonicalCompanyName,
    email: input.customerSnapshot?.email?.trim() || company.email || null,
    phone: input.customerSnapshot?.phone?.trim() || company.phone || null,
    address: input.customerSnapshot?.address?.trim() || company.address || null,
    country: input.customerSnapshot?.country?.trim() || company.country || null,
    taxId: input.customerSnapshot?.taxId?.trim() || null,
  };

  const bankAccountSnapshot =
    input.bankAccountSnapshot !== undefined
      ? input.bankAccountSnapshot
      : DEFAULT_BANK_ACCOUNT;

  const importantNotes = Array.isArray(input.importantNotes)
    ? input.importantNotes.map((n) => n.trim()).filter(Boolean)
    : [...DEFAULT_IMPORTANT_NOTES];

  const layoutOptions: QuotationLayoutOptions = {
    ...DEFAULT_QUOTATION_LAYOUT_OPTIONS,
    ...input.layoutOptions,
    includeOrderQty: Boolean(input.includeOrderQty),
  };

  const targetNumber = input.customQuoteNumber
    ? sanitizeDocumentNumber(input.customQuoteNumber)
    : existing.quoteNumber;

  if (!targetNumber) {
    throw new Error("Document number cannot be empty.");
  }

  if (targetNumber.toLowerCase() !== existing.quoteNumber.toLowerCase()) {
    const conflict = await prisma.quotation.findFirst({
      where: {
        quoteNumber: { equals: targetNumber, mode: "insensitive" },
        id: { not: id },
      },
      select: { id: true },
    });
    if (conflict) {
      throw new Error(
        `Document number "${targetNumber}" is already in use. Please choose another number.`
      );
    }
  }

  const includeRelations = {
    company: {
      select: {
        id: true,
        name: true,
        displayName: true,
        country: true,
        email: true,
        phone: true,
        address: true,
      },
    },
    creator: {
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
      },
    },
    salesOwner: {
      select: {
        id: true,
        name: true,
        email: true,
      },
    },
    contact: {
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
      },
    },
    opportunity: {
      select: {
        id: true,
        topic: true,
      },
    },
    revisionOf: {
      select: {
        id: true,
        quoteNumber: true,
      },
    },
    revisions: {
      select: {
        id: true,
        quoteNumber: true,
        documentType: true,
        status: true,
        createdAt: true,
        totalAmount: true,
        currency: true,
      },
    },
    items: true,
  } as const;

  let updated: FullQuotationRecord;
  try {
    updated = await prisma.quotation.update({
      where: { id },
      data: {
        quoteNumber: targetNumber,
        documentType,
        documentDate,
        title: input.title?.trim() || null,
        status,
        currency: input.currency === "USD" ? "USD" : "THB",
        exchangeRate:
          typeof input.exchangeRate === "number" && input.exchangeRate > 0
            ? input.exchangeRate
            : null,
        incoterm: input.incoterm?.trim() || "FACTORY EX-WORK",
        shippedFrom: input.shippedFrom?.trim() || "Bangkok, Thailand",
        shippedTo: input.shippedTo?.trim() || null,
        preparedBy: resolvedPreparedBy,
        countryOfOrigin: input.countryOfOrigin?.trim() || "Thailand",
        shippingMark: input.shippingMark?.trim() || null,
        paymentTerm: input.paymentTerm?.trim() || null,
        note: input.note?.trim() || null,
        discountType,
        discountValue,
        discountLabel: input.discountLabel?.trim() || null,
        discountAmount: totals.discountAmount,
        vatRate,
        vatAmount: totals.vatAmount,
        subtotalAmount: totals.subtotalAmount,
        includeOrderQty: Boolean(input.includeOrderQty),
        totalCartons: totals.totalCartons,
        totalPieces: totals.totalPieces,
        totalAmount: totals.totalAmount,
        totalNetWeight: totals.totalNetWeight,
        totalWeight: totals.totalWeight,
        totalCBM: totals.totalCBM,
        customerSnapshot: customerSnapshot as unknown as Prisma.InputJsonValue,
        bankAccountSnapshot: (bankAccountSnapshot ?? null) as unknown as Prisma.InputJsonValue,
        importantNotes: importantNotes as unknown as Prisma.InputJsonValue,
        layoutOptions: layoutOptions as unknown as Prisma.InputJsonValue,
        companyId: company.id,
        contactId: validContactId,
        opportunityId: validOpportunityId,
        salesOwnerId: validSalesOwnerId,
        validUntil,
        sentAt:
          status === QuoteStatus.SENT && !existing.sentAt ? now : existing.sentAt,
        items: {
          deleteMany: {},
          create: sanitizedItems,
        },
      },
      include: includeRelations,
    });
  } catch (err) {
    const prismaErr = err as { code?: string };
    if (prismaErr?.code === "P2002") {
      throw new Error(
        `Document number "${targetNumber}" is already in use. Please choose another number.`
      );
    }
    throw err;
  }

  if (validOpportunityId) {
    const docLabel =
      QUOTATION_DOCUMENT_TYPE_META[documentType]?.computerNoticeSubject || "Quotation";
    const valueSummary =
      documentType === "PACKING_LIST"
        ? totals.totalCartons > 0
          ? ` (${totals.totalCartons} CTN)`
          : ""
        : totals.totalAmount > 0
        ? ` (${formatQuotationMoney(totals.totalAmount, input.currency === "USD" ? "USD" : "THB")})`
        : "";
    const systemContent = `Updated ${docLabel} ${updated.quoteNumber}${valueSummary}`;

    try {
      const createdLog = await prisma.activityLog.create({
        data: {
          opportunityId: validOpportunityId,
          userId: actorId,
          type: "SYSTEM_UPDATE",
          content: systemContent,
        },
        include: {
          user: true,
          replies: { include: { user: true }, orderBy: { createdAt: "asc" } },
        },
      });
      void notifyPrivatePipelineUpdate(validOpportunityId, {
        action: "ACTIVITY_ADDED",
        dealId: validOpportunityId,
        activityLog: createdLog,
      }).catch((err) => {
        console.warn("[updateQuotation] Failed to push quotation update log:", err);
      });
    } catch (logErr) {
      console.warn("[updateQuotation] Failed to create opportunity update log:", logErr);
    }
  }

  return {
    success: true,
    quotation: mapQuotationRecordToDetailDTO(updated),
  };
}

export async function getQuotations(params?: {
  search?: string;
  status?: QuoteStatus | "ALL";
  documentType?: QuotationDocumentType | "ALL";
  companyId?: string;
  creatorId?: string;
  limit?: number;
}): Promise<{
  quotations: QuotationListItemDTO[];
  stats: QuotationHistoryStats;
  customerFilters: Array<{ id: string; name: string; count: number }>;
}> {
  await requireQuotationAccess();

  const where: Prisma.QuotationWhereInput = {};
  if (params?.status && params.status !== "ALL") {
    where.status = params.status;
  }
  if (params?.documentType && params.documentType !== "ALL") {
    where.documentType = params.documentType;
  }
  if (params?.companyId && params.companyId !== "ALL") {
    where.companyId = params.companyId;
  }
  if (params?.creatorId && params.creatorId !== "ALL") {
    where.creatorId = params.creatorId;
  }
  if (params?.search && params.search.trim()) {
    const searchClause = buildPrismaTokenSearchWhere<Prisma.QuotationWhereInput>(
      params.search,
      (token) => [
        { quoteNumber: { contains: token, mode: "insensitive" } },
        { title: { contains: token, mode: "insensitive" } },
        { preparedBy: { contains: token, mode: "insensitive" } },
        { company: { name: { contains: token, mode: "insensitive" } } },
        { company: { displayName: { contains: token, mode: "insensitive" } } },
        { creator: { name: { contains: token, mode: "insensitive" } } },
        { salesOwner: { name: { contains: token, mode: "insensitive" } } },
        {
          items: {
            some: {
              OR: [
                { productNameSnapshot: { contains: token, mode: "insensitive" } },
                { thaiDescriptionSnapshot: { contains: token, mode: "insensitive" } },
                { brandSnapshot: { contains: token, mode: "insensitive" } },
                { categorySnapshot: { contains: token, mode: "insensitive" } },
              ],
            },
          },
        },
      ]
    );
    if (searchClause) {
      Object.assign(where, searchClause);
    }
  }

  const take = Math.min(Math.max(params?.limit ?? 150, 1), 300);

  const [rows, statusCounts, docTypeCounts, companyGroups] = await Promise.all([
    prisma.quotation.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take,
      include: {
        company: {
          select: {
            id: true,
            name: true,
            displayName: true,
            country: true,
          },
        },
        creator: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
          },
        },
        salesOwner: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        contact: {
          select: {
            id: true,
            name: true,
          },
        },
        opportunity: {
          select: {
            id: true,
            topic: true,
          },
        },
        revisionOf: {
          select: {
            id: true,
            quoteNumber: true,
          },
        },
        revisions: {
          select: {
            id: true,
            quoteNumber: true,
            documentType: true,
            status: true,
            createdAt: true,
            totalAmount: true,
            currency: true,
          },
        },
        items: {
          select: {
            productNameSnapshot: true,
            sortOrder: true,
          },
          orderBy: [{ sortOrder: "asc" }],
        },
      },
    }),
    prisma.quotation.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.quotation.groupBy({
      by: ["documentType"],
      _count: { _all: true },
    }),
    prisma.quotation.groupBy({
      by: ["companyId"],
      _count: { _all: true },
    }),
  ]);

  const stats: QuotationHistoryStats = {
    all: 0,
    draft: 0,
    sent: 0,
    approved: 0,
    rejected: 0,
    invoiced: 0,
    byDocumentType: {
      QUOTATION: 0,
      PROFORMA_INVOICE: 0,
      INVOICE: 0,
      PACKING_LIST: 0,
    },
  };
  for (const row of statusCounts) {
    const c = row._count._all;
    stats.all += c;
    if (row.status === QuoteStatus.DRAFT) stats.draft = c;
    else if (row.status === QuoteStatus.SENT) stats.sent = c;
    else if (row.status === QuoteStatus.APPROVED) stats.approved = c;
    else if (row.status === QuoteStatus.REJECTED) stats.rejected = c;
    else if (row.status === QuoteStatus.INVOICED) stats.invoiced = c;
  }
  for (const row of docTypeCounts) {
    const dt = normalizeDocumentType(row.documentType);
    stats.byDocumentType[dt] = (stats.byDocumentType[dt] || 0) + row._count._all;
  }

  const companyIds = companyGroups.map((g) => g.companyId);
  const companyMeta =
    companyIds.length > 0
      ? await prisma.company.findMany({
          where: { id: { in: companyIds } },
          select: { id: true, name: true, displayName: true },
        })
      : [];
  const companyNameMap = new Map(
    companyMeta.map((c) => [c.id, c.displayName || c.name])
  );
  const customerFilters = companyGroups
    .map((g) => ({
      id: g.companyId,
      name: companyNameMap.get(g.companyId) || "Customer",
      count: g._count._all,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const quotations: QuotationListItemDTO[] = rows.map((r) => {
    const snap = parseCustomerSnapshot(r.customerSnapshot, {
      companyId: r.companyId,
      companyName: r.company.displayName || r.company.name,
      country: r.company.country,
    });
    const canonicalName = r.company.displayName || r.company.name;
    const ownerName =
      r.salesOwner?.name ||
      r.salesOwner?.email ||
      r.preparedBy ||
      r.creator.name ||
      r.creator.email ||
      "Sales";
    const linkedChildren: LinkedDocumentSummaryDTO[] = (r.revisions || [])
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((rev) => ({
        id: rev.id,
        quoteNumber: rev.quoteNumber,
        documentType: normalizeDocumentType(rev.documentType),
        status: rev.status,
        createdAt: rev.createdAt.toISOString(),
        totalAmount: rev.totalAmount,
        currency: rev.currency === "USD" ? "USD" : "THB",
      }));

    return {
      id: r.id,
      quoteNumber: r.quoteNumber,
      documentType: normalizeDocumentType(r.documentType),
      documentDate: r.documentDate
        ? r.documentDate.toISOString()
        : r.createdAt.toISOString(),
      title: r.title,
      status: r.status,
      currency: r.currency === "USD" ? "USD" : "THB",
      incoterm: r.incoterm,
      includeOrderQty: r.includeOrderQty,
      totalCartons: r.totalCartons,
      totalPieces: r.totalPieces,
      subtotalAmount: r.subtotalAmount || r.totalAmount,
      discountAmount: r.discountAmount || 0,
      vatAmount: r.vatAmount || 0,
      totalAmount: r.totalAmount,
      totalNetWeight: r.totalNetWeight || 0,
      totalWeight: r.totalWeight,
      totalCBM: r.totalCBM,
      companyId: r.companyId,
      companyName: canonicalName,
      contactId: r.contactId || null,
      contactName: r.contact?.name || snap.contactName,
      country: snap.country || r.company.country,
      opportunityId: r.opportunityId,
      opportunityTopic: r.opportunity?.topic || null,
      creatorId: r.creatorId,
      creatorName: ownerName,
      creatorImage: r.creator.image,
      salesOwnerId: r.salesOwnerId || r.creatorId,
      salesOwnerName: ownerName,
      revisionOfId: r.revisionOfId,
      revisionOfQuoteNumber: r.revisionOf?.quoteNumber || null,
      linkedChildren,
      validUntil: r.validUntil ? r.validUntil.toISOString() : null,
      sentAt: r.sentAt ? r.sentAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      itemCount: r.items.length,
      previewProductNames: r.items.slice(0, 4).map((i) => i.productNameSnapshot),
    };
  });

  return {
    quotations,
    stats,
    customerFilters,
  };
}

export async function getQuotationById(id: string): Promise<QuotationDetailDTO | null> {
  await requireQuotationAccess();
  if (!id) return null;

  const record = await prisma.quotation.findUnique({
    where: { id },
    include: {
      company: {
        select: {
          id: true,
          name: true,
          displayName: true,
          country: true,
          email: true,
          phone: true,
          address: true,
        },
      },
      creator: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      salesOwner: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      contact: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
        },
      },
      opportunity: {
        select: {
          id: true,
          topic: true,
        },
      },
      revisionOf: {
        select: {
          id: true,
          quoteNumber: true,
        },
      },
      revisions: {
        select: {
          id: true,
          quoteNumber: true,
          documentType: true,
          status: true,
          createdAt: true,
          totalAmount: true,
          currency: true,
        },
      },
      items: {
        orderBy: [{ sortOrder: "asc" }],
      },
    },
  });

  if (!record) return null;
  return mapQuotationRecordToDetailDTO(record);
}

export async function updateQuotationStatus(
  id: string,
  status: QuoteStatus
): Promise<{
  success: boolean;
  id: string;
  status: QuoteStatus;
  sentAt: string | null;
  updatedAt: string;
}> {
  await requireQuotationAccess();

  const existing = await prisma.quotation.findUnique({
    where: { id },
    select: { id: true, sentAt: true, opportunityId: true },
  });
  if (!existing) throw new Error("Quotation not found.");

  const now = new Date();
  const nextSentAt =
    status === QuoteStatus.SENT && !existing.sentAt ? now : existing.sentAt;

  const updated = await prisma.quotation.update({
    where: { id },
    data: {
      status,
      sentAt: nextSentAt,
    },
    select: {
      id: true,
      status: true,
      sentAt: true,
      updatedAt: true,
    },
  });

  if (status === QuoteStatus.SENT && existing.opportunityId) {
    await prisma.opportunity.updateMany({
      where: { id: existing.opportunityId, quotedAt: null },
      data: { quotedAt: now },
    });
  }

  return {
    success: true,
    id: updated.id,
    status: updated.status,
    sentAt: updated.sentAt ? updated.sentAt.toISOString() : null,
    updatedAt: updated.updatedAt.toISOString(),
  };
}

export async function deleteQuotation(
  id: string
): Promise<{ success: boolean; deletedId: string }> {
  const session = await requireQuotationAccess();

  const existing = await prisma.quotation.findUnique({
    where: { id },
    select: { id: true, creatorId: true },
  });
  if (!existing) throw new Error("Quotation not found.");

  const canDelete =
    existing.creatorId === session.user.id ||
    session.user.role === "ADMIN" ||
    session.user.role === "MANAGEMENT";

  if (!canDelete) {
    throw new Error("Forbidden");
  }

  await prisma.quotation.delete({
    where: { id },
  });

  return { success: true, deletedId: id };
}

export async function getRequotePayload(
  id: string,
  overrideDocumentType?: QuotationDocumentType,
  mode: "duplicate" | "edit" = "duplicate"
): Promise<{
  seed: RequoteSeed;
  selectedProducts: ProductListItemDTO[];
  initialOverviews: ProductOverviewDTO[];
  missingProductCount: number;
}> {
  await requireQuotationAccess();
  const quote = await getQuotationById(id);
  if (!quote) throw new Error("Quotation not found.");

  const productIds = Array.from(
    new Set(
      quote.items
        .filter((i) => i.itemType !== "FREE_KEY" && Boolean(i.productId))
        .map((i) => i.productId as string)
    )
  );

  const rawProducts =
    productIds.length > 0
      ? await prisma.product.findMany({
          where: { id: { in: productIds } },
          include: {
            variants: {
              include: {
                customPrices: {
                  include: {
                    company: {
                      select: {
                        id: true,
                        name: true,
                        displayName: true,
                      },
                    },
                  },
                },
              },
              orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            },
          },
        })
      : [];

  const productMap = new Map(rawProducts.map((p) => [p.id, p]));
  const selectedProducts: ProductListItemDTO[] = [];
  const initialOverviews: ProductOverviewDTO[] = [];
  let missingProductCount = 0;

  for (const pid of productIds) {
    const p = productMap.get(pid);
    if (!p) {
      missingProductCount += 1;
      continue;
    }

    const variants = p.variants || [];
    const prices = variants.map((v) => v.price).filter((pr) => pr > 0);
    const defaultVariant = variants.find((v) => v.isDefault) || variants[0];
    const anyGwVariant = variants.find((v) => v.cartonGrossWeight && v.cartonGrossWeight > 0);
    const fallbackGw = extractFallbackGrossWeight(p.websiteUrl);
    const grossWeights = variants
      .map((v) => v.cartonGrossWeight)
      .filter((w): w is number => typeof w === "number" && w > 0);
    const resolvedGw =
      (defaultVariant?.cartonGrossWeight && defaultVariant.cartonGrossWeight > 0
        ? defaultVariant.cartonGrossWeight
        : anyGwVariant?.cartonGrossWeight) ?? fallbackGw;

    const formulas = variants
      .map((v) => v.formula)
      .filter((f): f is string => Boolean(f && f.trim() !== ""));
    const availableFormulas = variants
      .filter((v) => (v.status ?? ProductStatus.AVAILABLE) === ProductStatus.AVAILABLE)
      .map((v) => v.formula)
      .filter((f): f is string => Boolean(f && f.trim() !== ""));

    selectedProducts.push({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      websiteUrl: p.websiteUrl,
      status: p.status,
      starRating: p.starRating || 0,
      hsCode: p.hsCode,
      cbm: p.cbm,
      cartonDimension: p.cartonDimension,
      cartonWidth: p.cartonWidth,
      cartonLength: p.cartonLength,
      cartonHeight: p.cartonHeight,
      cartonQuantity: p.cartonQuantity,
      cartonGrossWeight: resolvedGw,
      minGrossWeight: grossWeights.length > 0 ? Math.min(...grossWeights) : fallbackGw,
      maxGrossWeight: grossWeights.length > 0 ? Math.max(...grossWeights) : fallbackGw,
      variantCount: variants.length,
      minPrice: prices.length > 0 ? Math.min(...prices) : 0,
      maxPrice: prices.length > 0 ? Math.max(...prices) : 0,
      primaryImageUrl:
        defaultVariant?.imageUrl ||
        variants.find((v) => v.imageUrl && v.imageUrl.trim() !== "")?.imageUrl ||
        null,
      formulas,
      availableFormulas,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      revision: p.updatedAt.toISOString(),
    });

    initialOverviews.push({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.category,
      description: p.description,
      websiteUrl: p.websiteUrl,
      status: p.status,
      starRating: p.starRating || 0,
      hsCode: p.hsCode,
      cartonDimension: p.cartonDimension,
      cartonWidth: p.cartonWidth,
      cartonLength: p.cartonLength,
      cartonHeight: p.cartonHeight,
      cbm: p.cbm,
      cartonQuantity: p.cartonQuantity,
      cartonGrossWeight: resolvedGw,
      remark: p.remark,
      variants: variants.map((v) => ({
        id: v.id,
        productId: v.productId,
        sku: v.sku,
        fullName: v.fullName,
        thaiName: v.thaiName,
        formula: v.formula,
        imageUrl: v.imageUrl,
        price: v.price,
        productCost: v.productCost,
        priceCondition: v.priceCondition,
        netWeight: v.netWeight,
        cartonGrossWeight: v.cartonGrossWeight,
        status: v.status || ProductStatus.AVAILABLE,
        isDefault: v.isDefault,
        order: v.order ?? 0,
        customPrices: (v.customPrices || []).map((cp) => ({
          id: cp.id,
          companyId: cp.companyId,
          companyName: cp.company?.displayName || cp.company?.name || "Unknown",
          price: cp.price,
        })),
      })),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    });
  }

  const warnings: RequoteWarningDTO[] = [];
  const itemQuantitiesByProductId: Record<string, number> = {};
  const manualPricesByProductId: RequoteSeed["manualPricesByProductId"] = {};
  const sanitizedRequoteItems: QuotationItemInput[] = [];

  for (const item of quote.items) {
    if (item.itemType === "FREE_KEY" || !item.productId) {
      const { id: _id, quotationId: _qid, ...rest } = item;
      sanitizedRequoteItems.push(rest);
      continue;
    }

    const liveProduct = productMap.get(item.productId);
    if (!liveProduct) {
      warnings.push({
        type: "PRODUCT_DELETED",
        productName: item.productNameSnapshot,
        formulaName: item.formulaNameSnapshot || null,
      });
      continue;
    }

    const allLiveVariants = liveProduct.variants || [];
    const inStockVariants = allLiveVariants.filter(
      (v) => (v.status ?? ProductStatus.AVAILABLE) === ProductStatus.AVAILABLE
    );
    let resolvedVariantId = item.variantId;
    if (item.variantId) {
      const matchedLive = allLiveVariants.find((v) => v.id === item.variantId);
      if (!matchedLive) {
        const fallbackVariant =
          inStockVariants.find((v) => v.isDefault) ||
          inStockVariants[0] ||
          allLiveVariants.find((v) => v.isDefault) ||
          allLiveVariants[0] ||
          null;
        warnings.push({
          type: "VARIANT_UNAVAILABLE",
          productName: item.productNameSnapshot,
          formulaName: item.formulaNameSnapshot || null,
          fallbackFormulaName: fallbackVariant?.formula || null,
        });
        resolvedVariantId = fallbackVariant?.id || null;
      }
    }

    const { id: _id, quotationId: _qid, ...rest } = item;
    sanitizedRequoteItems.push({
      ...rest,
      variantId: resolvedVariantId,
    });

    if (item.quantity > 0) {
      itemQuantitiesByProductId[item.productId] = item.quantity;
    }
    if (item.isManualPrice) {
      const stepPrices: Record<number, number> = {};
      item.stepTiersSnapshot.forEach((tier, idx) => {
        stepPrices[idx] = tier.unitPrice;
      });
      manualPricesByProductId[item.productId] = {
        exportPrice: item.unitPrice,
        stepPrices,
      };
    }
  }

  const isEditMode = mode === "edit" && !overrideDocumentType;
  const seed: RequoteSeed = {
    editQuotationId: isEditMode ? quote.id : null,
    sourceQuoteNumber: quote.quoteNumber,
    sourceDocumentDate: quote.documentDate || quote.createdAt,
    revisionOfId: isEditMode ? quote.revisionOfId : quote.id,
    revisionOfQuoteNumber: isEditMode
      ? quote.revisionOfQuoteNumber
      : quote.quoteNumber,
    documentType: overrideDocumentType || quote.documentType,
    companyId: quote.companyId,
    contactId: quote.contactId || null,
    opportunityId: quote.opportunityId,
    salesOwnerId: quote.salesOwnerId || quote.creatorId,
    customerSnapshot: quote.customerSnapshot,
    currency: quote.currency,
    exchangeRate: quote.exchangeRate || DEFAULT_USD_THB_RATE,
    incoterm: quote.incoterm || "FACTORY EX-WORK",
    shippedFrom: quote.shippedFrom || "Bangkok, Thailand",
    shippedTo: quote.shippedTo || quote.customerSnapshot.country || "",
    preparedBy: quote.preparedBy || quote.creatorName || "",
    countryOfOrigin: quote.countryOfOrigin || "Thailand",
    shippingMark: quote.shippingMark || "",
    paymentTerm: quote.paymentTerm || "100% Before Loading",
    note: quote.note || "",
    title: quote.title || "",
    discountType: quote.discountType,
    discountValue: quote.discountValue,
    discountLabel: quote.discountLabel || "",
    vatRate: quote.vatRate,
    bankAccount: quote.bankAccountSnapshot || DEFAULT_BANK_ACCOUNT,
    importantNotes: quote.importantNotes,
    layoutOptions: quote.layoutOptions,
    items: sanitizedRequoteItems,
    warnings,
    itemQuantitiesByProductId,
    manualPricesByProductId,
  };

  return {
    seed,
    selectedProducts,
    initialOverviews,
    missingProductCount,
  };
}
