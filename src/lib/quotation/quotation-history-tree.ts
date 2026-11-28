import {
  DEFAULT_BANK_ACCOUNT,
  DEFAULT_IMPORTANT_NOTES,
  QuotationDetailDTO,
  QuotationListItemDTO,
  calculateFormalDocumentFinancials,
  sanitizeDocumentNumber,
} from "./quotation-dto";
import type {
  FormalDocumentData,
  FormalDocumentRowView,
} from "@/components/quotation/QuotationFormalDocument";

export interface QuotationAccountFolder {
  companyId: string;
  companyName: string;
  country: string | null;
  latestTimestamp: number;
  documents: QuotationListItemDTO[];
}

function getDocumentTimestamp(doc: Pick<QuotationListItemDTO, "documentDate" | "createdAt">): number {
  const raw = doc.documentDate || doc.createdAt;
  const parsed = raw ? Date.parse(raw) : NaN;
  if (!Number.isNaN(parsed)) return parsed;
  const fallback = doc.createdAt ? Date.parse(doc.createdAt) : NaN;
  return Number.isNaN(fallback) ? 0 : fallback;
}

export function formatHistoryShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/**
 * Groups quotation history records into Account (Company) folders for the
 * minimal hierarchy explorer. Folders are sorted by most recent activity;
 * documents inside each folder are sorted newest-first.
 */
export function groupQuotationsByAccount(
  quotations: QuotationListItemDTO[],
  searchQuery: string = ""
): QuotationAccountFolder[] {
  const q = searchQuery.trim().toLowerCase();
  const folderMap = new Map<string, QuotationAccountFolder>();

  for (const item of quotations) {
    if (q) {
      const matchesAccount = item.companyName.toLowerCase().includes(q);
      const matchesDocNo = item.quoteNumber.toLowerCase().includes(q);
      const matchesContact = (item.contactName || "").toLowerCase().includes(q);
      const matchesCreator =
        item.creatorName.toLowerCase().includes(q) ||
        (item.salesOwnerName || "").toLowerCase().includes(q);
      const matchesProduct = item.previewProductNames.some((p) =>
        p.toLowerCase().includes(q)
      );
      const matchesDate = formatHistoryShortDate(item.documentDate || item.createdAt)
        .toLowerCase()
        .includes(q);

      if (
        !matchesAccount &&
        !matchesDocNo &&
        !matchesContact &&
        !matchesCreator &&
        !matchesProduct &&
        !matchesDate
      ) {
        continue;
      }
    }

    const companyKey = item.companyId || `name:${item.companyName.trim().toLowerCase()}`;
    const ts = getDocumentTimestamp(item);
    const existing = folderMap.get(companyKey);
    if (existing) {
      existing.documents.push(item);
      if (ts > existing.latestTimestamp) {
        existing.latestTimestamp = ts;
      }
      if (!existing.country && item.country) {
        existing.country = item.country;
      }
    } else {
      folderMap.set(companyKey, {
        companyId: item.companyId || companyKey,
        companyName: item.companyName || "Unnamed Account",
        country: item.country || null,
        latestTimestamp: ts,
        documents: [item],
      });
    }
  }

  const folders = Array.from(folderMap.values());
  for (const folder of folders) {
    folder.documents.sort((a, b) => {
      const diff = getDocumentTimestamp(b) - getDocumentTimestamp(a);
      if (diff !== 0) return diff;
      const createdDiff = Date.parse(b.createdAt || "") - Date.parse(a.createdAt || "");
      if (!Number.isNaN(createdDiff) && createdDiff !== 0) return createdDiff;
      return b.quoteNumber.localeCompare(a.quoteNumber);
    });
  }

  folders.sort((a, b) => {
    const diff = b.latestTimestamp - a.latestTimestamp;
    if (diff !== 0) return diff;
    return a.companyName.localeCompare(b.companyName);
  });

  return folders;
}

/**
 * Maps a persisted QuotationDetailDTO into the read-only FormalDocumentData
 * consumed by QuotationFormalDocument for exact A4 preview & PDF printing.
 */
