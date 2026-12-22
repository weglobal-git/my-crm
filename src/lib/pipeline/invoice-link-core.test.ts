import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { QuoteStatus } from "@prisma/client";
import type { QuotationListItemDTO } from "@/lib/quotation/quotation-dto";
import {
  computeInvoiceValueSync,
  filterAccountInvoices,
  findMatchingAccountInvoice,
  formatCompactInvoiceAmount,
  partitionInvoiceCandidates,
} from "./invoice-link-core";

function makeDoc(overrides: Partial<QuotationListItemDTO>): QuotationListItemDTO {
  return {
    id: overrides.id ?? "doc-1",
    quoteNumber: overrides.quoteNumber ?? "INV122026-010",
    documentType: overrides.documentType ?? "INVOICE",
    documentDate: overrides.documentDate ?? "2026-12-22T00:00:00.000Z",
    title: overrides.title ?? null,
    status: overrides.status ?? QuoteStatus.DRAFT,
    currency: overrides.currency ?? "THB",
    incoterm: null,
    includeOrderQty: true,
    totalCartons: 43,
    totalPieces: 516,
    subtotalAmount: overrides.totalAmount ?? 19800,
    discountAmount: 0,
    vatAmount: 0,
    totalAmount: overrides.totalAmount ?? 19800,
    totalNetWeight: 232,
    totalWeight: 258,
    totalCBM: 0.577,
    companyId: overrides.companyId ?? "comp-bopha",
    companyName: "Bopha Un",
    contactId: null,
    contactName: "Mr. Bopha",
    country: "Cambodia",
    opportunityId: overrides.opportunityId ?? null,
    opportunityTopic: overrides.opportunityTopic ?? null,
    creatorId: "user-1",
    creatorName: "Jane",
    creatorImage: null,
    salesOwnerId: "user-1",
    salesOwnerName: "Jane",
    revisionOfId: null,
    revisionOfQuoteNumber: null,
    linkedChildren: [],
    validUntil: null,
    sentAt: null,
    createdAt: overrides.createdAt ?? "2026-12-22T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-22T00:00:00.000Z",
    itemCount: 5,
    previewProductNames: [],
  };
}

describe("invoice-link-core", () => {
  it("filterAccountInvoices strictly keeps INVOICE records matching the deal companyId", () => {
    const docs = [
      makeDoc({ id: "inv-ok", documentType: "INVOICE", companyId: "comp-bopha" }),
      makeDoc({ id: "pi-skip", documentType: "PROFORMA_INVOICE", companyId: "comp-bopha" }),
      makeDoc({ id: "qt-skip", documentType: "QUOTATION", companyId: "comp-bopha" }),
      makeDoc({ id: "pl-skip", documentType: "PACKING_LIST", companyId: "comp-bopha" }),
      makeDoc({ id: "other-co", documentType: "INVOICE", companyId: "comp-other" }),
    ];

    const result = filterAccountInvoices(docs, "comp-bopha");
    assert.deepEqual(
      result.map((d) => d.id),
      ["inv-ok"]
    );
    assert.deepEqual(filterAccountInvoices(docs, null), []);
  });

  it("partitionInvoiceCandidates places current deal invoice first, unlinked next, and hides other deals by default", () => {
    const invoices = [
      makeDoc({
        id: "inv-other",
        quoteNumber: "INV122026-007",
        opportunityId: "deal-other",
        opportunityTopic: "Order 11/2026",
        documentDate: "2026-12-22T09:00:00.000Z",
      }),
      makeDoc({
        id: "inv-unlinked-new",
        quoteNumber: "INV122026-011",
        opportunityId: null,
        documentDate: "2026-12-22T12:00:00.000Z",
      }),
      makeDoc({
        id: "inv-current",
        quoteNumber: "INV122026-010",
        opportunityId: "deal-1",
        opportunityTopic: "Order 12/2026",
        documentDate: "2026-12-21T10:00:00.000Z",
      }),
      makeDoc({
        id: "inv-unlinked-old",
        quoteNumber: "INV122026-009",
        opportunityId: null,
        documentDate: "2026-12-20T10:00:00.000Z",
      }),
    ];

    const hidden = partitionInvoiceCandidates(invoices, {
      dealId: "deal-1",
      showLinkedToOtherDeals: false,
    });
    assert.deepEqual(
      hidden.available.map((d) => d.id),
      ["inv-current", "inv-unlinked-new", "inv-unlinked-old"]
    );
    assert.equal(hidden.linkedOtherTotal, 1);
    assert.deepEqual(hidden.linkedOther, []);

    const revealed = partitionInvoiceCandidates(invoices, {
      dealId: "deal-1",
      showLinkedToOtherDeals: true,
    });
    assert.deepEqual(
      revealed.linkedOther.map((d) => d.id),
      ["inv-other"]
    );

    const searched = partitionInvoiceCandidates(invoices, {
      dealId: "deal-1",
      query: "011",
      showLinkedToOtherDeals: true,
    });
    assert.deepEqual(
      searched.available.map((d) => d.id),
      ["inv-unlinked-new"]
    );
    assert.deepEqual(searched.linkedOther, []);
    assert.equal(searched.linkedOtherTotal, 1);
  });

  it("findMatchingAccountInvoice matches trimmed case-insensitively and ignores free-key external numbers", () => {
    const invoices = [
      makeDoc({ id: "inv-10", quoteNumber: "INV122026-010", opportunityId: "deal-1" }),
      makeDoc({ id: "inv-11", quoteNumber: "INV122026-011", opportunityId: null }),
    ];

    assert.equal(
      findMatchingAccountInvoice(invoices, "  inv122026-010 ", "deal-1")?.id,
      "inv-10"
    );
    assert.equal(
      findMatchingAccountInvoice(invoices, "INV-LEGACY-2025", "deal-1"),
      null
    );
  });

  it("computeInvoiceValueSync auto-fills empty/zero deals and flags mismatch for populated deals", () => {
    const thbInv = makeDoc({ totalAmount: 19800, currency: "THB" });
    const usdInv = makeDoc({ totalAmount: 1250.5, currency: "USD" });

    assert.equal(formatCompactInvoiceAmount(19800, "THB"), "฿19,800");
    assert.equal(formatCompactInvoiceAmount(1250.5, "USD"), "$1,250.50");

    assert.deepEqual(
      computeInvoiceValueSync({
        matchedInvoice: thbInv,
        currentValue: "",
        currentCurrency: "THB",
      }),
      { shouldAutoFill: true, hasMismatch: false, formattedAmount: "฿19,800" }
    );

    assert.deepEqual(
      computeInvoiceValueSync({
        matchedInvoice: thbInv,
        currentValue: 19800,
        currentCurrency: "THB",
      }),
      { shouldAutoFill: false, hasMismatch: false, formattedAmount: "฿19,800" }
    );

    assert.deepEqual(
      computeInvoiceValueSync({
        matchedInvoice: thbInv,
        currentValue: 15000,
        currentCurrency: "THB",
      }),
      { shouldAutoFill: false, hasMismatch: true, formattedAmount: "฿19,800" }
    );

    assert.deepEqual(
      computeInvoiceValueSync({
        matchedInvoice: usdInv,
        currentValue: 1250.5,
        currentCurrency: "THB",
      }),
      { shouldAutoFill: false, hasMismatch: true, formattedAmount: "$1,250.50" }
    );
  });
});
