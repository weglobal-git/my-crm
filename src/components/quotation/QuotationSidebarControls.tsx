"use client";

import React from "react";
import {
  ArrowDownRight,
  Box,
  Check,
  CreditCard,
  DollarSign,
  Edit3,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  Link2,
  ListChecks,
  MessageSquare,
  Package,
  Percent,
  Scale,
  Sparkles,
  Tag,
  Truck,
} from "lucide-react";
import { FlatSelect } from "@/components/ui/FormControls";
import {
  QuotationCurrency,
  QuotationCustomerOptionDTO,
  QuotationDiscountType,
  QuotationLayoutOptions,
} from "@/lib/quotation/quotation-dto";

interface SidebarToggleProps {
  icon: React.ReactNode;
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}

function SidebarToggle({ icon, label, checked, onChange }: SidebarToggleProps) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between py-1 px-1 rounded-lg hover:bg-[#353638] transition-colors cursor-pointer group text-left select-none"
    >
      <div className="flex items-center gap-2 min-w-0 pr-2">
        <span
          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
            checked
              ? "bg-[#C7F33C]/15 text-[#C7F33C]"
              : "bg-[#2A2B2D] text-slate-400 group-hover:text-slate-300"
          }`}
        >
          {icon}
        </span>
        <span
          className={`text-[11px] truncate transition-colors ${
            checked ? "text-slate-100 font-semibold" : "text-slate-400 font-medium"
          }`}
        >
          {label}
        </span>
      </div>
      <div
        className={`w-7 h-4 rounded-full transition-colors relative flex items-center px-0.5 shrink-0 ${
          checked ? "bg-[#C7F33C]" : "bg-[#353638]"
        }`}
      >
        <span
          className={`w-3 h-3 rounded-full transition-transform ${
            checked ? "translate-x-3 bg-black" : "translate-x-0 bg-slate-400"
          }`}
        />
      </div>
    </button>
  );
}

interface QuotationSidebarControlsProps {
  editingQuoteNumber?: string | null;
  onCancelEditMode?: () => void;
  revisionOfQuoteNumber?: string | null;
  // Conditional Deal link & Pricing Structure
  customers: QuotationCustomerOptionDTO[];
  selectedCustomerId: string | null;
  selectedOpportunityId: string | null;
  matchedCustomPriceCount: number;
  customPricesApplied: boolean;
  savedHigherThanExportCount: number;
  savedHigherUsingSavedCount: number;
  onChangeOpportunityId: (oppId: string | null) => void;
  onSetPricingMode: (mode: "EXPORT_STEP" | "COMPANY_PRICE") => void;
  onUseExportForHigherRows: () => void;
  // Standalone AI Quick Quote trigger
  onOpenAiQuickQuote?: () => void;
  // Pricing & Financial
  currency: QuotationCurrency;
  exchangeRate: number;
  onChangeCurrency: (c: QuotationCurrency) => void;
  onChangeExchangeRate: (rate: number) => void;
  discountType: QuotationDiscountType;
  discountValue: number;
  onChangeDiscount: (patch: {
    discountType?: QuotationDiscountType;
    discountValue?: number;
  }) => void;
  vatRate: number;
  onChangeVatRate: (rate: number) => void;
  // Layout Toggles
  layoutOptions: QuotationLayoutOptions;
  onToggleOption: <K extends keyof QuotationLayoutOptions>(
    key: K,
    val: QuotationLayoutOptions[K]
  ) => void;
}

export function QuotationSidebarControls({
  editingQuoteNumber,
  onCancelEditMode,
  revisionOfQuoteNumber,
  customers,
  selectedCustomerId,
  selectedOpportunityId,
  matchedCustomPriceCount,
  customPricesApplied,
  savedHigherThanExportCount,
  savedHigherUsingSavedCount,
  onChangeOpportunityId,
  onSetPricingMode,
  onUseExportForHigherRows,
  onOpenAiQuickQuote,
  currency,
  exchangeRate,
  onChangeCurrency,
  onChangeExchangeRate,
  discountType,
  discountValue,
  onChangeDiscount,
  vatRate,
  onChangeVatRate,
  layoutOptions,
  onToggleOption,
}: QuotationSidebarControlsProps) {
  const selectedCustomer =
    customers.find((c) => c.id === selectedCustomerId) || null;
  const hasOpenDeals = Boolean(
    selectedCustomer && selectedCustomer.openOpportunities.length > 0
  );
  const hasSavedPrices = Boolean(selectedCustomer && matchedCustomPriceCount > 0);

  return (
    <div className="space-y-4">
      {/* Edit-in-Place or Duplicate lineage notice */}
      {editingQuoteNumber ? (
        <div className="px-2.5 py-2 rounded-xl bg-sky-950/40 border border-sky-700/50 flex items-center justify-between gap-2 text-[10.5px] text-sky-200">
          <div className="flex items-center gap-1.5 min-w-0">
            <Edit3 className="w-3 h-3 text-sky-300 shrink-0" />
            <span className="truncate">
              Editing <strong className="font-mono text-white">{editingQuoteNumber}</strong>
            </span>
          </div>
          {onCancelEditMode && (
            <button
              type="button"
              onClick={onCancelEditMode}
              className="text-[10px] font-semibold text-sky-300 hover:text-white underline shrink-0 cursor-pointer"
              title="Switch to saving as a brand new document number"
            >
              Save as New
            </button>
          )}
        </div>
      ) : revisionOfQuoteNumber ? (
        <div className="px-2.5 py-1.5 rounded-lg bg-[#C7F33C]/10 border border-[#C7F33C]/30 text-[10.5px] text-[#C7F33C] font-medium">
          Duplicated from{" "}
          <span className="font-mono font-bold">{revisionOfQuoteNumber}</span>
        </div>
      ) : null}

      {/* Standalone AI Quick Quote Action */}
      {onOpenAiQuickQuote && (
        <button
          type="button"
          onClick={onOpenAiQuickQuote}
          className="w-full py-2 px-3 rounded-xl bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          title="Paste shorthand order text from chat to auto-fill quotation rows with self-learning AI"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>AI Quick Quote (Paste Text)</span>
        </button>
      )}

      {/* Conditional Deal Link & Saved Pricing Structure */}
      {(hasOpenDeals || hasSavedPrices) && (
        <div className="space-y-2.5 pb-3 border-b border-[#353638]">
          {hasOpenDeals && selectedCustomer && (
            <div className="space-y-1">
              <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
                Linked Deal
              </span>
              <FlatSelect
                compact
                ariaLabel="Link to Opportunity"
                value={selectedOpportunityId || ""}
                onChange={(val) => onChangeOpportunityId(val || null)}
                options={[
                  { value: "", label: "Link to Deal (Optional)" },
                  ...selectedCustomer.openOpportunities.map((opp) => ({
                    value: opp.id,
                    label: `Deal: ${opp.topic}`,
                  })),
                ]}
                className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
              />
            </div>
          )}

          {hasSavedPrices && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
                  Pricing Structure
                </span>
                <span className="text-[9.5px] text-slate-400 tabular-nums">
                  {matchedCustomPriceCount} saved{" "}
                  {matchedCustomPriceCount === 1 ? "price" : "prices"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#18191A] border border-[#353638]">
                <button
                  type="button"
                  onClick={() => onSetPricingMode("EXPORT_STEP")}
                  className={`py-1 px-1.5 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                    !customPricesApplied
                      ? "bg-[#C7F33C] text-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Export + Step
                </button>
                <button
                  type="button"
                  onClick={() => onSetPricingMode("COMPANY_PRICE")}
                  className={`py-1 px-1.5 rounded text-[10px] font-bold transition-colors cursor-pointer inline-flex items-center justify-center gap-1 ${
                    customPricesApplied
                      ? "bg-[#C7F33C] text-black"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  <Tag className="w-2.5 h-2.5" />
                  <span>Saved ({matchedCustomPriceCount})</span>
                </button>
              </div>
              {savedHigherThanExportCount > 0 && savedHigherUsingSavedCount > 0 && (
                <button
                  type="button"
                  onClick={onUseExportForHigherRows}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-amber-950/40 hover:bg-amber-950/70 border border-amber-700/60 text-amber-200 text-[10px] font-semibold flex items-center justify-between gap-1.5 transition-colors cursor-pointer"
                  title="Switch rows where legacy CompanyPrice is higher than Export + Step without deleting CompanyPrice"
                >
                  <span className="inline-flex items-center gap-1 truncate">
                    <ArrowDownRight className="w-3 h-3 text-amber-400 shrink-0" />
                    <span className="truncate">
                      Switch {savedHigherUsingSavedCount} higher to Export + Step
                    </span>
                  </span>
                  <span className="text-[9.5px] font-bold text-[#C7F33C] shrink-0">
                    Apply
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Currency, Discount & VAT */}
      <div className="space-y-2.5 pb-3 border-b border-[#353638]">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block px-0.5">
          Currency &amp; Adjustments
        </span>

        <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#18191A] rounded-lg border border-[#353638]">
          {(["THB", "USD"] as const).map((cur) => (
            <button
              key={cur}
              type="button"
              onClick={() => onChangeCurrency(cur)}
              className={`py-1 rounded text-[10.5px] font-bold cursor-pointer transition-colors ${
                currency === cur
                  ? "bg-[#C7F33C] text-black"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {cur === "THB" ? "THB (฿)" : "USD ($)"}
            </button>
          ))}
        </div>

        {currency === "USD" && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] border border-[#353638] text-[10.5px]">
            <span className="text-slate-400">FX Rate (THB/USD)</span>
            <input
              type="number"
              step="0.05"
              value={exchangeRate || ""}
              onChange={(e) => {
                const parsed = parseFloat(e.target.value);
                if (parsed > 0) onChangeExchangeRate(parsed);
              }}
              className="w-16 text-right bg-[#252728] border border-[#3E4042] rounded px-1.5 py-0.5 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C]"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
            Discount
          </span>
          <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#18191A] rounded-lg border border-[#353638]">
            {(
              [
                { k: "NONE", label: "None" },
                { k: "PERCENT", label: "% Percent" },
                { k: "FIXED", label: "Cash" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => onChangeDiscount({ discountType: opt.k })}
                className={`py-1 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                  discountType === opt.k
                    ? "bg-[#C7F33C] text-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {discountType !== "NONE" && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#18191A] border border-[#353638] text-[11px]">
              <span className="text-slate-400">
                {discountType === "PERCENT" ? "Discount (%)" : `Discount (${currency})`}
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={discountValue || ""}
                onChange={(e) =>
                  onChangeDiscount({
                    discountValue: Math.max(0, parseFloat(e.target.value) || 0),
                  })
                }
                placeholder="0"
                className="w-20 text-right bg-[#252728] border border-[#3E4042] rounded px-2 py-0.5 text-xs font-semibold text-slate-100 outline-none focus:border-[#C7F33C] tabular-nums"
              />
            </div>
          )}
        </div>

        <SidebarToggle
          icon={<Percent className="w-3 h-3" />}
          label="Include VAT 7%"
          checked={vatRate > 0}
          onChange={(on) => onChangeVatRate(on ? 7 : 0)}
        />
      </div>

      {/* Product Spec Rows in Table */}
      <div className="space-y-1 pb-3 border-b border-[#353638]">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block px-0.5 mb-1">
          Product Line Specs
        </span>
        <SidebarToggle
          icon={<ImageIcon className="w-3 h-3" />}
          label="Product Image"
          checked={layoutOptions.showImage}
          onChange={(v) => onToggleOption("showImage", v)}
        />
        <SidebarToggle
          icon={<Link2 className="w-3 h-3" />}
          label="Click Image Link"
          checked={layoutOptions.showClickImageLink}
          onChange={(v) => onToggleOption("showClickImageLink", v)}
        />
        <SidebarToggle
          icon={<Layers className="w-3 h-3" />}
          label="Formulas List"
          checked={layoutOptions.showFormulas}
          onChange={(v) => onToggleOption("showFormulas", v)}
        />
        <SidebarToggle
          icon={<FileText className="w-3 h-3" />}
          label="Thai-Description"
          checked={layoutOptions.showThaiDescription}
          onChange={(v) => onToggleOption("showThaiDescription", v)}
        />
        <SidebarToggle
          icon={<Hash className="w-3 h-3" />}
          label="HS.Code"
          checked={layoutOptions.showHsCode}
          onChange={(v) => onToggleOption("showHsCode", v)}
        />
        <SidebarToggle
          icon={<Package className="w-3 h-3" />}
          label="Carton Quantity"
          checked={layoutOptions.showCartonQuantity}
          onChange={(v) => onToggleOption("showCartonQuantity", v)}
        />
        <SidebarToggle
          icon={<Scale className="w-3 h-3" />}
          label="Product Net Weight"
          checked={layoutOptions.showProductNetWeight}
          onChange={(v) => onToggleOption("showProductNetWeight", v)}
        />
        <SidebarToggle
          icon={<Scale className="w-3 h-3" />}
          label="Carton Gross Weight"
          checked={layoutOptions.showCartonGrossWeight}
          onChange={(v) => onToggleOption("showCartonGrossWeight", v)}
        />
        <SidebarToggle
          icon={<Box className="w-3 h-3" />}
          label="Carton Dimension"
          checked={layoutOptions.showCartonDimension}
          onChange={(v) => onToggleOption("showCartonDimension", v)}
        />
      </div>

      {/* Document Sections Visibility */}
      <div className="space-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block px-0.5 mb-1">
          Document Sections
        </span>
        <SidebarToggle
          icon={<FileText className="w-3 h-3" />}
          label="Company Header"
          checked={layoutOptions.showDocHeader}
          onChange={(v) => onToggleOption("showDocHeader", v)}
        />
        <SidebarToggle
          icon={<DollarSign className="w-3 h-3" />}
          label="Prices & Totals"
          checked={layoutOptions.showPricingColumns}
          onChange={(v) => onToggleOption("showPricingColumns", v)}
        />
        <SidebarToggle
          icon={<Truck className="w-3 h-3" />}
          label="Shipment Details"
          checked={layoutOptions.showShipmentDetails}
          onChange={(v) => onToggleOption("showShipmentDetails", v)}
        />
        <SidebarToggle
          icon={<Check className="w-3 h-3" />}
          label="Payment Terms"
          checked={layoutOptions.showPaymentTerms}
          onChange={(v) => onToggleOption("showPaymentTerms", v)}
        />
        <SidebarToggle
          icon={<CreditCard className="w-3 h-3" />}
          label="Bank Account Info"
          checked={layoutOptions.showBankAccount}
          onChange={(v) => onToggleOption("showBankAccount", v)}
        />
        <SidebarToggle
          icon={<MessageSquare className="w-3 h-3" />}
          label="Remarks"
          checked={layoutOptions.showRemarks}
          onChange={(v) => onToggleOption("showRemarks", v)}
        />
        <SidebarToggle
          icon={<ListChecks className="w-3 h-3" />}
          label="Important Notes"
          checked={layoutOptions.showImportantNotes}
          onChange={(v) => onToggleOption("showImportantNotes", v)}
        />
        <SidebarToggle
          icon={<Sparkles className="w-3 h-3" />}
          label="Product Categories Footer"
          checked={layoutOptions.showFeaturedBrands}
          onChange={(v) => onToggleOption("showFeaturedBrands", v)}
        />
      </div>
    </div>
  );
}
