"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Search,
  Sparkles,
  User,
  Briefcase,
  X,
} from "lucide-react";
import { QuotationCustomerOptionDTO } from "@/lib/quotation/quotation-dto";
import { FlatSelect } from "@/components/ui/FormControls";

interface QuotationCustomerPickerProps {
  customers: QuotationCustomerOptionDTO[];
  isLoading: boolean;
  focusTrigger?: number;
  selectedCustomerId: string | null;
  selectedContactId: string | null;
  selectedOpportunityId: string | null;
  matchedCustomPriceCount?: number;
  customPricesApplied?: boolean;
  savedHigherThanExportCount?: number;
  savedHigherUsingSavedCount?: number;
  onSelectCustomer: (customer: QuotationCustomerOptionDTO | null) => void;
  onSelectContactId: (contactId: string | null) => void;
  onChangeOpportunityId: (oppId: string | null) => void;
  onSetPricingMode?: (mode: "EXPORT_STEP" | "COMPANY_PRICE") => void;
  onUseExportForHigherRows?: () => void;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
    });
  } catch {
    return "";
  }
}

export function QuotationCustomerPicker({
  customers,
  isLoading,
  focusTrigger = 0,
  selectedCustomerId,
  selectedContactId,
  selectedOpportunityId,
  matchedCustomPriceCount = 0,
  customPricesApplied = false,
  savedHigherThanExportCount = 0,
  savedHigherUsingSavedCount = 0,
  onSelectCustomer,
  onSelectContactId,
  onChangeOpportunityId,
  onSetPricingMode,
  onUseExportForHigherRows,
}: QuotationCustomerPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusTrigger > 0) {
      setIsOpen(true);
      containerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [focusTrigger]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      setSearch("");
    }
  }, [isOpen]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers.slice(0, 60);
    return customers
      .filter((c) => {
        const display = (c.displayName || "").toLowerCase();
        const name = (c.name || "").toLowerCase();
        const country = (c.country || "").toLowerCase();
        const contactMatch = c.contacts.some((ct) =>
          ct.name.toLowerCase().includes(q)
        );
        return (
          display.includes(q) ||
          name.includes(q) ||
          country.includes(q) ||
          contactMatch
        );
      })
      .slice(0, 60);
  }, [customers, search]);

  const recentCustomers = useMemo(
    () => filteredCustomers.filter((c) => Boolean(c.lastQuotedAt)).slice(0, 6),
    [filteredCustomers]
  );
  const otherCustomers = useMemo(() => {
    const recentIds = new Set(recentCustomers.map((c) => c.id));
    return filteredCustomers.filter((c) => !recentIds.has(c.id));
  }, [filteredCustomers, recentCustomers]);

  const displayName = selectedCustomer
    ? selectedCustomer.displayName || selectedCustomer.name
    : "";

  return (
    <div ref={containerRef} className="space-y-2 relative">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Customer Account <span className="text-[#C7F33C]">*</span>
        </span>
        {selectedCustomer?.lastQuotedAt && (
          <span
            className="inline-flex items-center gap-1 text-[9.5px] font-medium text-slate-400"
            title={`Latest quote: ${selectedCustomer.lastQuoteNumber} (${selectedCustomer.lastQuoteItemCount} items)`}
          >
            <Clock className="w-2.5 h-2.5 text-[#C7F33C]" />
            <span>
              Last: {formatShortDate(selectedCustomer.lastQuotedAt)}
            </span>
          </span>
        )}
      </div>

      {/* Trigger button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
          selectedCustomer
            ? "bg-[#2A2B2D] border-[#C7F33C]/50 text-slate-100"
            : "bg-[#18191A] border-[#3E4042] hover:border-[#C7F33C]/60 text-slate-400"
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Building2
            className={`w-3.5 h-3.5 shrink-0 ${
              selectedCustomer ? "text-[#C7F33C]" : "text-slate-500"
            }`}
          />
          <div className="min-w-0">
            <p
              className={`text-xs truncate ${
                selectedCustomer
                  ? "font-semibold text-slate-100"
                  : "font-medium text-slate-400"
              }`}
            >
              {isLoading && customers.length === 0
                ? "Loading accounts..."
                : selectedCustomer
                ? displayName
                : "Select customer account..."}
            </p>
            {selectedCustomer?.country && (
              <p className="text-[10px] text-slate-400 truncate leading-tight">
                {selectedCustomer.country}
                {selectedCustomer.quoteCount > 0
                  ? ` · ${selectedCustomer.quoteCount} past ${
                      selectedCustomer.quoteCount === 1 ? "quote" : "quotes"
                    }`
                  : ""}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {selectedCustomer && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onSelectCustomer(null);
              }}
              className="p-0.5 rounded hover:bg-[#3A3B3C] text-slate-400 hover:text-white"
              title="Clear customer"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>

      {/* Dropdown Popover (Flat Dark UI, Zero Shadows) */}
      {isOpen && (
        <div className="absolute left-0 right-0 top-[62px] z-50 bg-[#252728] border border-[#4E4F50] rounded-xl overflow-hidden flex flex-col max-h-72">
          <div className="p-2 border-b border-[#3A3B3C] bg-[#1E1F21]">
            <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#2A2B2D] border border-[#4E4F50] focus-within:border-[#C7F33C]">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer or country..."
                className="w-full bg-transparent border-0 outline-none text-xs text-slate-100 placeholder-slate-500"
              />
            </div>
          </div>

          <div className="overflow-y-auto flex-1 p-1 space-y-1 custom-scrollbar">
            {isLoading && customers.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                Loading accounts...
              </div>
            ) : filteredCustomers.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No matching CRM accounts
              </div>
            ) : (
              <>
                {recentCustomers.length > 0 && !search.trim() && (
                  <div>
                    <div className="px-2 py-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
                      Recently Quoted
                    </div>
                    {recentCustomers.map((c) => {
                      const label = c.displayName || c.name;
                      const isSelected = c.id === selectedCustomerId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            onSelectCustomer(c);
                            setIsOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                              : "hover:bg-[#3A3B3C] text-slate-200"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{label}</p>
                            <p className="text-[10px] text-slate-400 truncate">
                              {c.lastQuoteNumber} · {formatShortDate(c.lastQuotedAt)}
                              {c.country ? ` · ${c.country}` : ""}
                            </p>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {otherCustomers.length > 0 && (
                  <div>
                    {recentCustomers.length > 0 && !search.trim() && (
                      <div className="px-2 py-1 text-[9.5px] font-bold uppercase tracking-wider text-slate-500 border-t border-[#3A3B3C] mt-1 pt-1.5">
                        All Accounts
                      </div>
                    )}
                    {otherCustomers.map((c) => {
                      const label = c.displayName || c.name;
                      const isSelected = c.id === selectedCustomerId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            onSelectCustomer(c);
                            setIsOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#C7F33C]/15 text-[#C7F33C]"
                              : "hover:bg-[#3A3B3C] text-slate-200"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium truncate">{label}</p>
                            {c.country && (
                              <p className="text-[10px] text-slate-500 truncate">
                                {c.country}
                              </p>
                            )}
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Selected customer inline quick controls */}
      {selectedCustomer && (
        <div className="space-y-1.5 pt-0.5">
          {/* Contact Person (Attn - bound to real Contact ID) */}
          {selectedCustomer.contacts.length > 0 && (
            <div className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <div className="flex-1 min-w-0">
                <FlatSelect
                  compact
                  ariaLabel="Contact Person"
                  value={selectedContactId || ""}
                  options={[
                    { value: "", label: "Attn: General / Company" },
                    ...selectedCustomer.contacts.map((ct) => ({
                      value: ct.id,
                      label: `Attn: ${ct.name}${ct.role ? ` (${ct.role})` : ""}`,
                    })),
                  ]}
                  onChange={(val) => onSelectContactId(val || null)}
                  className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2 !text-[11px]"
                />
              </div>
            </div>
          )}

          {/* Optional Deal link (only shown when customer has active open deals) */}
          {selectedCustomer.openOpportunities.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <div className="flex-1 min-w-0">
                <FlatSelect
                  compact
                  ariaLabel="Link to Deal"
                  value={selectedOpportunityId || ""}
                  options={[
                    { value: "", label: "Link to Deal (Optional)" },
                    ...selectedCustomer.openOpportunities.map((op) => ({
                      value: op.id,
                      label: `Deal: ${op.topic}`,
                    })),
                  ]}
                  onChange={(val) => onChangeOpportunityId(val || null)}
                  className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2 !text-[11px]"
                />
              </div>
            </div>
          )}

          {/* Dual-Layer Pricing Structure: Export + Step vs Saved Customer Price (CompanyPrice) */}
          {matchedCustomPriceCount > 0 && onSetPricingMode && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
                  Pricing Structure
                </span>
                <span className="text-[9.5px] text-slate-400 tabular-nums">
                  {matchedCustomPriceCount} saved{" "}
                  {matchedCustomPriceCount === 1 ? "price" : "prices"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg border border-[#353638]">
                <button
                  type="button"
                  onClick={() => onSetPricingMode("EXPORT_STEP")}
                  className={`py-1 px-1.5 rounded text-[10px] font-bold transition-colors cursor-pointer truncate ${
                    !customPricesApplied
                      ? "bg-[#C7F33C] text-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                  title="Use live Export Price + automatic carton Step Tiers"
                >
                  Export + Step
                </button>
                <button
                  type="button"
                  onClick={() => onSetPricingMode("COMPANY_PRICE")}
                  className={`py-1 px-1.5 rounded text-[10px] font-bold transition-colors cursor-pointer truncate inline-flex items-center justify-center gap-1 ${
                    customPricesApplied
                      ? "bg-[#C7F33C] text-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                  title="Use saved Customer Price List (CompanyPrice)"
                >
                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">Saved ({matchedCustomPriceCount})</span>
                </button>
              </div>

              {/* Legacy CompanyPrice > Export + Step Comparison Alert & 1-Click Switch */}
              {savedHigherUsingSavedCount > 0 && onUseExportForHigherRows && (
                <button
                  type="button"
                  onClick={onUseExportForHigherRows}
                  title="Switch overpriced items to Export + Step Price on this quotation without deleting CompanyPrice records used by Overview Report."
                  className="w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-950/40 hover:bg-amber-950/65 border border-amber-700/60 text-amber-200 text-[10.5px] font-semibold transition-colors cursor-pointer text-left"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                    <span className="truncate">
                      Switch {savedHigherUsingSavedCount} higher to Export + Step
                    </span>
                  </span>
                </button>
              )}

              {!customPricesApplied && savedHigherThanExportCount > 0 && (
                <p className="text-[9.5px] text-emerald-400/90 leading-snug px-0.5">
                  {savedHigherThanExportCount}{" "}
                  {savedHigherThanExportCount === 1 ? "item is" : "items are"} lower on Export + Step than legacy Saved Price.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
