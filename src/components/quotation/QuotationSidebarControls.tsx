"use client";

import React from "react";
import {
  Box,
  Check,
  CreditCard,
  DollarSign,
  FileText,
  Hash,
  Image as ImageIcon,
  Layers,
  Link2,
  ListChecks,
  MessageSquare,
  Package,
  PackagePlus,
  Percent,
  Plus,
  RotateCcw,
  Scale,
  Sparkles,
  Truck,
} from "lucide-react";
import { FlatSelect } from "@/components/ui/FormControls";
import {
  QUOTATION_DELIVERY_TERM_PRESETS,
  QUOTATION_DOCUMENT_TYPE_META,
  QUOTATION_PAYMENT_TERM_PRESETS,
  QuotationBankAccount,
  QuotationCurrency,
  QuotationCustomerOptionDTO,
  QuotationDiscountType,
  QuotationDocumentType,
  QuotationLayoutOptions,
  QuotationSalesRepOptionDTO,
  SB_BANK_ACCOUNTS,
} from "@/lib/quotation/quotation-dto";
import { QuotationCustomerPicker } from "./QuotationCustomerPicker";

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
  revisionOfQuoteNumber?: string | null;
  documentType: QuotationDocumentType;
  documentNumber: string;
  isCustomDocumentNumber: boolean;
  documentNumberConflict: string | null;
  onChangeDocumentType: (docType: QuotationDocumentType) => void;
  onChangeDocumentNumber: (val: string) => void;
  onResetAutoDocumentNumber: () => void;
  // Customer & Sales Owner
  customers: QuotationCustomerOptionDTO[];
  isLoadingCustomers: boolean;
  customerPickerFocusTick?: number;
  selectedCustomerId: string | null;
  selectedContactId: string | null;
  selectedOpportunityId: string | null;
  salesReps: QuotationSalesRepOptionDTO[];
  selectedSalesOwnerId: string | null;
  matchedCustomPriceCount: number;
  customPricesApplied: boolean;
  savedHigherThanExportCount: number;
  savedHigherUsingSavedCount: number;
  onSelectCustomer: (c: QuotationCustomerOptionDTO | null) => void;
  onSelectContactId: (contactId: string | null) => void;
  onSelectSalesOwnerId: (userId: string) => void;
  onChangeOpportunityId: (oppId: string | null) => void;
  onSetPricingMode: (mode: "EXPORT_STEP" | "COMPANY_PRICE") => void;
  onUseExportForHigherRows: () => void;
  // Items
  onAddFgProduct: () => void;
  onAddFreeKeyRow: () => void;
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
  // Trade / Logistics / Bank
  termOfDelivery: string;
  onChangeTermOfDelivery: (val: string) => void;
  paymentTerm: string;
  onChangePaymentTerm: (val: string) => void;
  bankAccount: QuotationBankAccount | null;
  onSelectBankAccount: (bank: QuotationBankAccount) => void;
  // Layout Toggles
  layoutOptions: QuotationLayoutOptions;
  onToggleOption: <K extends keyof QuotationLayoutOptions>(
    key: K,
    val: QuotationLayoutOptions[K]
  ) => void;
}