export function buildFormalDocumentDataFromDetail(
  quotation: QuotationDetailDTO
): FormalDocumentData {
  const rows: FormalDocumentRowView[] = quotation.items.map((item) => {
    const units =
      item.units > 0
        ? item.units
        : item.quantity > 0
        ? item.quantity *
          (item.cartonQtySnapshot && item.cartonQtySnapshot > 0
            ? item.cartonQtySnapshot
            : 1)
        : 0;

    const ctnNwTotal =
      typeof item.totalNetWeight === "number" && item.totalNetWeight > 0
        ? item.totalNetWeight
        : units > 0 && item.netWeightSnapshot && item.netWeightSnapshot > 0
        ? Math.round(units * item.netWeightSnapshot * 1000) / 1000
        : 0;

    return {
      rowKey: item.id,
      itemType: item.itemType,
      freeKeyCategory: item.freeKeyCategory ?? null,
      productId: item.productId,
      variantId: item.variantId,
      selectedFormulaName: item.formulaNameSnapshot,
      productName: item.productNameSnapshot,
      thaiDescription: item.thaiDescriptionSnapshot || "",
      brand: item.brandSnapshot,
      category: item.categorySnapshot,
      imageUrl: item.imageUrlSnapshot,
      websiteUrl: item.websiteUrlSnapshot,
      formulas: item.formulasSnapshot,
      hsCode: item.hsCodeSnapshot || "",
      cartonQty: item.cartonQtySnapshot,
      netWeight: item.netWeightSnapshot,
      cartonGw: item.cartonGwSnapshot,
      cartonDim: item.cartonDimSnapshot || "",
      cbm: item.cbmSnapshot,
      cartons: item.quantity,
      units,
      ctnNwTotal,
      ctnGwTotal: item.totalWeight || 0,
      cbmTotal: item.totalCBM || 0,
      unitPrice: item.unitPrice,
      lineTotal: item.totalPrice,
      isManualPrice: item.isManualPrice,
    };
  });

  const totalNetWeight =
    quotation.totalNetWeight > 0
      ? quotation.totalNetWeight
      : Math.round(rows.reduce((sum, r) => sum + r.ctnNwTotal, 0) * 1000) / 1000;

  const linesSum =
    Math.round(rows.reduce((sum, r) => sum + r.lineTotal, 0) * 100) / 100;
  const financials = calculateFormalDocumentFinancials({
    linesSum,
    discountType: quotation.discountType,
    discountValue: quotation.discountValue,
    vatRate: quotation.vatRate,
  });

  return {
    documentType: quotation.documentType,
    documentNumber: quotation.quoteNumber,
    documentDate: quotation.documentDate || quotation.createdAt,
    termOfDelivery: quotation.incoterm || "FACTORY EX-WORK",
    shippedFrom: quotation.shippedFrom || "Bangkok, Thailand",
    shippedTo: quotation.shippedTo || quotation.customerSnapshot.country || "",
    preparedBy: quotation.preparedBy || quotation.creatorName,
    customer: quotation.customerSnapshot,
    currency: quotation.currency,
    countryOfOrigin: quotation.countryOfOrigin || "Thailand",
    shippingMark: quotation.shippingMark || "",
    paymentTerm: quotation.paymentTerm || "",
    bankAccount: quotation.bankAccountSnapshot || DEFAULT_BANK_ACCOUNT,
    remarks: quotation.note || "",
    discountType: quotation.discountType,
    discountValue: quotation.discountValue,
    discountLabel: quotation.discountLabel || "",
    discountAmount: quotation.discountAmount || financials.discountAmount,
    vatRate: quotation.vatRate,
    vatAmount: quotation.vatAmount || financials.vatAmount,
    linesSum: financials.linesSum,
    subtotalAfterDiscount:
      quotation.subtotalAmount || financials.subtotalAfterDiscount,
    grandTotal: quotation.totalAmount || financials.grandTotal,
    totalCartons: quotation.totalCartons,
    totalNetWeight,
    totalWeight: quotation.totalWeight,
    totalCBM: quotation.totalCBM,
    totalUnits: quotation.totalPieces,
    importantNotes:
      quotation.importantNotes && quotation.importantNotes.length > 0
        ? quotation.importantNotes
        : [...DEFAULT_IMPORTANT_NOTES],
    layoutOptions: quotation.layoutOptions,
    rows,
  };
}

export function exportHistoryQuotationCsv(
  quotation: QuotationDetailDTO,
  formalData: FormalDocumentData
): void {
  const headers = [
    "Document No",
    "Document Type",
    "Customer",
    "No.",
    "Product Descriptions",
    "Thai-Description",
    "HS.Code",
    "#CTN",
    "CTN-NW (KG)",
    "CTN-GW (KG)",
    "CBM",
    "Units",
    `Unit Price (${quotation.currency})`,
    `Total (${quotation.currency})`,
  ];
  const escapeCsv = (val: unknown) =>
    `"${String(val ?? "").replace(/"/g, '""')}"`;
  const csvRows = [headers.map(escapeCsv).join(",")];
  formalData.rows.forEach((r, idx) => {
    csvRows.push(
      [
        quotation.quoteNumber,
        quotation.documentType,
        quotation.customerSnapshot.companyName,
        idx + 1,
        r.productName,
        r.thaiDescription,
        r.hsCode,
        r.cartons || "",
        r.ctnNwTotal || "",
        r.ctnGwTotal || "",
        r.cbmTotal || "",
        r.units || "",
        r.unitPrice.toFixed(2),
        r.lineTotal.toFixed(2),
      ]
        .map(escapeCsv)
        .join(",")
    );
  });

  const blob = new Blob(["\ufeff" + csvRows.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${sanitizeDocumentNumber(quotation.quoteNumber) || "Quotation"}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
