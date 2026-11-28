"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import {
  AlertCircle,
  Building2,
  CopyPlus,
  GripVertical,
  Minus,
  Package,
  Plus,
  RotateCcw,
} from "lucide-react";
import {
  ProductOverviewDTO,
  ProductVariantDTO,
} from "@/lib/product/product-dto";
import {
  CustomerLastQuotedPriceDTO,
  FREE_KEY_CATEGORY_META,
  FREE_KEY_CHARGE_PRESETS,
  FreeKeyCategory,
  PriceComparisonResult,
  QUOTATION_DELIVERY_TERM_PRESETS,
  QUOTATION_DOCUMENT_TYPE_META,
  QUOTATION_PAYMENT_TERM_PRESETS,
  QuotationBankAccount,
  QuotationCurrency,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
  QuotationDiscountType,
  QuotationDocumentType,
  QuotationLayoutOptions,
  QuotationSalesRepOptionDTO,
  SB_BANK_ACCOUNTS,
  SB_DOCUMENT_COMPANY_INFO,
  SB_PRODUCT_CATEGORY_LINKS,
  formatQuotationMoney,
  formatQuotationNumber,
  formatSpacedDimension,
  getCurrencyFullLabel,
} from "@/lib/quotation/quotation-dto";
import { getOptimizedCloudinaryUrl } from "@/lib/utils";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import { QuotationDocumentSelect } from "./QuotationDocumentSelect";

export interface FormalDocumentRowView {
  rowKey: string;
  itemType: "PRODUCT" | "FREE_KEY";
  freeKeyCategory?: FreeKeyCategory | null;
  productId: string | null;
  variantId: string | null;
  selectedFormulaName: string | null;
  productName: string;
  thaiDescription: string;
  brand: string | null;
  category: string | null;
  imageUrl: string | null;
  websiteUrl: string | null;
  formulas: string[];
  availableVariants?: ProductVariantDTO[];
  hsCode: string;
  cartonQty: number | null;
  netWeight: number | null;
  cartonGw: number | null;
  cartonDim: string;
  cbm: number | null;
  // Quantities & totals
  cartons: number; // #CTN (0 means blank / loose units)
  units: number; // Units
  ctnNwTotal: number; // CTN-NW cell
  ctnGwTotal: number; // CTN-GW cell
  cbmTotal: number; // CBM cell
  unitPrice: number;
  lineTotal: number;
  isManualPrice: boolean;
  appliedTierLabel?: string | null;
  // Dual-layer pricing comparison metadata (screen-only helpers)
  activePriceSource?: "EXPORT_STEP" | "COMPANY_PRICE" | "MANUAL";
  exportStepPrice?: number | null;
  savedCompanyPrice?: number | null;
  priceComparison?: PriceComparisonResult | null;
  lastQuoted?: CustomerLastQuotedPriceDTO | null;
}

export interface FormalDocumentContactOption {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
}

export interface FormalDocumentData {
  documentType: QuotationDocumentType;
  documentNumber: string;
  isCustomDocumentNumber?: boolean;
  documentNumberConflict?: string | null;
  documentDate: string; // YYYY-MM-DD or ISO
  termOfDelivery: string;
  shippedFrom: string;
  shippedTo: string;
  preparedBy: string;
  selectedSalesOwnerId?: string | null;
  salesRepOptions?: QuotationSalesRepOptionDTO[];
  customer: QuotationCustomerSnapshot | null;
  customerOptions?: QuotationCustomerOptionDTO[];
  isLoadingCustomers?: boolean;
  selectedContactId?: string | null;
  contactOptions?: FormalDocumentContactOption[];
  isCustomerInfoModifiedFromCrm?: boolean;
  currency: QuotationCurrency;
  countryOfOrigin: string;
  shippingMark: string;
  paymentTerm: string;
  bankAccount: QuotationBankAccount | null;
  remarks: string;
  discountType: QuotationDiscountType;
  discountValue: number;
  discountLabel: string;
  discountAmount: number;
  vatRate: number;
  vatAmount: number;
  linesSum: number;
  subtotalAfterDiscount: number;
  grandTotal: number;
  totalCartons: number;
  totalNetWeight: number;
  totalWeight: number;
  totalCBM: number;
  totalUnits: number;
  importantNotes: string[];
  layoutOptions: QuotationLayoutOptions;
  rows: FormalDocumentRowView[];
  productOverviewsById?: Record<string, ProductOverviewDTO>;
}

export interface FormalDocumentEditHandlers {
  onChangeDocumentType?: (docType: QuotationDocumentType) => void;
  onChangeDocumentNumber?: (val: string) => void;
  onResetAutoDocumentNumber?: () => void;
  onChangeDocumentDate?: (isoDate: string) => void;
  onChangeTermOfDelivery?: (val: string) => void;
  onChangeShippedFrom?: (val: string) => void;
  onChangeShippedTo?: (val: string) => void;
  onSelectSalesOwnerId?: (userId: string) => void;
  onSelectCustomer?: (customer: QuotationCustomerOptionDTO | null) => void;
  onRequestChangeCompany?: () => void;
  onSelectContactId?: (contactId: string | null) => void;
  onResetCustomerFieldsToCrm?: () => void;
  onChangeCustomerField?: (
    field: "address" | "email" | "phone" | "taxId",
    val: string
  ) => void;
  onChangeCountryOfOrigin?: (val: string) => void;
  onChangeShippingMark?: (val: string) => void;
  onChangePaymentTerm?: (val: string) => void;
  onSelectBankAccount?: (bank: QuotationBankAccount) => void;
  onChangeRemarks?: (val: string) => void;
  onChangeDiscount?: (patch: {
    discountType?: QuotationDiscountType;
    discountValue?: number;
    discountLabel?: string;
  }) => void;
  onChangeImportantNote?: (idx: number, val: string) => void;
  onAddImportantNote?: () => void;
  onRemoveImportantNote?: (idx: number) => void;
  // Row handlers
  onEditRowFgProduct?: (
    rowKey: string,
    productId: string | null,
    variantId: string | null
  ) => void;
  onChangeRowText?: (
    rowKey: string,
    field: "productName" | "thaiDescription" | "hsCode" | "cartonDim",
    val: string
  ) => void;
  onChangeFreeKeyCategory?: (rowKey: string, category: FreeKeyCategory) => void;
  onApplyFreeKeyPreset?: (rowKey: string, presetId: string) => void;
  onChangeRowCartons?: (rowKey: string, cartons: number) => void;
  onChangeRowUnits?: (rowKey: string, units: number) => void;
  onChangeRowNetWeight?: (rowKey: string, nw: number | null) => void;
  onChangeRowWeight?: (rowKey: string, gw: number | null) => void;
  onChangeRowCbm?: (rowKey: string, cbm: number | null) => void;
  onChangeRowUnitPrice?: (rowKey: string, price: number) => void;
  onUseExportStepPrice?: (rowKey: string) => void;
  onUseSavedCompanyPrice?: (rowKey: string) => void;
  onApplyLastQuotedPrice?: (rowKey: string) => void;
  onSplitProductRow?: (rowKey: string) => void;
  onOpenFgPicker?: (afterRowKey?: string) => void;
  onInsertFreeKeyRowAfter?: (rowKey: string) => void;
  onReorderRows?: (activeRowKey: string, overRowKey: string) => void;
  onRemoveRow?: (rowKey: string) => void;
  onAddFreeKeyRow?: () => void;
}

interface QuotationFormalDocumentProps {
  data: FormalDocumentData;
  editable?: boolean;
  handlers?: FormalDocumentEditHandlers;
}

const SBGreenBullet = () => (
  <span className="inline-flex items-center justify-center w-2.5 h-2.5 shrink-0 text-[#008C7F] mr-1 mt-[2px]">
    <svg className="w-2 h-2" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="8" cy="8" r="2.8" fill="currentColor" />
    </svg>
  </span>
);

