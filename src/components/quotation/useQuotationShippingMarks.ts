"use client";

import { useCallback } from "react";
import {
  deleteCompanyShippingMarkSafe,
  getCompanyShippingMarks,
  saveCompanyShippingMarkSafe,
  setDefaultCompanyShippingMarkSafe,
} from "@/lib/actions/shipping-mark";
import {
  QuotationCustomerOptionDTO,
  QuotationShippingMarkOptionDTO,
} from "@/lib/quotation/quotation-dto";

interface UseQuotationShippingMarksParams {
  selectedCustomerId: string | null;
  setCustomers: React.Dispatch<React.SetStateAction<QuotationCustomerOptionDTO[]>>;
  setShippingMark: React.Dispatch<React.SetStateAction<string>>;
  markDirty: () => void;
}

function sortShippingMarks(
  list: QuotationShippingMarkOptionDTO[]
): QuotationShippingMarkOptionDTO[] {
  return [...list].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      b.lastUsedAt.localeCompare(a.lastUsedAt)
  );
}

export function useQuotationShippingMarks({
  selectedCustomerId,
  setCustomers,
  setShippingMark,
  markDirty,
}: UseQuotationShippingMarksParams) {
  const handleSaveShippingMark = useCallback(
    async (rawMark: string) => {
      const trimmed = rawMark.trim();
      if (!selectedCustomerId || !trimmed) return;
      const res = await saveCompanyShippingMarkSafe(selectedCustomerId, trimmed);
      if (!res.ok) return;
      const saved: QuotationShippingMarkOptionDTO = {
        id: res.data.id,
        mark: res.data.mark,
        isDefault: res.data.isDefault,
        usageCount: res.data.usageCount,
        lastUsedAt: res.data.lastUsedAt,
      };
      setCustomers((prev) =>
        prev.map((c) => {
          if (c.id !== selectedCustomerId) return c;
          const next = sortShippingMarks([
            saved,
            ...c.shippingMarks
              .filter((m) => m.id !== saved.id)
              .map((m) => (saved.isDefault ? { ...m, isDefault: false } : m)),
          ]);
          return { ...c, shippingMarks: next };
        })
      );
      setShippingMark(saved.mark);
      markDirty();
    },
    [selectedCustomerId, setCustomers, setShippingMark, markDirty]
  );

  const handleSetDefaultShippingMark = useCallback(
    async (markId: string) => {
      if (!selectedCustomerId || !markId) return;
      let snapshot: QuotationShippingMarkOptionDTO[] | null = null;
      setCustomers((prev) =>
        prev.map((c) => {
          if (c.id !== selectedCustomerId) return c;
          snapshot = c.shippingMarks;
          const next = sortShippingMarks(
            c.shippingMarks.map((m) => ({ ...m, isDefault: m.id === markId }))
          );
          return { ...c, shippingMarks: next };
        })
      );
      const res = await setDefaultCompanyShippingMarkSafe(
        selectedCustomerId,
        markId
      );
      if (!res.ok && snapshot) {
        const revert = snapshot;
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === selectedCustomerId ? { ...c, shippingMarks: revert } : c
          )
        );
      }
    },
    [selectedCustomerId, setCustomers]
  );

  const handleDeleteShippingMark = useCallback(
    async (markId: string) => {
      if (!selectedCustomerId || !markId) return;
      let snapshot: QuotationShippingMarkOptionDTO[] | null = null;
      setCustomers((prev) =>
        prev.map((c) => {
          if (c.id !== selectedCustomerId) return c;
          snapshot = c.shippingMarks;
          return {
            ...c,
            shippingMarks: c.shippingMarks.filter((m) => m.id !== markId),
          };
        })
      );
      const res = await deleteCompanyShippingMarkSafe(markId);
      if (!res.ok && snapshot) {
        const revert = snapshot;
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === selectedCustomerId ? { ...c, shippingMarks: revert } : c
          )
        );
      }
    },
    [selectedCustomerId, setCustomers]
  );

  const refreshAccountShippingMarks = useCallback(
    async (companyId: string) => {
      if (!companyId) return;
      try {
        const fresh = await getCompanyShippingMarks(companyId);
        const mapped: QuotationShippingMarkOptionDTO[] = fresh.map((sm) => ({
          id: sm.id,
          mark: sm.mark,
          isDefault: sm.isDefault,
          usageCount: sm.usageCount,
          lastUsedAt: sm.lastUsedAt,
        }));
        setCustomers((prev) =>
          prev.map((c) =>
            c.id === companyId ? { ...c, shippingMarks: mapped } : c
          )
        );
      } catch {
        // Non-critical refresh
      }
    },
    [setCustomers]
  );

  return {
    handleSaveShippingMark,
    handleSetDefaultShippingMark,
    handleDeleteShippingMark,
    refreshAccountShippingMarks,
  };
}
