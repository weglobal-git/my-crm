import {
  formatQuotationMoney,
  type QuotationListItemDTO,
} from "@/lib/quotation/quotation-dto";
import { parseMoneyInput } from "@/lib/format-currency-input";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

export interface InvoiceCandidatePartitions {
  /** Invoices already linked to THIS deal (first) + unlinked INVOICE documents for this account. */
  available: QuotationListItemDTO[];
  /** Invoices for this account linked to OTHER deals (populated only when showLinkedToOtherDeals is true). */
  linkedOther: QuotationListItemDTO[];
  /** Total count of INVOICE documents for this account linked to other deals (ignoring search query). */
  linkedOtherTotal: number;
}

export interface InvoiceValueSyncState {
  /** True when Sale Deal value is empty/0 and the linked invoice has a positive totalAmount. */
  shouldAutoFill: boolean;
  /** True when Sale Deal already has a non-zero value/currency that differs from the matched invoice. */
  hasMismatch: boolean;
  /** Compact formatted amount for inline Sync pill (e.g. "฿19,800" or "$1,250.50"). */
  formattedAmount: string;
}

export function formatCompactInvoiceAmount(
  amount: number,
  currency: "THB" | "USD" | string
): string {
  const safeCurrency = currency === "USD" ? "USD" : "THB";
  const formatted = formatQuotationMoney(amount, safeCurrency);
  return formatted.endsWith(".00") ? formatted.slice(0, -3) : formatted;
}

/**
 * Strictly filters a company's documents down to INVOICE records belonging to the exact customer account.
 * Excludes QUOTATION, PROFORMA_INVOICE, PACKING_LIST, and any mismatched companyId.
 */
export function filterAccountInvoices(
  documents: readonly QuotationListItemDTO[],
  companyId: string | null | undefined
): QuotationListItemDTO[] {
  if (!companyId) return [];
  return documents.filter(
    (doc) => doc.documentType === "INVOICE" && doc.companyId === companyId
  );
}

/**
 * Finds the exact CRM Invoice matching a typed or selected Invoice Number (case-insensitive, trimmed).
 * Allows instant slide-out A4 preview even for previously free-keyed invoice numbers that match a CRM invoice.
 */
export function findMatchingAccountInvoice(
  accountInvoices: readonly QuotationListItemDTO[],
  rawInvoiceNumber: string | null | undefined,
  dealId: string
): QuotationListItemDTO | null {
  const normalized = (rawInvoiceNumber ?? "").trim().toLowerCase();
  if (!normalized) return null;

  const exactMatches = accountInvoices.filter(
    (doc) => doc.quoteNumber.trim().toLowerCase() === normalized
  );
  if (exactMatches.length === 0) return null;

  return (
    exactMatches.find((doc) => doc.opportunityId === dealId) ??
    exactMatches.find((doc) => !doc.opportunityId) ??
    exactMatches[0] ??
    null
  );
}

function matchesInvoiceSearch(
  doc: QuotationListItemDTO,
  prepared: ReturnType<typeof prepareSmartSearchQuery>
): boolean {
  if (prepared.tokens.length === 0) return true;
  return matchesSmartSearch(
    [
      doc.quoteNumber,
      doc.title,
      doc.opportunityTopic,
      doc.currency,
      String(doc.totalAmount),
    ],
    prepared
  );
}

function compareByRecentDate(a: QuotationListItemDTO, b: QuotationListItemDTO): number {
  const aTime = new Date(a.documentDate || a.createdAt).getTime();
  const bTime = new Date(b.documentDate || b.createdAt).getTime();
  return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
}

/**
 * Partitions account INVOICE documents into:
 * - `available`: invoices already linked to this deal (sorted first) + unlinked invoices (`opportunityId == null`)
 * - `linkedOther`: invoices linked to other deals (hidden unless explicitly toggled)
 */
export function partitionInvoiceCandidates(
  accountInvoices: readonly QuotationListItemDTO[],
  options: {
    dealId: string;
    query?: string;
    showLinkedToOtherDeals?: boolean;
  }
): InvoiceCandidatePartitions {
  const { dealId, query = "", showLinkedToOtherDeals = false } = options;
  const prepared = prepareSmartSearchQuery(query);

  const currentDealDocs: QuotationListItemDTO[] = [];
  const unlinkedDocs: QuotationListItemDTO[] = [];
  const otherDealDocs: QuotationListItemDTO[] = [];

  for (const doc of accountInvoices) {
    if (doc.opportunityId === dealId) {
      currentDealDocs.push(doc);
    } else if (!doc.opportunityId) {
      unlinkedDocs.push(doc);
    } else {
      otherDealDocs.push(doc);
    }
  }

  currentDealDocs.sort(compareByRecentDate);
  unlinkedDocs.sort(compareByRecentDate);
  otherDealDocs.sort(compareByRecentDate);

  const available = [...currentDealDocs, ...unlinkedDocs].filter((doc) =>
    matchesInvoiceSearch(doc, prepared)
  );
  const linkedOther = showLinkedToOtherDeals
    ? otherDealDocs.filter((doc) => matchesInvoiceSearch(doc, prepared))
    : [];

  return {
    available,
    linkedOther,
    linkedOtherTotal: otherDealDocs.length,
  };
}

/**
 * Computes whether linking a CRM Invoice should auto-fill an empty Sale Deal total/currency,
 * or surface a 1-click "Sync ฿19,800" pill when the deal already holds a different value/currency.
 */
export function computeInvoiceValueSync(params: {
  matchedInvoice: QuotationListItemDTO | null;
  currentValue: string | number | null | undefined;
  currentCurrency: string | null | undefined;
}): InvoiceValueSyncState {
  const { matchedInvoice, currentValue, currentCurrency } = params;
  if (!matchedInvoice || !(matchedInvoice.totalAmount > 0)) {
    return { shouldAutoFill: false, hasMismatch: false, formattedAmount: "" };
  }

  const formattedAmount = formatCompactInvoiceAmount(
    matchedInvoice.totalAmount,
    matchedInvoice.currency
  );
  const parsedCurrent = parseMoneyInput(currentValue);

  if (parsedCurrent === null || parsedCurrent === 0) {
    return { shouldAutoFill: true, hasMismatch: false, formattedAmount };
  }

  const amountDiffers = Math.abs(parsedCurrent - matchedInvoice.totalAmount) > 0.005;
  const currencyDiffers =
    (currentCurrency || "").trim().toUpperCase() !== matchedInvoice.currency;

  return {
    shouldAutoFill: false,
    hasMismatch: amountDiffers || currencyDiffers,
    formattedAmount,
  };
}
