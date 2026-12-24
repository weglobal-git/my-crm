"use client";

import { useMemo, useState } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import { Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  deleteCompanySaleTargetSafe,
  upsertCompanySaleTargetSafe,
  type CompanySaleTargetDTO,
} from "@/lib/actions/sales-target";
import { fetchCompanySaleTargetsGet } from "@/lib/pipeline-drawer-fetchers";
import { getCompanySystemLogsKey } from "@/lib/contact/account-cache-keys";
import { getReadableActionError, unwrapActionResult } from "@/lib/contact/action-result";
import {
  getBangkokYear,
  SUPPORTED_SALES_CURRENCIES,
} from "@/lib/dashboard/sales-overview";
import { useDialog } from "@/providers/DialogProvider";
import { FlatSelect } from "@/components/ui/FormControls";
import { CurrencyNumberInput } from "@/components/ui/CurrencyNumberInput";
import { TargetPaceBar } from "@/components/ui/TargetPaceBar";

const TONAL_INPUT_CLASS =
  "w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors tabular-nums";

export interface SaleTargetTabProps {
  companyId: string;
  isAddingExternal?: boolean;
  onRequestStartAdd?: () => void;
  onCloseAddExternal?: () => void;
}

function formatAmount(value: string | number, currency = "THB") {
  const num = typeof value === "string" ? parseFloat(value) : value;
  if (Number.isNaN(num)) return "0.00";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(num);
}

