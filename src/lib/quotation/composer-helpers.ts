import {
  FreeKeyCategory,
  QuotationCurrency,
  QuotationDocumentType,
  QuotationItemInput,
  normalizeFreeKeyCategory,
  sanitizeDocumentNumber,
} from "./quotation-dto";
import type { FormalDocumentRowView } from "@/components/quotation/QuotationFormalDocument";

export type ComposerRowPriceMode = "AUTO" | "EXPORT_STEP" | "COMPANY_PRICE" | "MANUAL";

export interface ComposerRowState {
  rowKey: string;
  itemType: "PRODUCT" | "FREE_KEY";
  freeKeyCategory: FreeKeyCategory;
  productId: string | null;
  selectedVariantId: string | null;
  customProductName: string | null;
  customThaiDescription: string | null;
  customHsCode: string | null;
  customCartonDim: string | null;
  cartons: number; // #CTN
  directUnits: number; // Units when cartons === 0
  manualNetWeightOverride: number | null;
  manualWeightOverride: number | null;
  manualCbmOverride: number | null;
  priceMode: ComposerRowPriceMode;
  manualUnitPrice: number | null; // In active currency
  freeKeyName: string;
  freeKeySubNote: string;
}

export function mapSeedItemsToComposerRows(
  items: QuotationItemInput[],
  makeRowKey: (prefix: string) => string
): ComposerRowState[] {
  return items.map((item, idx) => {
    if (item.itemType === "FREE_KEY" || !item.productId) {
      return {
        rowKey: makeRowKey(`fk_${idx}`),
        itemType: "FREE_KEY" as const,
        freeKeyCategory: normalizeFreeKeyCategory(item.freeKeyCategory),
        productId: null,
        selectedVariantId: null,
        customProductName: null,
        customThaiDescription: null,
        customHsCode: null,
        customCartonDim: null,
        cartons: item.quantity || 0,
        directUnits: item.quantity > 0 ? 0 : item.units || 1,
        manualNetWeightOverride: item.totalNetWeight ?? null,
        manualWeightOverride: item.totalWeight ?? null,
        manualCbmOverride: item.totalCBM ?? null,
        priceMode: "MANUAL" as const,
        manualUnitPrice: item.unitPrice,
        freeKeyName: item.productNameSnapshot || "",
        freeKeySubNote: item.thaiDescriptionSnapshot || "",
      };
    }
    return {
      rowKey: makeRowKey(`prod_${item.productId}_${idx}`),
      itemType: "PRODUCT" as const,
      freeKeyCategory: "CUSTOM" as const,
      productId: item.productId,
      selectedVariantId: item.variantId || null,
      customProductName: null,
      customThaiDescription: null,
      customHsCode: null,
      customCartonDim: null,
      cartons: item.quantity || 0,
      directUnits: item.quantity > 0 ? 0 : item.units || 0,
      manualNetWeightOverride: null,
      manualWeightOverride: null,
      manualCbmOverride: null,
      priceMode: item.isManualPrice ? ("MANUAL" as const) : ("AUTO" as const),
      manualUnitPrice: item.isManualPrice ? item.unitPrice : null,
      freeKeyName: "",
      freeKeySubNote: "",
    };
  });
}

export function downloadFormalQuotationCsv(params: {
  rows: FormalDocumentRowView[];
  currency: QuotationCurrency;
  documentNumber: string;
  documentType: QuotationDocumentType;
  companyName: string;
}): void {
  const { rows, currency, documentNumber, documentType, companyName } = params;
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
    `Unit Price (${currency})`,
    `Total (${currency})`,
  ];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csvRows = [headers.map(esc).join(",")];
  rows.forEach((r, idx) => {
    csvRows.push(
      [
        documentNumber,
        documentType,
        companyName,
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
        .map(esc)
        .join(",")
    );
  });
  const blob = new Blob(["\uFEFF" + csvRows.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.setAttribute(
    "download",
    `${sanitizeDocumentNumber(documentNumber || "SB_QUOTATION")}.csv`
  );
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
