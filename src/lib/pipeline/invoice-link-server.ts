import "server-only";

import type { Prisma } from "@prisma/client";

/**
 * Atomically synchronizes the CRM INVOICE document link (`Quotation.opportunityId`)
 * whenever Sale Deal's `Invoice Number` is saved or changed.
 *
 * Guarantees:
 * - Strictly scoped to `documentType: "INVOICE"` and the deal's `companyId`
 * - Never alters QUOTATION / PROFORMA_INVOICE / PACKING_LIST documents attached to the deal
 * - Preserves free-key external invoice numbers cleanly (unlinks stale CRM invoice if replaced)
 */
export async function syncDealLinkedInvoiceDocument(
  tx: Prisma.TransactionClient,
  params: {
    opportunityId: string;
    companyId: string | null;
    normalizedInvoiceId: string | null | undefined;
    linkedInvoiceQuotationId: string | null | undefined;
  }
): Promise<void> {
  const { opportunityId, companyId, normalizedInvoiceId, linkedInvoiceQuotationId } = params;
  if (normalizedInvoiceId === undefined && linkedInvoiceQuotationId === undefined) {
    return;
  }

  let resolvedInvoiceDocId: string | null = null;

  if (linkedInvoiceQuotationId) {
    if (!companyId) {
      throw new Error("Link a customer account to this deal before linking a CRM invoice.");
    }
    const matchedDoc = await tx.quotation.findFirst({
      where: {
        id: linkedInvoiceQuotationId,
        companyId,
        documentType: "INVOICE",
      },
      select: { id: true },
    });
    if (!matchedDoc) {
      throw new Error("Selected invoice does not belong to this customer account.");
    }
    resolvedInvoiceDocId = matchedDoc.id;
  } else if (normalizedInvoiceId && companyId) {
    const exactDoc = await tx.quotation.findFirst({
      where: {
        companyId,
        documentType: "INVOICE",
        quoteNumber: { equals: normalizedInvoiceId, mode: "insensitive" },
        OR: [{ opportunityId }, { opportunityId: null }],
      },
      select: { id: true },
    });
    resolvedInvoiceDocId = exactDoc?.id ?? null;
  }

  if (resolvedInvoiceDocId) {
    await tx.quotation.updateMany({
      where: {
        opportunityId,
        documentType: "INVOICE",
        id: { not: resolvedInvoiceDocId },
      },
      data: { opportunityId: null },
    });
    await tx.quotation.update({
      where: { id: resolvedInvoiceDocId },
      data: { opportunityId },
    });
    return;
  }

  await tx.quotation.updateMany({
    where: {
      opportunityId,
      documentType: "INVOICE",
    },
    data: { opportunityId: null },
  });
}

/**
 * Mirrors Sale Deal edits (Reserve ID, Invoice Number, Goods Loading Date) onto
 * an active Production Flow Stage 1 (RESERVE_BOOKING) step atomically inside a tx.
 */
export async function syncDealProgressBookingInTx(
  tx: Prisma.TransactionClient,
  params: {
    opportunityId: string;
    actorId: string;
    actorRole: string;
    normalizedReserveId: string | null | undefined;
    normalizedInvoiceId: string | null | undefined;
    goodsLoadingDate: Date | null | undefined;
  }
): Promise<void> {
  const {
    opportunityId,
    actorId,
    actorRole,
    normalizedReserveId,
    normalizedInvoiceId,
    goodsLoadingDate,
  } = params;
  if (
    normalizedReserveId === undefined &&
    normalizedInvoiceId === undefined &&
    goodsLoadingDate === undefined
  ) {
    return;
  }

  const activeFlow = await tx.dealProgressFlow.findUnique({
    where: { opportunityId },
    select: {
      id: true,
      status: true,
      steps: {
        select: {
          id: true,
          code: true,
          status: true,
          configSnapshotJson: true,
          dataJson: true,
        },
      },
    },
  });
  if (!activeFlow || activeFlow.status !== "ACTIVE") return;

  const bookingStep = activeFlow.steps.find((s) => {
    if (s.code === "RESERVE_BOOKING") return true;
    const cfg = s.configSnapshotJson as { kind?: string } | null;
    return cfg?.kind === "RESERVE_BOOKING";
  });
  if (!bookingStep) return;

  const prevData =
    bookingStep.dataJson &&
    typeof bookingStep.dataJson === "object" &&
    !Array.isArray(bookingStep.dataJson)
      ? ({ ...(bookingStep.dataJson as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  const nextData: Record<string, unknown> = { ...prevData };
  const syncNotes: string[] = [];

  if (normalizedReserveId !== undefined && (prevData.reserveId ?? null) !== normalizedReserveId) {
    nextData.reserveId = normalizedReserveId;
    syncNotes.push(`Reserve ID: ${normalizedReserveId || "Cleared"}`);
  }
  if (normalizedInvoiceId !== undefined && (prevData.invoiceId ?? null) !== normalizedInvoiceId) {
    nextData.invoiceId = normalizedInvoiceId;
    syncNotes.push(`Invoice No: ${normalizedInvoiceId || "Cleared"}`);
  }
  if (goodsLoadingDate !== undefined) {
    const nextLoadDateStr = goodsLoadingDate
      ? new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Bangkok",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(goodsLoadingDate))
      : null;
    const prevDesired =
      typeof prevData.desiredLoadingMonth === "string"
        ? prevData.desiredLoadingMonth
        : null;
    if (
      bookingStep.status !== "COMPLETED" ||
      !prevDesired ||
      /^\d{4}-\d{2}-\d{2}$/.test(prevDesired)
    ) {
      nextData.desiredLoadingMonth = nextLoadDateStr;
    }
  }

  await tx.dealProgressStep.update({
    where: { id: bookingStep.id },
    data: {
      dataJson: nextData as Prisma.InputJsonValue,
      updatedById: actorId,
    },
  });

  if (syncNotes.length > 0) {
    await tx.dealProgressLog.create({
      data: {
        flowId: activeFlow.id,
        userId: actorId,
        actorDeptGroup: actorRole === "ADMIN" ? "ADMIN" : "SALE",
        actionType: "SALE_DEAL_SYNC",
        content: `Updated from Sale Deal: ${syncNotes.join(" · ")}.`,
      },
    });
  }
}