export function SaleTargetTab({
  companyId,
  isAddingExternal,
  onRequestStartAdd,
  onCloseAddExternal,
}: SaleTargetTabProps) {
  const { toast, confirm } = useDialog();

  const {
    data: targets = [],
    isLoading,
    error,
    mutate: mutateTargets,
  } = useSWR<CompanySaleTargetDTO[]>(
    companyId ? ["company-sale-targets", companyId] : null,
    () => fetchCompanySaleTargetsGet(companyId),
    {
      revalidateOnFocus: false,
      dedupingInterval: 30_000,
    }
  );

  const [internalAdding, setInternalAdding] = useState(false);
  const isAdding = isAddingExternal ?? internalAdding;

  const currentYear = getBangkokYear();
  const [newYear, setNewYear] = useState<string>(String(currentYear));
  const [newAmount, setNewAmount] = useState("");
  const [newCurrency, setNewCurrency] = useState("THB");
  const [isSubmittingNew, setIsSubmittingNew] = useState(false);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [pendingKeys, setPendingKeys] = useState<Set<string>>(new Set());

  const yearOptions = useMemo(
    () =>
      Array.from({ length: 11 }, (_, i) => {
        const y = String(currentYear - i);
        return { value: y, label: y };
      }),
    [currentYear]
  );

  const currencyOptions = useMemo(
    () =>
      SUPPORTED_SALES_CURRENCIES.map((c) => ({
        value: c,
        label: c,
      })),
    []
  );

  const openAddForm = () => {
    setNewYear(String(currentYear));
    setNewAmount("");
    setNewCurrency("THB");
    if (onRequestStartAdd) onRequestStartAdd();
    else setInternalAdding(true);
  };

  const closeAddForm = () => {
    setNewAmount("");
    if (onCloseAddExternal) onCloseAddExternal();
    else setInternalAdding(false);
  };

  const handleSaveNew = async () => {
    const cleanAmount = newAmount.replace(/,/g, "").trim();
    if (!cleanAmount || Number.isNaN(Number(cleanAmount)) || Number(cleanAmount) < 0) {
      toast({
        title: "Invalid amount",
        description: "Please enter a valid positive number",
        type: "error",
      });
      return;
    }

    setIsSubmittingNew(true);
    try {
      const saved = unwrapActionResult(
        await upsertCompanySaleTargetSafe({
          companyId,
          year: Number(newYear),
          amount: cleanAmount,
          currency: newCurrency,
        })
      );

      const next = [
        saved,
        ...targets.filter(
          (t) => !(t.year === saved.year && t.currency === saved.currency)
        ),
      ].sort((a, b) => b.year - a.year || a.currency.localeCompare(b.currency));
      void mutateTargets(next, true);
      void globalMutate(getCompanySystemLogsKey(companyId));
      void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");
      closeAddForm();
      toast({ title: "Sale target saved", type: "success" });
    } catch (err) {
      toast({
        title: "Failed to save sale target",
        description: getReadableActionError(err, "Error saving target"),
        type: "error",
      });
    } finally {
      setIsSubmittingNew(false);
    }
  };

  const handleSaveEdit = async (target: CompanySaleTargetDTO) => {
    const key = `${target.year}-${target.currency}`;
    const cleanAmount = editAmount.replace(/,/g, "").trim();
    if (!cleanAmount || Number.isNaN(Number(cleanAmount)) || Number(cleanAmount) < 0) {
      toast({
        title: "Invalid amount",
        description: "Please enter a valid positive number",
        type: "error",
      });
      return;
    }

    const previous = [...targets];
    void mutateTargets(
      targets.map((t) =>
        t.year === target.year && t.currency === target.currency
          ? { ...t, amount: cleanAmount }
          : t
      ),
      false
    );
    setEditingKey(null);
    setPendingKeys((prev) => new Set(prev).add(key));

    try {
      const saved = unwrapActionResult(
        await upsertCompanySaleTargetSafe({
          companyId,
          year: target.year,
          amount: cleanAmount,
          currency: target.currency,
        })
      );
      void mutateTargets(
        previous.map((t) =>
          t.year === target.year && t.currency === target.currency
            ? { ...t, ...saved, actual: t.actual, openPipeline: t.openPipeline }
            : t
        ),
        false
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");
      toast({ title: "Sale target updated", type: "success" });
    } catch (err) {
      void mutateTargets(previous, false);
      toast({
        title: "Failed to update sale target",
        description: getReadableActionError(err, "Error updating target"),
        type: "error",
      });
    } finally {
      setPendingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleDelete = async (target: CompanySaleTargetDTO) => {
    const ok = await confirm({
      title: "Delete Sale Target?",
      description: `Remove the ${target.year} target (${formatAmount(target.amount, target.currency)})?`,
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;

    const key = `${target.year}-${target.currency}`;
    const previous = [...targets];
    void mutateTargets(
      targets.filter(
        (t) => !(t.year === target.year && t.currency === target.currency)
      ),
      false
    );
    setPendingKeys((prev) => new Set(prev).add(key));

    try {
      unwrapActionResult(
        await deleteCompanySaleTargetSafe({
          companyId,
          year: target.year,
          currency: target.currency,
        })
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      void globalMutate((key) => Array.isArray(key) && key[0] === "pipeline-deals");
      toast({ title: "Sale target deleted", type: "success" });
    } catch (err) {
      void mutateTargets(previous, false);
      toast({
        title: "Failed to delete sale target",
        description: getReadableActionError(err, "Error deleting target"),
        type: "error",
      });
    } finally {
      setPendingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  if (isLoading && targets.length === 0) {
    return (
      <div className="px-4 py-10 flex items-center justify-center gap-2 text-xs text-[#9AA0A6]">
        <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
        <span>Loading targets...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-4 py-6 text-center text-xs text-rose-400">
        {getReadableActionError(error, "Failed to load sale targets")}
      </div>
    );
  }

  return (
    <div className="flex flex-col px-4 py-3.5 pb-8 space-y-3.5">
      {isAdding && (
        <div className="pb-3.5 border-b border-[#3A3B3C]/60 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#C7F33C]">
              New Annual Target
            </span>
            <button
              type="button"
              onClick={closeAddForm}
              className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">Year</span>
              <FlatSelect
                value={newYear}
                options={yearOptions}
                onChange={setNewYear}
                compact
              />
            </div>
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">
                Currency
              </span>
              <FlatSelect
                value={newCurrency}
                options={currencyOptions}
                onChange={setNewCurrency}
                compact
              />
            </div>
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-slate-400">
                Amount
              </span>
              <CurrencyNumberInput
                value={newAmount}
                onValueChange={(rawValue) => setNewAmount(rawValue)}
                placeholder="e.g. 5,000,000"
                className={TONAL_INPUT_CLASS}
                autoFocus
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeAddForm}
              className="px-3 py-1.5 rounded-full text-xs text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSubmittingNew || !newAmount.trim()}
              onClick={() => void handleSaveNew()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-black text-xs font-semibold hover:bg-[#b5dc35] disabled:opacity-40 cursor-pointer"
            >
              {isSubmittingNew && <Loader2 className="w-3 h-3 animate-spin" />}
              Save Target
            </button>
          </div>
        </div>
      )}

      {targets.length === 0 ? (
        <div className="py-10 text-center space-y-2.5">
          <div className="space-y-1">
            <p className="text-[13px] font-medium text-slate-200">
              No annual sale targets yet
            </p>
            <p className="text-xs text-slate-400">
              Annual targets feed the Dashboard Overview sales progress bar.
            </p>
          </div>
          {!isAdding && (
            <button
              type="button"
              onClick={openAddForm}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C] hover:bg-[#C7F33C]/20 text-xs font-medium cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Target
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-[#3A3B3C]/60">
          {targets.map((target) => {
            const key = `${target.year}-${target.currency}`;
            const isEditing = editingKey === key;
            const isPending = pendingKeys.has(key);

            return (
              <div
                key={target.id || key}
                className="py-3.5 first:pt-1 space-y-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[12px] font-semibold px-2 py-0.5 rounded bg-[#3A3B3C]/80 text-slate-100 tabular-nums">
                      {target.year}
                    </span>
                    <span className="text-[11px] font-medium text-slate-400">
                      {target.currency}
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <CurrencyNumberInput
                        value={editAmount}
                        onValueChange={(rawValue) => setEditAmount(rawValue)}
                        className="w-32 rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C] tabular-nums"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(target)}
                        className="p-1.5 rounded-lg bg-[#C7F33C] text-black hover:bg-[#b5dc35] cursor-pointer"
                        title="Save"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingKey(null);
                          setEditAmount("");
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] cursor-pointer"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-slate-100 tabular-nums">
                        {formatAmount(target.amount, target.currency)}
                      </span>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => {
                          setEditingKey(key);
                          setEditAmount(target.amount);
                        }}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
                        title="Edit"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => void handleDelete(target)}
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-[#3A3B3C] transition-colors cursor-pointer disabled:opacity-40"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <TargetPaceBar
                  summary={{
                    year: target.year,
                    currency: target.currency,
                    target: Number(target.amount),
                    actual: target.actual ?? 0,
                    openPipeline: target.openPipeline ?? 0,
                  }}
                  variant="detailed"
                  trackClassName="bg-[#1C1C1D]"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