function formatDocumentDateDisplay(raw: string): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function toDateInputValue(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function formatWeight3(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return "";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}

function formatCbm3(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return "";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
}

const inlineFieldClass =
  "bg-transparent border-0 outline-none rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 focus:ring-1 focus:ring-[#008C7F]/40 transition-colors";

const inlineNumericFieldClass =
  "bg-transparent border-0 outline-none rounded px-0.5 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 focus:ring-1 focus:ring-[#008C7F]/40 transition-colors";

/**
 * Dual-mode inline text field:
 * - Screen: borderless inline <input> (click anywhere to edit)
 * - Print: crisp semantic <span> so font size is 100% uniform, long text wraps cleanly,
 *   and empty placeholders never appear on printed PDFs.
 */
function InlinePrintText({
  value,
  editable,
  onChange,
  placeholder,
  textClassName,
  inputClassName = "",
  printFallback = "",
  title,
}: {
  value: string;
  editable: boolean;
  onChange?: (val: string) => void;
  placeholder?: string;
  textClassName: string;
  inputClassName?: string;
  printFallback?: string;
  title?: string;
}) {
  const displayValue = value || printFallback;
  if (!editable || !onChange) {
    return <span className={`${textClassName} break-words`}>{displayValue}</span>;
  }
  return (
    <>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        title={title}
        className={`print-hidden ${inlineFieldClass} ${textClassName} ${inputClassName}`}
      />
      <span className={`hidden print:inline ${textClassName} break-words`}>
        {displayValue}
      </span>
    </>
  );
}

/**
 * Auto-growing multiline inline field for Free-Key title/description, remarks, and notes.
 */
function AutoGrowPrintTextarea({
  value,
  editable,
  onChange,
  placeholder,
  textClassName,
  printBlock = true,
}: {
  value: string;
  editable: boolean;
  onChange?: (val: string) => void;
  placeholder?: string;
  textClassName: string;
  printBlock?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  if (!editable || !onChange) {
    return (
      <div className={`${textClassName} whitespace-pre-line break-words`}>
        {value}
      </div>
    );
  }

  return (
    <>
      <textarea
        ref={ref}
        rows={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`print-hidden ${inlineFieldClass} w-full resize-none overflow-hidden block ${textClassName}`}
      />
      <div
        className={`hidden ${printBlock ? "print:block" : "print:inline"} ${textClassName} whitespace-pre-line break-words`}
      >
        {value}
      </div>
    </>
  );
}

function DocumentProductThumb({
  src,
  websiteUrl,
  showClickBadge,
}: {
  src: string | null;
  websiteUrl: string | null;
  showClickBadge: boolean;
}) {
  const [hasError, setHasError] = useState(false);
  const optimized = getOptimizedCloudinaryUrl(src, 300, "fit");
  const cleanUrl = websiteUrl
    ? websiteUrl.replace(/(?:^|#|\?)gw=\d+(?:\.\d+)?/gi, "").trim()
    : "";
  const hasLink = Boolean(cleanUrl && /^https?:\/\//i.test(cleanUrl));

  const content = (
    <div className="flex flex-col items-center gap-0.5 w-[60px] shrink-0">
      <div className="w-[60px] h-[68px] bg-[#F5F7F7] rounded-md overflow-hidden flex items-center justify-center p-0.5">
        {!optimized || hasError ? (
          <Package className="w-5 h-5 text-slate-400 stroke-[1.25]" />
        ) : (
          <img
            src={optimized}
            alt=""
            className="w-full h-full object-contain"
            loading="eager"
            onError={() => setHasError(true)}
          />
        )}
      </div>
      {showClickBadge && hasLink && (
        <span className="inline-block px-1.5 py-[1px] rounded bg-[#E6F9F7] text-[#006B63] text-[7.5px] font-semibold leading-tight tracking-tight whitespace-nowrap">
          Click Image
        </span>
      )}
    </div>
  );

  if (hasLink) {
    return (
      <a
        href={cleanUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="hover:opacity-85 transition-opacity shrink-0"
        title={cleanUrl}
      >
        {content}
      </a>
    );
  }
  return content;
}

interface SortableDocumentRowProps {
  row: FormalDocumentRowView;
  index: number;
  editable: boolean;
  showPricing: boolean;
  opts: QuotationLayoutOptions;
  handlers?: FormalDocumentEditHandlers;
}

function SortableDocumentRow({
  row,
  index,
  editable,
  showPricing,
  opts,
  handlers,
}: SortableDocumentRowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: row.rowKey,
    disabled: !editable || !handlers?.onReorderRows,
  });

  // Restrict transform strictly to vertical Y axis for smooth, wobble-free table sorting
  const dragStyle: React.CSSProperties = {
    transform: transform
      ? `translate3d(0, ${Math.round(transform.y)}px, 0)`
      : undefined,
    transition: isDragging
      ? undefined
      : transition || "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)",
  };

  const isFreeKey = row.itemType === "FREE_KEY";

  return (
    <tr
      ref={setNodeRef}
      style={dragStyle}
      className={`formal-doc-row group/row border-b border-slate-300/90 align-top transition-colors ${
        isDragging
          ? "relative z-20 bg-[#EBFBF9] outline outline-1 outline-[#00C4B4]"
          : "bg-white hover:bg-[#F9FEFD]"
      }`}
    >
      {/* 1. AUTO RUNNING NUMBER + SMOOTH DRAG HANDLE (Leftmost) */}
      <td className="py-1.5 pr-0.5 text-left tabular-nums text-[9.5px] font-semibold text-black select-none">
        <div className="flex items-center gap-0.5 pt-[1px]">
          {editable && handlers?.onReorderRows && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              className={`print-hidden -ml-2.5 p-0.5 rounded text-slate-400 hover:text-[#00756B] hover:bg-[#E6F9F7] cursor-grab active:cursor-grabbing touch-none transition-opacity ${
                isDragging
                  ? "opacity-100 text-[#00756B]"
                  : "opacity-0 group-hover/row:opacity-100 focus:opacity-100"
              }`}
              title="Drag to reorder row"
              aria-label={`Reorder item ${index + 1}`}
            >
              <GripVertical className="w-3 h-3" />
            </button>
          )}
          <span className="inline-block min-w-[12px] text-[#111827] print:text-black">
            {index + 1}
          </span>
        </div>
      </td>

      {/* 2. PRODUCT DESCRIPTIONS (FG locked to Master Catalog vs Free-Key Title + Description) */}
      <td className="py-1.5 px-1.5 min-w-0 relative">
        {isFreeKey ? (
          <div className="space-y-0.5">
            {editable && (handlers?.onChangeFreeKeyCategory || handlers?.onApplyFreeKeyPreset) && (
              <div className="print-hidden flex items-center gap-1.5 flex-wrap pb-0.5">
                {handlers?.onChangeFreeKeyCategory && (
                  <QuotationDocumentSelect
                    ariaLabel="Free-Key Category"
                    title="Classify custom charge for analytics"
                    align="left"
                    minMenuWidth={170}
                    value={row.freeKeyCategory || "CUSTOM"}
                    options={(
                      ["SHIPPING", "SAMPLE", "FEE", "CUSTOM"] as FreeKeyCategory[]
                    ).map((cat) => ({
                      value: cat,
                      label: FREE_KEY_CATEGORY_META[cat].shortLabel,
                      sublabel: FREE_KEY_CATEGORY_META[cat].label,
                    }))}
                    onChange={(val) =>
                      handlers.onChangeFreeKeyCategory?.(
                        row.rowKey,
                        val as FreeKeyCategory
                      )
                    }
                    triggerClassName="text-[8px] font-semibold bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-full px-2 py-[1px]"
                    chevronClassName="w-2.5 h-2.5 text-amber-700"
                  />
                )}
                {handlers?.onApplyFreeKeyPreset && (
                  <QuotationDocumentSelect
                    ariaLabel="Apply Free-Key Charge Preset"
                    title="Fill title, description & category from preset"
                    align="left"
                    minMenuWidth={250}
                    value=""
                    options={FREE_KEY_CHARGE_PRESETS.map((preset) => ({
                      value: preset.id,
                      label: preset.title,
                      sublabel: `${FREE_KEY_CATEGORY_META[preset.category].shortLabel} · ${preset.description}`,
                    }))}
                    onChange={(presetId) => {
                      if (presetId) {
                        handlers.onApplyFreeKeyPreset?.(row.rowKey, presetId);
                      }
                    }}
                    renderTriggerLabel={() => "Preset charge"}
                    triggerClassName="text-[8px] font-semibold bg-slate-100 text-slate-600 hover:bg-[#E6F9F7] hover:text-[#006B63] rounded-full px-2 py-[1px]"
                    chevronClassName="w-2.5 h-2.5 text-slate-500"
                  />
                )}
              </div>
            )}
            <div className="flex items-start justify-between gap-1.5">
              <div className="flex-1 min-w-0">
                <AutoGrowPrintTextarea
                  value={row.productName}
                  editable={Boolean(editable && handlers?.onChangeRowText)}
                  onChange={(val) =>
                    handlers?.onChangeRowText?.(row.rowKey, "productName", val)
                  }
                  placeholder="Title (e.g. Transportation Charge, Sample Fee)..."
                  textClassName="text-[10.5px] font-semibold text-black leading-snug placeholder:text-slate-400 placeholder:font-normal"
                />
              </div>

              {/* Hover Circular Actions: Green + (FG), Amber + (Free-Key), Red - (Delete) */}
              {editable && (
                <div className="print-hidden opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 flex items-center gap-1 shrink-0 transition-opacity duration-150 pt-0.5">
                  {handlers?.onOpenFgPicker && (
                    <button
                      type="button"
                      onClick={() => handlers.onOpenFgPicker?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-[#E6F9F7] text-[#00756B] hover:bg-[#00C4B4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Add FG row"
                      aria-label="Add FG row"
                    >
                      <Plus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                  {handlers?.onInsertFreeKeyRowAfter && (
                    <button
                      type="button"
                      onClick={() => handlers.onInsertFreeKeyRowAfter?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-amber-100 text-amber-700 hover:bg-amber-500 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Add Free-Key row"
                      aria-label="Add Free-Key row"
                    >
                      <Plus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                  {handlers?.onRemoveRow && (
                    <button
                      type="button"
                      onClick={() => handlers.onRemoveRow?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Delete row"
                      aria-label="Delete row"
                    >
                      <Minus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Free-Key Description Field */}
            {(row.thaiDescription || editable) && (
              <div className={!row.thaiDescription ? "print-hidden" : ""}>
                <AutoGrowPrintTextarea
                  value={row.thaiDescription}
                  editable={Boolean(editable && handlers?.onChangeRowText)}
                  onChange={(val) =>
                    handlers?.onChangeRowText?.(row.rowKey, "thaiDescription", val)
                  }
                  placeholder="Description (optional details for this custom item)..."
                  textClassName="text-[8.5px] text-[#1F2937] print:text-black leading-[1.32] placeholder:text-slate-400"
                />
              </div>
            )}
          </div>
        ) : (
          /* FG PRODUCT ROW — Click Product Name to open 2-Column FG Product & Formulation Picker */
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-1.5">
              <div className="flex-1 min-w-0">
                {editable && handlers?.onEditRowFgProduct ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        handlers.onEditRowFgProduct?.(
                          row.rowKey,
                          row.productId,
                          row.variantId
                        )
                      }
                      title="Click to change FG product or formulation"
                      className="print-hidden text-left text-[10.5px] font-bold text-black leading-snug break-words rounded px-1 -mx-1 hover:bg-[#00C4B4]/12 hover:text-[#006B63] transition-colors cursor-pointer"
                    >
                      {row.productName}
                    </button>
                    <div className="hidden print:block text-[10.5px] font-bold text-black leading-snug break-words">
                      {row.productName}
                    </div>
                  </>
                ) : (
                  <div className="text-[10.5px] font-bold text-black leading-snug break-words">
                    {row.productName}
                  </div>
                )}
              </div>

              {/* Hover Circular Actions: Green + (FG), Amber + (Free-Key), Duplicate, Red - (Delete) */}
              {editable && (
                <div className="print-hidden opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 flex items-center gap-1 shrink-0 transition-opacity duration-150 pt-0.5">
                  {handlers?.onOpenFgPicker && (
                    <button
                      type="button"
                      onClick={() => handlers.onOpenFgPicker?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-[#E6F9F7] text-[#00756B] hover:bg-[#00C4B4] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Add FG row"
                      aria-label="Add FG row"
                    >
                      <Plus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                  {handlers?.onInsertFreeKeyRowAfter && (
                    <button
                      type="button"
                      onClick={() => handlers.onInsertFreeKeyRowAfter?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-amber-100 text-amber-700 hover:bg-amber-500 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Add Free-Key row"
                      aria-label="Add Free-Key row"
                    >
                      <Plus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                  {handlers?.onSplitProductRow && (
                    <button
                      type="button"
                      onClick={() => handlers.onSplitProductRow?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 hover:bg-[#00756B] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Duplicate FG row"
                      aria-label="Duplicate FG row"
                    >
                      <CopyPlus className="w-2.5 h-2.5" />
                    </button>
                  )}
                  {handlers?.onRemoveRow && (
                    <button
                      type="button"
                      onClick={() => handlers.onRemoveRow?.(row.rowKey)}
                      className="w-5 h-5 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      title="Delete row"
                      aria-label="Delete row"
                    >
                      <Minus className="w-3 h-3 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Compact Thumbnail + High-Contrast Spec Bullets */}
            <div className="flex items-start gap-2 pl-0.5">
              {opts.showImage && (
                <DocumentProductThumb
                  src={row.imageUrl}
                  websiteUrl={row.websiteUrl}
                  showClickBadge={opts.showClickImageLink}
                />
              )}

              <div className="flex-1 min-w-0 text-[8.5px] leading-[1.32] text-[#1F2937] print:text-black space-y-[1px]">
                {opts.showFormulas &&
                  !row.selectedFormulaName &&
                  row.formulas.length > 0 && (
                    <div className="flex items-start">
                      <SBGreenBullet />
                      <span>
                        <span className="font-semibold text-black">
                          Formulas ({row.formulas.length}):
                        </span>{" "}
                        <span>{row.formulas.join(", ")}</span>
                      </span>
                    </div>
                  )}

                {opts.showThaiDescription && row.thaiDescription && (
                  <div className="flex items-start">
                    <SBGreenBullet />
                    <span>
                      <span className="font-medium text-black">Thai-Description:</span>{" "}
                      <span>{row.thaiDescription}</span>
                    </span>
                  </div>
                )}

                {opts.showHsCode && row.hsCode && (
                  <div className="flex items-start">
                    <SBGreenBullet />
                    <span className="tabular-nums">
                      <span className="font-medium text-black">HS.Code:</span>{" "}
                      <span>{row.hsCode}</span>
                    </span>
                  </div>
                )}

                {opts.showCartonQuantity && row.cartonQty && (
                  <div className="flex items-start">
                    <SBGreenBullet />
                    <span>
                      <span className="font-medium text-black">Carton Quantity:</span>{" "}
                      {row.cartonQty} Units
                    </span>
                  </div>
                )}

                {opts.showProductNetWeight &&
                  row.netWeight !== null &&
                  row.netWeight > 0 && (
                    <div className="flex items-start">
                      <SBGreenBullet />
                      <span>
                        <span className="font-medium text-black">Product Net Weight:</span>{" "}
                        {formatWeight3(row.netWeight)} KG
                      </span>
                    </div>
                  )}

                {opts.showCartonGrossWeight &&
                  row.cartonGw !== null &&
                  row.cartonGw > 0 && (
                    <div className="flex items-start">
                      <SBGreenBullet />
                      <span>
                        <span className="font-medium text-black">Carton Gross Weight:</span>{" "}
                        {formatWeight3(row.cartonGw)} KG
                      </span>
                    </div>
                  )}

                {opts.showCartonDimension && row.cartonDim && (
                  <div className="flex items-start">
                    <SBGreenBullet />
                    <span>
                      <span className="font-medium text-black">Carton Dimension:</span>{" "}
                      {formatSpacedDimension(row.cartonDim)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </td>

      {/* 3. #CTN (Right of Product Descriptions — Bold & Crisp, Sized for 4-5 digits) */}
      <td className="py-1.5 px-1 text-center tabular-nums text-black">
        {editable && handlers?.onChangeRowCartons ? (
          <>
            <input
              type="number"
              min={0}
              step={1}
              value={row.cartons > 0 ? row.cartons : ""}
              placeholder="—"
              onChange={(e) =>
                handlers.onChangeRowCartons?.(
                  row.rowKey,
                  Math.max(0, parseInt(e.target.value, 10) || 0)
                )
              }
              className={`print-hidden ${inlineNumericFieldClass} w-full text-center text-[10.5px] font-extrabold text-black placeholder:text-slate-300 placeholder:font-normal tabular-nums leading-tight`}
              title="Enter cartons (#CTN) to auto-calc Units, NW, GW & CBM"
            />
            <span className="hidden print:inline text-[10.5px] font-extrabold text-black tabular-nums leading-tight">
              {row.cartons > 0 ? row.cartons.toLocaleString("en-US") : ""}
            </span>
          </>
        ) : (
          <span className="text-[10.5px] font-extrabold text-black tabular-nums leading-tight">
            {row.cartons > 0 ? row.cartons.toLocaleString("en-US") : ""}
          </span>
        )}
      </td>

      {/* 4. CTN-NW (Left of CTN-GW — Compact 8.5px so 2000+ cartons never collide) */}
      <td className="py-1.5 px-1.5 text-right tabular-nums text-[8.5px] text-[#111827] print:text-black whitespace-nowrap">
        {editable && handlers?.onChangeRowNetWeight ? (
          <>
            <input
              type="number"
              min={0}
              step="0.01"
              value={row.ctnNwTotal > 0 ? Number(row.ctnNwTotal.toFixed(3)) : ""}
              placeholder=""
              onChange={(e) => {
                const v = e.target.value.trim();
                handlers.onChangeRowNetWeight?.(
                  row.rowKey,
                  v === "" ? null : Math.max(0, parseFloat(v) || 0)
                );
              }}
              className={`print-hidden ${inlineNumericFieldClass} w-full text-right text-[8.5px] text-[#111827] tabular-nums`}
              title="Carton net weight total (auto from #CTN × pcs/ctn × net weight, or click to override)"
            />
            <span className="hidden print:inline text-[8.5px] text-black tabular-nums">
              {row.ctnNwTotal > 0 ? formatWeight3(row.ctnNwTotal) : ""}
            </span>
          </>
        ) : (
          <span>{row.ctnNwTotal > 0 ? formatWeight3(row.ctnNwTotal) : ""}</span>
        )}
      </td>

      {/* 5. CTN-GW */}
      <td className="py-1.5 px-1.5 text-right tabular-nums text-[8.5px] text-[#111827] print:text-black whitespace-nowrap">
        {editable && handlers?.onChangeRowWeight ? (
          <>
            <input
              type="number"
              min={0}
              step="0.01"
              value={row.ctnGwTotal > 0 ? Number(row.ctnGwTotal.toFixed(3)) : ""}
              placeholder=""
              onChange={(e) => {
                const v = e.target.value.trim();
                handlers.onChangeRowWeight?.(
                  row.rowKey,
                  v === "" ? null : Math.max(0, parseFloat(v) || 0)
                );
              }}
              className={`print-hidden ${inlineNumericFieldClass} w-full text-right text-[8.5px] text-[#111827] tabular-nums`}
              title="Carton gross weight total (auto from #CTN, or click to override)"
            />
            <span className="hidden print:inline text-[8.5px] text-black tabular-nums">
              {row.ctnGwTotal > 0 ? formatWeight3(row.ctnGwTotal) : ""}
            </span>
          </>
        ) : (
          <span>{row.ctnGwTotal > 0 ? formatWeight3(row.ctnGwTotal) : ""}</span>
        )}
      </td>

      {/* 6. CBM */}
      <td className="py-1.5 px-1.5 text-right tabular-nums text-[8.5px] text-[#111827] print:text-black whitespace-nowrap">
        {editable && handlers?.onChangeRowCbm ? (
          <>
            <input
              type="number"
              min={0}
              step="0.001"
              value={row.cbmTotal > 0 ? Number(row.cbmTotal.toFixed(3)) : ""}
              placeholder=""
              onChange={(e) => {
                const v = e.target.value.trim();
                handlers.onChangeRowCbm?.(
                  row.rowKey,
                  v === "" ? null : Math.max(0, parseFloat(v) || 0)
                );
              }}
              className={`print-hidden ${inlineNumericFieldClass} w-full text-right text-[8.5px] text-[#111827] tabular-nums`}
              title="CBM total (auto from #CTN, or click to override)"
            />
            <span className="hidden print:inline text-[8.5px] text-black tabular-nums">
              {row.cbmTotal > 0 ? formatCbm3(row.cbmTotal) : ""}
            </span>
          </>
        ) : (
          <span>{row.cbmTotal > 0 ? formatCbm3(row.cbmTotal) : ""}</span>
        )}
      </td>

      {/* 7. Units */}
      <td className="py-1.5 px-1.5 text-right tabular-nums text-[9px] font-medium text-black whitespace-nowrap">
        {editable && handlers?.onChangeRowUnits ? (
          <>
            <input
              type="number"
              min={0}
              step={1}
              value={row.units > 0 ? row.units : ""}
              placeholder="0"
              onChange={(e) =>
                handlers.onChangeRowUnits?.(
                  row.rowKey,
                  Math.max(0, parseInt(e.target.value, 10) || 0)
                )
              }
              className={`print-hidden ${inlineNumericFieldClass} w-full text-right text-[9px] font-medium text-black placeholder:text-slate-300 tabular-nums`}
              title="Units (auto when #CTN is entered, or type direct units for samples / free-key)"
            />
            <span className="hidden print:inline text-[9px] font-medium text-black tabular-nums">
              {row.units > 0 ? row.units.toLocaleString("en-US") : ""}
            </span>
          </>
        ) : (
          <span>{row.units > 0 ? row.units.toLocaleString("en-US") : ""}</span>
        )}
      </td>

      {/* 8 & 9. Unit Price & Total */}
      {showPricing && (
        <>
          <td className="py-1.5 px-1.5 text-right tabular-nums text-[9px] font-medium text-black whitespace-nowrap">
            {editable && handlers?.onChangeRowUnitPrice ? (
              <div className="flex flex-col items-end">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={row.unitPrice > 0 ? row.unitPrice : ""}
                  placeholder="0"
                  onChange={(e) =>
                    handlers.onChangeRowUnitPrice?.(
                      row.rowKey,
                      Math.max(0, parseFloat(e.target.value) || 0)
                    )
                  }
                  className={`print-hidden ${inlineNumericFieldClass} w-full text-right text-[9px] font-medium text-black placeholder:text-slate-300 tabular-nums`}
                  title="Click to edit unit price"
                />
                <span className="hidden print:inline text-[9px] font-medium text-black tabular-nums">
                  {row.unitPrice > 0 ? formatQuotationNumber(row.unitPrice, 2) : "0"}
                </span>
                {row.appliedTierLabel && (
                  <span className="print-hidden text-[7.5px] font-semibold text-[#00756B]">
                    {row.appliedTierLabel}
                  </span>
                )}
                {!isFreeKey &&
                  row.activePriceSource === "COMPANY_PRICE" &&
                  row.priceComparison?.isSavedHigherThanExport &&
                  row.exportStepPrice &&
                  handlers?.onUseExportStepPrice && (
                    <button
                      type="button"
                      onClick={() => handlers.onUseExportStepPrice?.(row.rowKey)}
                      title={`Saved CompanyPrice (${formatQuotationNumber(row.savedCompanyPrice || 0, 2)}) is +${row.priceComparison.percentDiff}% higher than Export + Step Price (${formatQuotationNumber(row.exportStepPrice, 2)}). Click to switch this row to Export + Step Price without deleting CompanyPrice.`}
                      className="print-hidden mt-0.5 px-1 py-[1px] rounded bg-amber-100 hover:bg-amber-200 text-amber-800 text-[7px] font-bold leading-tight whitespace-nowrap cursor-pointer transition-colors"
                    >
                      &gt;Exp {formatQuotationNumber(row.exportStepPrice, 2)}
                    </button>
                  )}
                {!isFreeKey &&
                  row.activePriceSource === "COMPANY_PRICE" &&
                  !row.priceComparison?.isSavedHigherThanExport && (
                    <span className="print-hidden text-[7px] font-semibold text-[#00756B]">
                      Saved
                    </span>
                  )}
                {!isFreeKey &&
                  row.activePriceSource !== "COMPANY_PRICE" &&
                  row.savedCompanyPrice &&
                  row.savedCompanyPrice > 0 &&
                  handlers?.onUseSavedCompanyPrice && (
                    <button
                      type="button"
                      onClick={() => handlers.onUseSavedCompanyPrice?.(row.rowKey)}
                      title={
                        row.priceComparison?.isSavedHigherThanExport
                          ? `Saved CompanyPrice (${formatQuotationNumber(row.savedCompanyPrice, 2)}) is +${row.priceComparison.percentDiff}% higher than Export + Step. Click to apply Saved Price.`
                          : `Saved Customer Price (${formatQuotationNumber(row.savedCompanyPrice, 2)}). Click to apply.`
                      }
                      className={`print-hidden text-[7px] font-medium leading-tight whitespace-nowrap cursor-pointer hover:underline ${
                        row.priceComparison?.isSavedHigherThanExport
                          ? "text-amber-700"
                          : "text-slate-500 hover:text-[#00756B]"
                      }`}
                    >
                      Saved {formatQuotationNumber(row.savedCompanyPrice, 2)}
                    </button>
                  )}
                {!isFreeKey && row.lastQuoted && handlers?.onApplyLastQuotedPrice && (
                  <button
                    type="button"
                    onClick={() => handlers.onApplyLastQuotedPrice?.(row.rowKey)}
                    title={`Last quoted ${formatQuotationMoney(row.lastQuoted.unitPrice, row.lastQuoted.currency, 2)} on ${row.lastQuoted.quoteNumber} (${formatDocumentDateDisplay(row.lastQuoted.documentDate)}). Click to apply.`}
                    className="print-hidden text-[7px] font-medium text-sky-700 hover:text-sky-900 hover:underline leading-tight whitespace-nowrap cursor-pointer"
                  >
                    Last {formatQuotationMoney(row.lastQuoted.unitPrice, row.lastQuoted.currency, 2)}
                  </button>
                )}
              </div>
            ) : (
              <span>
                {row.unitPrice > 0 ? formatQuotationNumber(row.unitPrice, 2) : "0"}
              </span>
            )}
          </td>

          <td className="py-1.5 pl-1.5 text-right tabular-nums text-[9.5px] font-bold text-black whitespace-nowrap">
            {row.lineTotal > 0 ? formatQuotationNumber(row.lineTotal, 2) : "0"}
          </td>
        </>
      )}
    </tr>
  );
}

export function QuotationFormalDocument({
  data,
  editable = false,
  handlers,
}: QuotationFormalDocumentProps) {
  const dndId = useId();
  const opts = data.layoutOptions;
  const docMeta =
    QUOTATION_DOCUMENT_TYPE_META[data.documentType] ||
    QUOTATION_DOCUMENT_TYPE_META.QUOTATION;
  const showPricing = opts.showPricingColumns;
  const currencyLabel = getCurrencyFullLabel(data.currency);

  const discountLabelText =
    data.discountLabel?.trim() ||
    (data.discountType === "PERCENT"
      ? `DISCOUNT ${data.discountValue}%`
      : "DISCOUNT");

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const rowIds = useMemo(() => data.rows.map((r) => r.rowKey), [data.rows]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    handlers?.onReorderRows?.(String(active.id), String(over.id));
  };

  return (
    <div
      id="formal-quotation-sheet"
      className="formal-quotation-sheet w-full max-w-[820px] bg-white text-black rounded-xl px-6 py-4 sm:px-7 sm:py-5 space-y-3 font-sans"
    >
      {/* ===================== SECTION 1: TOP CORPORATE HEADER ===================== */}
      {opts.showDocHeader && (
        <header className="sb-header print-report-header shrink-0 flex items-start justify-between gap-4 pb-0.5">
          {/* Left: Official Vector Logo (sbinterlab logo.svg) */}
          <div className="flex items-center shrink-0 pt-0.5">
            <img
              src={SB_DOCUMENT_COMPANY_INFO.logoPath}
              alt="SB Interlab"
              className="h-8 sm:h-9 w-auto object-contain shrink-0"
              loading="eager"
            />
          </div>

          {/* Right: Official 9/5 Moo 6 Corporate Information (Crisp Dark Ink) */}
          <div className="text-right leading-[1.3]">
            <div className="text-[15px] tracking-tight leading-tight">
              <span className="font-bold text-[#00756B]">
                {SB_DOCUMENT_COMPANY_INFO.brandPrefix}
              </span>
              <span className="font-medium text-[#1F2937] print:text-black">
                {SB_DOCUMENT_COMPANY_INFO.brandSuffix}
              </span>
            </div>
            <div className="text-[8.5px] text-[#1F2937] print:text-black mt-0.5">
              {SB_DOCUMENT_COMPANY_INFO.address}
            </div>
            <div className="text-[8.5px] text-[#1F2937] print:text-black">
              {SB_DOCUMENT_COMPANY_INFO.emails}
            </div>
            <div className="text-[8.5px] text-[#1F2937] print:text-black">
              Tax ID: {SB_DOCUMENT_COMPANY_INFO.taxId} &nbsp;Tel:{" "}
              {SB_DOCUMENT_COMPANY_INFO.tel}
            </div>
          </div>
        </header>
      )}

      {/* ===================== SECTION 2: CENTERED DOCUMENT TITLE ===================== */}
      <div className="text-center">
        {editable && handlers?.onChangeDocumentType ? (
          <>
            <div className="print-hidden inline-flex items-center justify-center">
              <QuotationDocumentSelect
                ariaLabel="Document Type"
                title="Click to switch document type"
                align="center"
                minMenuWidth={210}
                value={data.documentType}
                options={[
                  { value: "QUOTATION", label: "QUOTATION", sublabel: "Prefix QT" },
                  {
                    value: "PROFORMA_INVOICE",
                    label: "PROFORMA INVOICE",
                    sublabel: "Prefix PI",
                  },
                  { value: "INVOICE", label: "INVOICE", sublabel: "Prefix INV" },
                  {
                    value: "PACKING_LIST",
                    label: "PACKING LIST",
                    sublabel: "Prefix PL · Hides prices",
                  },
                ]}
                onChange={(val) =>
                  handlers.onChangeDocumentType?.(val as QuotationDocumentType)
                }
                triggerClassName="text-[20px] font-normal tracking-[0.14em] uppercase text-black px-3.5 py-0.5 rounded-lg hover:bg-[#00C4B4]/10 leading-tight"
                chevronClassName="w-4 h-4 text-slate-400"
              />
            </div>
            <h1 className="hidden print:block text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
              {docMeta.title}
            </h1>
          </>
        ) : (
          <h1 className="text-[20px] font-normal tracking-[0.14em] uppercase text-black leading-tight">
            {docMeta.title}
          </h1>
        )}
      </div>

      {/* ===================== SECTION 3: CUSTOMER & DOCUMENT METADATA ===================== */}
      <div className="grid grid-cols-12 gap-5 text-[9.5px] leading-[1.35]">
        {/* Left: CUSTOMER INFORMATION */}
        <div className="col-span-7 min-w-0 space-y-[2px]">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
              CUSTOMER INFORMATION
            </div>
            {editable &&
              data.isCustomerInfoModifiedFromCrm &&
              handlers?.onResetCustomerFieldsToCrm && (
                <button
                  type="button"
                  onClick={handlers.onResetCustomerFieldsToCrm}
                  title="Address, email, phone, or Tax ID differs from CRM Account master record. Click to restore CRM values."
                  className="print-hidden inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 text-[8px] font-semibold cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Modified from CRM · Reset</span>
                </button>
              )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Customer:</span>
            {editable && data.customer && handlers?.onSelectContactId ? (
              (data.contactOptions || []).length > 0 ? (
                <>
                  <div className="print-hidden flex-1 min-w-0">
                    <QuotationDocumentSelect
                      ariaLabel="Select customer contact"
                      title="Select contact person from CRM Account"
                      align="left"
                      minMenuWidth={220}
                      value={data.selectedContactId || ""}
                      options={[
                        {
                          value: "",
                          label: data.customer.companyName,
                          sublabel: "General / Account Default",
                        },
                        ...(data.contactOptions || []).map((ct) => ({
                          value: ct.id,
                          label: ct.name,
                          sublabel: [ct.role, ct.email].filter(Boolean).join(" · ") || undefined,
                        })),
                      ]}
                      onChange={(val) =>
                        handlers.onSelectContactId?.(val || null)
                      }
                      renderTriggerLabel={() =>
                        data.customer?.contactName || data.customer?.companyName || ""
                      }
                      triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] max-w-full`}
                      chevronClassName="w-2.5 h-2.5 text-slate-400"
                    />
                  </div>
                  <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black break-words">
                    {data.customer.contactName || data.customer.companyName}
                  </span>
                </>
              ) : (
                <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black break-words">
                  {data.customer.contactName || data.customer.companyName}
                </span>
              )
            ) : editable && !data.customer && handlers?.onRequestChangeCompany ? (
              <button
                type="button"
                onClick={handlers.onRequestChangeCompany}
                className="print-hidden text-left text-[9.5px] leading-[1.35] text-slate-400 hover:text-[#00756B] rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 transition-colors cursor-pointer"
              >
                Select CRM account first...
              </button>
            ) : (
              <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black break-words">
                {data.customer?.contactName || data.customer?.companyName || ""}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Company:</span>
            {editable && handlers?.onSelectCustomer ? (
              <>
                <div className="print-hidden min-w-0 flex-1">
                  <QuotationDocumentSelect
                    ariaLabel="Company Account"
                    searchable
                    searchPlaceholder="Search CRM company account..."
                    emptyText={
                      data.isLoadingCustomers
                        ? "Loading accounts..."
                        : "No matching company account"
                    }
                    minMenuWidth={280}
                    value={data.customer?.companyId || ""}
                    options={(data.customerOptions || []).map((c) => {
                      const label = c.displayName || c.name;
                      const parts: string[] = [];
                      if (c.country) parts.push(c.country);
                      if (c.quoteCount > 0) {
                        parts.push(
                          `${c.quoteCount} past ${c.quoteCount === 1 ? "quote" : "quotes"}`
                        );
                      }
                      return {
                        value: c.id,
                        label,
                        sublabel: parts.join(" · ") || undefined,
                      };
                    })}
                    onChange={(val) => {
                      const found =
                        (data.customerOptions || []).find((c) => c.id === val) || null;
                      handlers.onSelectCustomer?.(found);
                    }}
                    renderTriggerLabel={() => (
                      <span
                        className={
                          data.customer?.companyName
                            ? "text-[#111827] font-medium"
                            : "text-amber-700 font-semibold"
                        }
                      >
                        {data.customer?.companyName ||
                          (data.isLoadingCustomers
                            ? "Loading accounts..."
                            : "Select CRM Account...")}
                      </span>
                    )}
                    triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] max-w-full`}
                    chevronClassName="w-2.5 h-2.5 text-[#00756B]"
                  />
                </div>
                <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black break-words">
                  {data.customer?.companyName || ""}
                </span>
              </>
            ) : editable && handlers?.onRequestChangeCompany ? (
              <>
                <button
                  type="button"
                  onClick={handlers.onRequestChangeCompany}
                  title="Locked to CRM Account — click to change customer account"
                  className="print-hidden group/comp inline-flex items-center gap-1 text-left text-[9.5px] leading-[1.35] rounded px-1 -mx-1 hover:bg-[#00C4B4]/12 transition-colors cursor-pointer min-w-0"
                >
                  <span
                    className={
                      data.customer?.companyName
                        ? "text-[#111827] font-medium truncate"
                        : "text-amber-700 font-semibold"
                    }
                  >
                    {data.customer?.companyName || "Select CRM Account..."}
                  </span>
                  <Building2 className="w-2.5 h-2.5 text-[#00756B] opacity-60 group-hover/comp:opacity-100 shrink-0" />
                </button>
                <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black break-words">
                  {data.customer?.companyName || ""}
                </span>
              </>
            ) : (
              <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black break-words">
                {data.customer?.companyName || ""}
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Address:</span>
            <InlinePrintText
              value={data.customer?.address || ""}
              editable={Boolean(editable && handlers?.onChangeCustomerField)}
              onChange={(val) =>
                handlers?.onChangeCustomerField?.("address", val)
              }
              placeholder="Customer address..."
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              inputClassName="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Email:</span>
            <InlinePrintText
              value={data.customer?.email || ""}
              editable={Boolean(editable && handlers?.onChangeCustomerField)}
              onChange={(val) => handlers?.onChangeCustomerField?.("email", val)}
              placeholder="email@company.com"
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              inputClassName="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Phone:</span>
            <InlinePrintText
              value={data.customer?.phone || ""}
              editable={Boolean(editable && handlers?.onChangeCustomerField)}
              onChange={(val) => handlers?.onChangeCustomerField?.("phone", val)}
              placeholder="+66..."
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              inputClassName="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Tax ID:</span>
            <InlinePrintText
              value={data.customer?.taxId || ""}
              editable={Boolean(editable && handlers?.onChangeCustomerField)}
              onChange={(val) => handlers?.onChangeCustomerField?.("taxId", val)}
              placeholder="Tax ID (optional)"
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              inputClassName="flex-1 min-w-0"
            />
          </div>
        </div>

        {/* Right: DOCUMENT INFORMATION */}
        <div className="col-span-5 min-w-0 space-y-[2px]">
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B] mb-0.5">
            DOCUMENT INFORMATION
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Document No:</span>
            {editable && handlers?.onChangeDocumentNumber ? (
              <div className="flex items-center gap-1 flex-1 min-w-0">
                <input
                  type="text"
                  value={data.documentNumber}
                  onChange={(e) => handlers.onChangeDocumentNumber?.(e.target.value)}
                  placeholder="Auto"
                  className={`print-hidden ${inlineFieldClass} w-full min-w-0 font-mono text-[9.5px] leading-[1.35] font-bold ${
                    data.documentNumberConflict ? "text-red-600" : "text-black"
                  }`}
                />
                <span className="hidden print:inline font-mono text-[9.5px] leading-[1.35] font-bold text-black">
                  {data.documentNumber}
                </span>
                {data.isCustomDocumentNumber && handlers?.onResetAutoDocumentNumber && (
                  <button
                    type="button"
                    onClick={handlers.onResetAutoDocumentNumber}
                    className="print-hidden shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#E6F9F7] text-[#006B63] text-[8.5px] font-bold hover:bg-[#00C4B4]/25 cursor-pointer"
                    title="Reset to automatic sequential number"
                  >
                    <RotateCcw className="w-2.5 h-2.5" />
                    Auto
                  </button>
                )}
              </div>
            ) : (
              <span className="text-black font-mono text-[9.5px] font-bold">
                {data.documentNumber}
              </span>
            )}
          </div>
          {editable && data.documentNumberConflict && (
            <div className="print-hidden flex items-center gap-1 text-[8.5px] text-red-600 font-medium">
              <AlertCircle className="w-3 h-3 shrink-0" />
              <span>{data.documentNumberConflict}</span>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Document Date:</span>
            {editable && handlers?.onChangeDocumentDate ? (
              <>
                <div className="print-hidden">
                  <CalendarDatePicker
                    ariaLabel="Document Date"
                    allowClear={false}
                    value={toDateInputValue(data.documentDate)}
                    displayText={formatDocumentDateDisplay(data.documentDate)}
                    onChange={(val) => {
                      if (val) handlers.onChangeDocumentDate?.(val);
                    }}
                    triggerClassName={`${inlineFieldClass} inline-flex items-center gap-1.5 text-[#111827] text-[9.5px] leading-[1.35] cursor-pointer`}
                    iconClassName="w-3 h-3 text-[#00756B] shrink-0"
                  />
                </div>
                <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black">
                  {formatDocumentDateDisplay(data.documentDate)}
                </span>
              </>
            ) : (
              <span className="text-black">
                {formatDocumentDateDisplay(data.documentDate)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Term of Delivery:</span>
            {editable && handlers?.onChangeTermOfDelivery ? (
              <>
                <div className="print-hidden min-w-0 flex-1">
                  <QuotationDocumentSelect
                    ariaLabel="Term of Delivery"
                    minMenuWidth={200}
                    value={data.termOfDelivery}
                    options={[
                      ...QUOTATION_DELIVERY_TERM_PRESETS.map((term) => ({
                        value: term,
                        label: term,
                      })),
                      ...(data.termOfDelivery &&
                      !QUOTATION_DELIVERY_TERM_PRESETS.includes(
                        data.termOfDelivery as (typeof QUOTATION_DELIVERY_TERM_PRESETS)[number]
                      )
                        ? [{ value: data.termOfDelivery, label: data.termOfDelivery }]
                        : []),
                    ]}
                    onChange={(val) => handlers.onChangeTermOfDelivery?.(val)}
                    renderTriggerLabel={() => (
                      <span className="text-[#111827]">
                        {data.termOfDelivery || "FACTORY EX-WORK"}
                      </span>
                    )}
                    triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] max-w-full`}
                    chevronClassName="w-2.5 h-2.5 text-slate-400"
                  />
                </div>
                <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black">
                  {data.termOfDelivery}
                </span>
              </>
            ) : (
              <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black">
                {data.termOfDelivery}
              </span>
            )}
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Shipped From:</span>
            <InlinePrintText
              value={data.shippedFrom}
              editable={Boolean(editable && handlers?.onChangeShippedFrom)}
              onChange={(val) => handlers?.onChangeShippedFrom?.(val)}
              placeholder="Bangkok, Thailand"
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black"
              inputClassName="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-baseline gap-1.5">
            <span className="font-bold text-black shrink-0">Shipped To:</span>
            <InlinePrintText
              value={data.shippedTo}
              editable={Boolean(editable && handlers?.onChangeShippedTo)}
              onChange={(val) => handlers?.onChangeShippedTo?.(val)}
              placeholder="Destination port / country..."
              textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              inputClassName="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-bold text-black shrink-0">Prepared By:</span>
            {editable &&
            handlers?.onSelectSalesOwnerId &&
            (data.salesRepOptions || []).length > 0 ? (
              <>
                <div className="print-hidden flex-1 min-w-0">
                  <QuotationDocumentSelect
                    ariaLabel="Prepared By (Sales Export)"
                    title="Select Sales Export owner"
                    align="right"
                    minMenuWidth={200}
                    value={data.selectedSalesOwnerId || ""}
                    options={(data.salesRepOptions || []).map((rep) => ({
                      value: rep.id,
                      label: rep.name,
                      sublabel: rep.departmentName || rep.email || undefined,
                    }))}
                    onChange={(val) => {
                      if (val) handlers.onSelectSalesOwnerId?.(val);
                    }}
                    renderTriggerLabel={() => data.preparedBy || "Select Sales Export..."}
                    triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] uppercase max-w-full`}
                    chevronClassName="w-2.5 h-2.5 text-slate-400"
                  />
                </div>
                <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black uppercase break-words">
                  {data.preparedBy}
                </span>
              </>
            ) : (
              <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black uppercase break-words">
                {data.preparedBy}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ===================== SECTION 4 & 5: COMPACT SORTABLE LINE-ITEMS TABLE ===================== */}
      <div>
        <DndContext
          id={dndId}
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <table className="w-full table-fixed border-collapse text-[9.5px]">
            <thead>
              <tr className="border-t-[1.5px] border-[#00756B] border-b border-slate-400 text-black font-bold text-[8.5px]">
                <th className="py-1.5 pr-0.5 text-left w-[3%] whitespace-nowrap">
                  No.
                </th>
                <th
                  className={`py-1.5 px-1.5 text-left text-[9px] ${
                    showPricing ? "w-[39%]" : "w-[57%]"
                  }`}
                >
                  Product Descriptions
                </th>
                <th className="py-1.5 px-1 text-center w-[6.5%] whitespace-nowrap text-[#00756B]">
                  #CTN
                </th>
                <th className="py-1.5 px-1.5 text-right w-[9.5%] whitespace-nowrap">
                  CTN-NW
                </th>
                <th className="py-1.5 px-1.5 text-right w-[9.5%] whitespace-nowrap">
                  CTN-GW
                </th>
                <th className="py-1.5 px-1.5 text-right w-[7%] whitespace-nowrap">
                  CBM
                </th>
                <th className="py-1.5 px-1.5 text-right w-[7.5%] whitespace-nowrap">
                  Units
                </th>
                {showPricing && (
                  <>
                    <th className="py-1.5 px-1.5 text-right w-[7%] leading-tight whitespace-nowrap">
                      Unit Price
                    </th>
                    <th className="py-1.5 pl-1.5 text-right w-[11%] whitespace-nowrap">
                      Total
                    </th>
                  </>
                )}
              </tr>
            </thead>

            <tbody>
              {data.rows.length === 0 && editable ? (
                <tr className="print-hidden border-b border-slate-300">
                  <td colSpan={showPricing ? 9 : 7} className="py-6 text-center">
                    <p className="text-[11px] font-semibold text-slate-600 mb-2.5">
                      No line items yet — add an FG product from the catalog or insert a Free-Key row.
                    </p>
                    <div className="inline-flex items-center justify-center gap-2 flex-wrap">
                      {handlers?.onOpenFgPicker && (
                        <button
                          type="button"
                          onClick={() => handlers.onOpenFgPicker?.()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#00756B] hover:bg-[#006057] text-white text-[10.5px] font-semibold transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>Add FG Product</span>
                        </button>
                      )}
                      {handlers?.onAddFreeKeyRow && (
                        <button
                          type="button"
                          onClick={handlers.onAddFreeKeyRow}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-800 text-[10.5px] font-semibold transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>Add Free-Key Row</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
                  {data.rows.map((row, idx) => (
                    <SortableDocumentRow
                      key={row.rowKey}
                      row={row}
                      index={idx}
                      editable={editable}
                      showPricing={showPricing}
                      opts={opts}
                      handlers={handlers}
                    />
                  ))}
                </SortableContext>
              )}

              {/* 2 Dedicated Inline Add Buttons below existing rows (Hidden in Print) */}
              {editable && data.rows.length > 0 && (
                <tr className="print-hidden">
                  <td colSpan={showPricing ? 9 : 7} className="py-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      {handlers?.onOpenFgPicker && (
                        <button
                          type="button"
                          onClick={() => handlers.onOpenFgPicker?.()}
                          className="inline-flex items-center gap-1.5 text-[9.5px] font-semibold text-[#00756B] hover:text-[#005850] px-2 py-0.5 rounded-full hover:bg-[#E6F9F7] transition-colors cursor-pointer"
                        >
                          <span className="w-4 h-4 rounded-full bg-[#E6F9F7] text-[#00756B] inline-flex items-center justify-center">
                            <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
                          </span>
                          <span>Add FG Product</span>
                        </button>
                      )}
                      {handlers?.onAddFreeKeyRow && (
                        <button
                          type="button"
                          onClick={handlers.onAddFreeKeyRow}
                          className="inline-flex items-center gap-1.5 text-[9.5px] font-semibold text-amber-700 hover:text-amber-900 px-2 py-0.5 rounded-full hover:bg-amber-50 transition-colors cursor-pointer"
                        >
                          <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 inline-flex items-center justify-center">
                            <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
                          </span>
                          <span>Add Free-Key Row</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>

            {/* ===================== SECTION 5: COLUMN TOTALS BAR ===================== */}
            <tfoot>
              <tr className="border-t border-slate-500 border-b-[1.5px] border-b-[#00756B] font-bold text-black tabular-nums">
                <td className="py-1.5 pr-0.5 text-[8.5px]" />
                <td className="py-1.5 px-1.5 text-[9px] uppercase tracking-wider text-[#1F2937] print:text-black">
                  Total ({data.rows.length} {data.rows.length === 1 ? "item" : "items"})
                </td>
                <td className="py-1.5 px-1 text-center text-[10.5px] font-extrabold text-[#00756B] whitespace-nowrap">
                  {data.totalCartons.toLocaleString("en-US")}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[8.5px] whitespace-nowrap">
                  {data.totalNetWeight > 0 ? formatWeight3(data.totalNetWeight) : "0"}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[8.5px] whitespace-nowrap">
                  {data.totalWeight > 0 ? formatWeight3(data.totalWeight) : "0"}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[8.5px] whitespace-nowrap">
                  {data.totalCBM > 0 ? formatCbm3(data.totalCBM) : "0"}
                </td>
                <td className="py-1.5 px-1.5 text-right text-[9px] whitespace-nowrap">
                  {data.totalUnits.toLocaleString("en-US")}
                </td>
                {showPricing && (
                  <>
                    <td className="py-1.5 px-1.5" />
                    <td className="py-1.5 pl-1.5 text-right text-[9.5px] whitespace-nowrap">
                      {formatQuotationNumber(data.linesSum, 2)}
                    </td>
                  </>
                )}
              </tr>
            </tfoot>
          </table>
        </DndContext>
      </div>

      {/* ===================== SECTION 6: LOWER 2-COLUMN SPLIT ===================== */}
      <div className="grid grid-cols-12 gap-5 pt-0.5 text-[9.5px] leading-[1.35]">
        {/* Left: Shipment Details, Payment Terms, Bank Account, Remarks */}
        <div className="col-span-7 min-w-0 space-y-2">
          {opts.showShipmentDetails && (
            <div className="space-y-[1px]">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                SHIPMENT DETAILS:
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-bold text-black shrink-0">
                  Country Of Origin:
                </span>
                <InlinePrintText
                  value={data.countryOfOrigin}
                  editable={Boolean(editable && handlers?.onChangeCountryOfOrigin)}
                  onChange={(val) => handlers?.onChangeCountryOfOrigin?.(val)}
                  textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black"
                  inputClassName="flex-1 min-w-0"
                />
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-bold text-black shrink-0">
                  Shipping mark:
                </span>
                <InlinePrintText
                  value={data.shippingMark}
                  editable={Boolean(editable && handlers?.onChangeShippingMark)}
                  onChange={(val) => handlers?.onChangeShippingMark?.(val)}
                  placeholder="Optional shipping mark..."
                  textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
                  inputClassName="flex-1 min-w-0"
                />
              </div>
            </div>
          )}

          {opts.showPaymentTerms && (
            <div className="space-y-[1px]">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                PAYMENT TERMS:
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-black shrink-0">
                  Terms &amp; Condition:
                </span>
                {editable && handlers?.onChangePaymentTerm ? (
                  <>
                    <div className="print-hidden min-w-0 flex-1">
                      <QuotationDocumentSelect
                        ariaLabel="Payment Terms"
                        minMenuWidth={240}
                        value={data.paymentTerm}
                        options={[
                          ...QUOTATION_PAYMENT_TERM_PRESETS.map((preset) => ({
                            value: preset,
                            label: preset,
                          })),
                          ...(data.paymentTerm &&
                          !QUOTATION_PAYMENT_TERM_PRESETS.includes(
                            data.paymentTerm as (typeof QUOTATION_PAYMENT_TERM_PRESETS)[number]
                          )
                            ? [{ value: data.paymentTerm, label: data.paymentTerm }]
                            : []),
                        ]}
                        onChange={(val) => handlers.onChangePaymentTerm?.(val)}
                        renderTriggerLabel={() => (
                          <span className="text-[#111827]">
                            {data.paymentTerm || "100% Before Loading"}
                          </span>
                        )}
                        triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] max-w-full`}
                        chevronClassName="w-2.5 h-2.5 text-slate-400"
                      />
                    </div>
                    <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black">
                      {data.paymentTerm}
                    </span>
                  </>
                ) : (
                  <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black">
                    {data.paymentTerm}
                  </span>
                )}
              </div>
            </div>
          )}

          {opts.showBankAccount && data.bankAccount && (
            <div className="space-y-[1px]">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                BANK ACCOUNT INFORMATION:
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-black shrink-0">Account Name:</span>
                {editable && handlers?.onSelectBankAccount ? (
                  <>
                    <div className="print-hidden min-w-0 flex-1">
                      <QuotationDocumentSelect
                        ariaLabel="Bank Account"
                        title="Click to switch official SB Interlab bank account"
                        minMenuWidth={280}
                        value={data.bankAccount.id}
                        options={SB_BANK_ACCOUNTS.map((bank) => ({
                          value: bank.id,
                          label: bank.shortLabel,
                          sublabel: `${bank.accountName} · SWIFT: ${bank.swiftCode}`,
                        }))}
                        onChange={(val) => {
                          const found = SB_BANK_ACCOUNTS.find((b) => b.id === val);
                          if (found) handlers.onSelectBankAccount?.(found);
                        }}
                        renderTriggerLabel={() => (
                          <span className="text-[#111827]">
                            {data.bankAccount?.accountName}
                          </span>
                        )}
                        triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] max-w-full`}
                        chevronClassName="w-2.5 h-2.5 text-slate-400"
                      />
                    </div>
                    <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black">
                      {data.bankAccount.accountName}
                    </span>
                  </>
                ) : (
                  <span className="text-[#111827] print:text-black">
                    {data.bankAccount.accountName}
                  </span>
                )}
              </div>
              <div>
                <span className="font-bold text-black">Account Number: </span>
                <span className="text-[#111827] print:text-black font-semibold tabular-nums">
                  {data.bankAccount.accountNumber}
                </span>
              </div>
              <div>
                <span className="font-bold text-black">Bank Name: </span>
                <span className="text-[#111827] print:text-black">
                  {data.bankAccount.bankName}
                </span>
              </div>
              <div>
                <span className="font-bold text-black">Swift Code: </span>
                <span className="text-[#111827] print:text-black font-mono text-[9px]">
                  {data.bankAccount.swiftCode}
                </span>
              </div>
              <div>
                <span className="font-bold text-black">Bank Address: </span>
                <span className="text-[#111827] print:text-black">
                  {data.bankAccount.bankAddress}
                </span>
              </div>
            </div>
          )}

          {opts.showRemarks && (
            <div className="space-y-[1px]">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
                REMARKS:
              </div>
              <AutoGrowPrintTextarea
                value={data.remarks}
                editable={Boolean(editable && handlers?.onChangeRemarks)}
                onChange={(val) => handlers?.onChangeRemarks?.(val)}
                placeholder="Click to add remarks..."
                textClassName="text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400"
              />
            </div>
          )}
        </div>

        {/* Right: Financial Summary (Discount, Subtotal, VAT, Grand Total, Currency Pill) */}
        {showPricing && (
          <div className="col-span-5 min-w-0 flex flex-col items-end space-y-1">
            {/* Discount Row */}
            {(data.discountType !== "NONE" || editable) && (
              <div
                className={`w-full flex items-center justify-end gap-3 text-[9.5px] ${
                  data.discountType === "NONE" ? "print-hidden" : ""
                }`}
              >
                {editable && handlers?.onChangeDiscount ? (
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold uppercase text-black">
                      DISCOUNT
                    </span>
                    <QuotationDocumentSelect
                      ariaLabel="Discount type"
                      align="right"
                      minMenuWidth={135}
                      value={data.discountType}
                      options={[
                        { value: "NONE", label: "Off" },
                        { value: "PERCENT", label: "% Percent" },
                        { value: "FIXED", label: "Cash Amount" },
                      ]}
                      onChange={(val) =>
                        handlers.onChangeDiscount?.({
                          discountType: val as QuotationDiscountType,
                        })
                      }
                      renderTriggerLabel={(sel) =>
                        sel?.value === "PERCENT"
                          ? "%"
                          : sel?.value === "FIXED"
                          ? "Cash"
                          : "Off"
                      }
                      triggerClassName="text-[8.5px] font-semibold bg-[#E6F9F7] text-[#006B63] hover:bg-[#00C4B4]/20 rounded-full px-2 py-0.5"
                      chevronClassName="w-2.5 h-2.5 text-[#006B63]"
                    />
                    {data.discountType !== "NONE" && (
                      <>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={data.discountValue || ""}
                          onChange={(e) =>
                            handlers.onChangeDiscount?.({
                              discountValue: Math.max(
                                0,
                                parseFloat(e.target.value) || 0
                              ),
                            })
                          }
                          className={`print-hidden ${inlineFieldClass} w-12 text-right text-[9.5px] font-bold text-black tabular-nums`}
                        />
                        <span className="hidden print:inline text-[9.5px] font-bold text-black tabular-nums">
                          {data.discountType === "PERCENT"
                            ? `${data.discountValue}%`
                            : ""}
                        </span>
                      </>
                    )}
                    {data.discountType === "PERCENT" && (
                      <span className="print-hidden font-bold text-black">%</span>
                    )}
                  </div>
                ) : (
                  <span className="font-bold uppercase text-black">
                    {discountLabelText}
                  </span>
                )}
                {data.discountType !== "NONE" && (
                  <span className="min-w-[64px] text-right font-bold text-black tabular-nums">
                    {formatQuotationNumber(data.discountAmount, 2)}
                  </span>
                )}
              </div>
            )}

            {/* Subtotal Row */}
            {(data.discountAmount > 0 || data.vatAmount > 0) && (
              <div className="w-full flex items-center justify-end gap-3 text-[9.5px]">
                <span className="font-bold uppercase text-black">SUBTOTAL</span>
                <span className="min-w-[64px] text-right font-bold text-black tabular-nums">
                  {formatQuotationNumber(data.subtotalAfterDiscount, 2)}
                </span>
              </div>
            )}

            {/* Optional VAT Row */}
            {data.vatRate > 0 && (
              <div className="w-full flex items-center justify-end gap-3 text-[9.5px]">
                <span className="font-bold uppercase text-black">
                  VAT {data.vatRate}%
                </span>
                <span className="min-w-[64px] text-right font-bold text-black tabular-nums">
                  {formatQuotationNumber(data.vatAmount, 2)}
                </span>
              </div>
            )}

            {/* Grand Total Row */}
            <div className="w-full flex items-baseline justify-end gap-3 pt-0.5">
              <span className="text-[12px] font-black uppercase tracking-wide text-black">
                GRAND TOTAL
              </span>
              <span className="min-w-[64px] text-right text-[13px] font-black text-[#00756B] tabular-nums">
                {formatQuotationNumber(data.grandTotal, 2)}
              </span>
            </div>

            {/* Currency Pill Badge (SB Green Tint) */}
            <div className="pt-0.5">
              <span className="inline-block px-2.5 py-0.5 rounded-md bg-[#E6F9F7] text-[#005E56] text-[9px] font-bold tracking-wider uppercase">
                {currencyLabel}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ===================== SECTION 7: IMPORTANT NOTES ===================== */}
      {opts.showImportantNotes && (
        <div className="pt-1 space-y-1 print-avoid-break">
          <div className="flex items-center justify-between">
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B]">
              IMPORTANT NOTES:
            </div>
            {editable && handlers?.onAddImportantNote && (
              <button
                type="button"
                onClick={handlers.onAddImportantNote}
                className="print-hidden inline-flex items-center gap-1 text-[8.5px] font-semibold text-[#00756B] hover:bg-[#E6F9F7] px-2 py-0.5 rounded-full cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
                Add Note
              </button>
            )}
          </div>

          <div className="space-y-0.5 text-[8.5px] leading-[1.35] text-[#1F2937] print:text-black">
            {data.importantNotes.map((noteText, idx) => (
              <div key={idx} className="group/note flex items-start">
                <SBGreenBullet />
                <div className="flex-1 flex items-start gap-1 min-w-0">
                  <div className="flex-1 min-w-0">
                    <AutoGrowPrintTextarea
                      value={noteText}
                      editable={Boolean(editable && handlers?.onChangeImportantNote)}
                      onChange={(val) => handlers?.onChangeImportantNote?.(idx, val)}
                      textClassName="text-[8.5px] leading-[1.35] text-[#1F2937] print:text-black"
                    />
                  </div>
                  {editable && handlers?.onRemoveImportantNote && (
                    <button
                      type="button"
                      onClick={() => handlers.onRemoveImportantNote?.(idx)}
                      className="print-hidden opacity-0 group-hover/note:opacity-100 w-4 h-4 rounded-full bg-red-50 text-red-600 hover:bg-red-600 hover:text-white flex items-center justify-center cursor-pointer shrink-0 mt-0.5 transition-all"
                      title="Remove note"
                    >
                      <Minus className="w-2.5 h-2.5 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Computer-Generated Notice */}
      {opts.showDocFooter && (
        <div className="pt-1 border-t border-slate-400 text-center">
          <p className="text-[8.5px] text-[#1F2937] print:text-black pt-1">
            {docMeta.computerNoticeSubject} was created on a computer and is valid
            without the signature and seal.
          </p>
        </div>
      )}

      {/* ===================== SECTION 8: PRODUCT CATEGORIES FOOTER STRIP ===================== */}
      {opts.showFeaturedBrands && (
        <div className="pt-2 flex flex-col items-center gap-2 print-avoid-break">
          <div className="grid grid-cols-7 gap-2 w-full max-w-[400px]">
            {SB_PRODUCT_CATEGORY_LINKS.map((cat) => (
              <a
                key={cat.id}
                href={cat.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex flex-col items-center gap-1 py-1 px-1 rounded-md hover:bg-slate-50 transition-colors"
                title={`Explore ${cat.label}`}
              >
                <img
                  src={cat.iconPath}
                  alt={cat.label}
                  className="w-6 h-6 object-contain opacity-85 group-hover:opacity-100 transition-opacity"
                  loading="eager"
                />
                <span className="text-[7.5px] font-medium text-[#1F2937] group-hover:text-[#006B63] print:text-black leading-tight text-center whitespace-nowrap transition-colors">
                  {cat.label}
                </span>
              </a>
            ))}
          </div>
          <a
            href={SB_DOCUMENT_COMPANY_INFO.featuredBrandsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block px-3 py-0.5 rounded-full bg-slate-100 text-[#1F2937] text-[8.5px] font-medium hover:bg-[#E6F9F7] hover:text-[#006B63] transition-colors"
          >
            Explore more products by clicking on a category above
          </a>
        </div>
      )}
    </div>
  );
}
 