export function QuotationSidebarControls({
  revisionOfQuoteNumber,
  documentType,
  documentNumber,
  isCustomDocumentNumber,
  documentNumberConflict,
  onChangeDocumentType,
  onChangeDocumentNumber,
  onResetAutoDocumentNumber,
  customers,
  isLoadingCustomers,
  customerPickerFocusTick = 0,
  selectedCustomerId,
  selectedContactId,
  selectedOpportunityId,
  salesReps,
  selectedSalesOwnerId,
  matchedCustomPriceCount,
  customPricesApplied,
  savedHigherThanExportCount,
  savedHigherUsingSavedCount,
  onSelectCustomer,
  onSelectContactId,
  onSelectSalesOwnerId,
  onChangeOpportunityId,
  onSetPricingMode,
  onUseExportForHigherRows,
  onAddFgProduct,
  onAddFreeKeyRow,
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
  termOfDelivery,
  onChangeTermOfDelivery,
  paymentTerm,
  onChangePaymentTerm,
  bankAccount,
  onSelectBankAccount,
  layoutOptions,
  onToggleOption,
}: QuotationSidebarControlsProps) {
  const docTypes: QuotationDocumentType[] = [
    "QUOTATION",
    "PROFORMA_INVOICE",
    "INVOICE",
    "PACKING_LIST",
  ];

  return (
    <div className="space-y-4">
      {revisionOfQuoteNumber && (
        <div className="px-2.5 py-1.5 rounded-lg bg-[#C7F33C]/10 border border-[#C7F33C]/30 text-[10.5px] text-[#C7F33C] font-medium">
          Re-quoting from{" "}
          <span className="font-mono font-bold">{revisionOfQuoteNumber}</span>
        </div>
      )}

      {/* 1. Document Type & Auto/Editable Document Number */}
      <div className="space-y-2 pb-3 border-b border-[#353638]">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block px-0.5">
          Document Type
        </span>
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#18191A] rounded-xl border border-[#353638]">
          {docTypes.map((dt) => {
            const active = documentType === dt;
            return (
              <button
                key={dt}
                type="button"
                onClick={() => onChangeDocumentType(dt)}
                className={`py-1.5 px-1.5 rounded-lg text-[10.5px] font-semibold transition-colors cursor-pointer truncate ${
                  active
                    ? "bg-[#C7F33C] text-black font-bold"
                    : "text-slate-400 hover:text-white hover:bg-[#353638]"
                }`}
              >
                {QUOTATION_DOCUMENT_TYPE_META[dt].shortLabel}
              </button>
            );
          })}
        </div>

        {/* Editable Document No. with Auto Reset */}
        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
              Document No.
            </span>
            {isCustomDocumentNumber && (
              <button
                type="button"
                onClick={onResetAutoDocumentNumber}
                className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-[#C7F33C] hover:underline cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Auto
              </button>
            )}
          </div>
          <input
            type="text"
            value={documentNumber}
            onChange={(e) => onChangeDocumentNumber(e.target.value)}
            placeholder="Auto-generated..."
            className={`w-full px-2.5 py-1.5 rounded-lg bg-[#18191A] border text-xs font-mono font-semibold text-slate-100 outline-none transition-colors ${
              documentNumberConflict
                ? "border-red-500 text-red-300"
                : "border-[#353638] focus:border-[#C7F33C]"
            }`}
          />
          {documentNumberConflict && (
            <p className="text-[10px] text-red-400 leading-tight px-0.5">
              {documentNumberConflict}
            </p>
          )}
        </div>
      </div>

      {/* 2. Customer Account Picker & Export Sales Rep */}
      <div className="pb-3 border-b border-[#353638] space-y-2.5">
        <QuotationCustomerPicker
          customers={customers}
          isLoading={isLoadingCustomers}
          focusTrigger={customerPickerFocusTick}
          selectedCustomerId={selectedCustomerId}
          selectedContactId={selectedContactId}
          selectedOpportunityId={selectedOpportunityId}
          matchedCustomPriceCount={matchedCustomPriceCount}
          customPricesApplied={customPricesApplied}
          savedHigherThanExportCount={savedHigherThanExportCount}
          savedHigherUsingSavedCount={savedHigherUsingSavedCount}
          onSelectCustomer={onSelectCustomer}
          onSelectContactId={onSelectContactId}
          onChangeOpportunityId={onChangeOpportunityId}
          onSetPricingMode={onSetPricingMode}
          onUseExportForHigherRows={onUseExportForHigherRows}
        />

        {salesReps.length > 0 && (
          <div className="space-y-1 pt-0.5">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
              Prepared By (Sales Export)
            </span>
            <FlatSelect
              compact
              ariaLabel="Prepared By (Sales Export)"
              value={selectedSalesOwnerId || salesReps[0]?.id || ""}
              options={salesReps.map((rep) => ({
                value: rep.id,
                label: rep.name,
              }))}
              onChange={(val) => {
                if (val) onSelectSalesOwnerId(val);
              }}
              className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
            />
          </div>
        )}
      </div>

      {/* 3. Line Items Quick Actions (2 Dedicated Buttons: FG Product vs Free-Key) */}
      <div className="space-y-2 pb-3 border-b border-[#353638]">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Line Items
          </span>
          <span className="text-[9.5px] text-slate-500">FG Catalog or Free-Key</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onAddFgProduct}
            className="py-2 px-2 rounded-xl bg-[#C7F33C]/12 hover:bg-[#C7F33C]/20 border border-[#C7F33C]/40 text-[#C7F33C] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <PackagePlus className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">+ FG Product</span>
          </button>
          <button
            type="button"
            onClick={onAddFreeKeyRow}
            className="py-2 px-2 rounded-xl bg-[#2A2B2D] hover:bg-[#353638] border border-[#4E4F50] hover:border-slate-400 text-slate-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span className="truncate">+ Free-Key</span>
          </button>
        </div>
        {onOpenAiQuickQuote && (
          <button
            type="button"
            onClick={onOpenAiQuickQuote}
            className="w-full py-2 px-2.5 rounded-xl bg-[#242D16] hover:bg-[#2E3A1C] border border-[#688523] text-[#C7F33C] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            title="Paste shorthand order text from chat to auto-fill quotation rows with self-learning AI"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>AI Quick Quote (Paste Text)</span>
          </button>
        )}
      </div>

      {/* 4. Currency, Discount & VAT */}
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

        {/* Discount (% or Fixed Cash) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">
              Discount
            </span>
          </div>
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

        {/* Optional VAT 7% */}
        <SidebarToggle
          icon={<Percent className="w-3 h-3" />}
          label="Include VAT 7%"
          checked={vatRate > 0}
          onChange={(on) => onChangeVatRate(on ? 7 : 0)}
        />
      </div>

      {/* 5. Delivery, Payment & Bank Account Dropdown */}
      <div className="space-y-2.5 pb-3 border-b border-[#353638]">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block px-0.5">
          Trade &amp; Bank Details
        </span>

        <div className="space-y-1">
          <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
            Term of Delivery
          </span>
          <FlatSelect
            compact
            ariaLabel="Term of Delivery"
            value={
              QUOTATION_DELIVERY_TERM_PRESETS.includes(
                termOfDelivery as (typeof QUOTATION_DELIVERY_TERM_PRESETS)[number]
              )
                ? termOfDelivery
                : "__custom__"
            }
            options={[
              ...QUOTATION_DELIVERY_TERM_PRESETS.map((term) => ({
                value: term,
                label: term,
              })),
              ...(!QUOTATION_DELIVERY_TERM_PRESETS.includes(
                termOfDelivery as (typeof QUOTATION_DELIVERY_TERM_PRESETS)[number]
              )
                ? [
                    {
                      value: "__custom__",
                      label: `Custom: ${termOfDelivery}`,
                    },
                  ]
                : []),
            ]}
            onChange={(val) => {
              if (val !== "__custom__") {
                onChangeTermOfDelivery(val);
              }
            }}
            className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
          />
        </div>

        <div className="space-y-1">
          <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
            Payment Terms
          </span>
          <FlatSelect
            compact
            ariaLabel="Payment Terms"
            value={
              QUOTATION_PAYMENT_TERM_PRESETS.includes(
                paymentTerm as (typeof QUOTATION_PAYMENT_TERM_PRESETS)[number]
              )
                ? paymentTerm
                : "__custom__"
            }
            options={[
              ...QUOTATION_PAYMENT_TERM_PRESETS.map((preset) => ({
                value: preset,
                label: preset,
              })),
              ...(!QUOTATION_PAYMENT_TERM_PRESETS.includes(
                paymentTerm as (typeof QUOTATION_PAYMENT_TERM_PRESETS)[number]
              )
                ? [
                    {
                      value: "__custom__",
                      label: `Custom: ${paymentTerm || "None"}`,
                    },
                  ]
                : []),
            ]}
            onChange={(val) => {
              if (val !== "__custom__") {
                onChangePaymentTerm(val);
              }
            }}
            className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
          />
        </div>

        <div className="space-y-1">
          <span className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500 block px-0.5">
            Bank Account (4 Official Accounts)
          </span>
          <FlatSelect
            compact
            ariaLabel="Bank Account"
            value={bankAccount?.id || SB_BANK_ACCOUNTS[0].id}
            options={SB_BANK_ACCOUNTS.map((bank) => ({
              value: bank.id,
              label: bank.shortLabel,
            }))}
            onChange={(val) => {
              const found = SB_BANK_ACCOUNTS.find((b) => b.id === val);
              if (found) onSelectBankAccount(found);
            }}
            className="!bg-[#18191A] !border-[#353638] !rounded-lg !py-1.5 !px-2.5 !text-[11px]"
          />
        </div>
      </div>

      {/* 6. Product Spec Rows in Table */}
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

      {/* 7. Document Sections Visibility */}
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
