"use client";

import React from "react";
import { SB_DOCUMENT_COMPANY_INFO } from "@/lib/quotation/quotation-dto";

export interface SBHeaderProps {
  /** Optional legacy document title rendered under the logo when centered title is not used */
  documentTitle?: string;
  /** Optional document category badge or tag */
  documentBadge?: string;
  /** Optional subtitle or description */
  subtitle?: React.ReactNode;
  /** Date string or boolean (if true, formats current date as DD MMM YYYY) */
  date?: string | boolean;
  /** Page info string e.g. "Page 1 of 3" */
  pageInfo?: string;
  /** Item count or secondary metadata e.g. "24 Items" */
  metaInfo?: React.ReactNode;
  /** Brand prefix override (defaults to official "sb") */
  brandPrefix?: string;
  /** Brand suffix override (defaults to official "interlab co., ltd") */
  brandSuffix?: string;
  /** Company Address override (defaults to official 9/5 Moo 6 address) */
  companyAddress?: string;
  /** Company Emails override (defaults to official export emails) */
  companyEmails?: string;
  /** Company Tax ID override (defaults to official Tax ID) */
  companyTaxId?: string;
  /** Company Tel override (defaults to official telephone) */
  companyTel?: string;
  /** Custom logo source path (defaults to /sbinterlab%20logo.svg) */
  logoSrc?: string;
  /** Height class for the logo (defaults to Quotation standard "h-8 sm:h-9") */
  logoHeightClass?: string;
  /** Whether to show a bottom divider line (defaults to false, matching QuotationFormalDocument) */
  showDivider?: boolean;
  /** Additional container classes */
  className?: string;
  /** Custom slot for extending content */
  children?: React.ReactNode;
}

export const SB_COMPANY_DEFAULTS = {
  brandPrefix: SB_DOCUMENT_COMPANY_INFO.brandPrefix,
  brandSuffix: SB_DOCUMENT_COMPANY_INFO.brandSuffix,
  name: SB_DOCUMENT_COMPANY_INFO.legalName,
  address: SB_DOCUMENT_COMPANY_INFO.address,
  emails: SB_DOCUMENT_COMPANY_INFO.emails,
  taxId: SB_DOCUMENT_COMPANY_INFO.taxId,
  tel: SB_DOCUMENT_COMPANY_INFO.tel,
  logo: SB_DOCUMENT_COMPANY_INFO.logoPath,
};

/**
 * Official SB Interlab Corporate Document Header.
 * Shared single-source-of-truth visual standard across Quotation, Proforma Invoice,
 * Invoice, Packing List, and Commercial Product Catalog (screen & A4 PDF print).
 */
export function SBHeader({
  documentTitle,
  documentBadge,
  subtitle,
  date,
  pageInfo,
  metaInfo,
  brandPrefix = SB_COMPANY_DEFAULTS.brandPrefix,
  brandSuffix = SB_COMPANY_DEFAULTS.brandSuffix,
  companyAddress = SB_COMPANY_DEFAULTS.address,
  companyEmails = SB_COMPANY_DEFAULTS.emails,
  companyTaxId = SB_COMPANY_DEFAULTS.taxId,
  companyTel = SB_COMPANY_DEFAULTS.tel,
  logoSrc = SB_COMPANY_DEFAULTS.logo,
  logoHeightClass = "h-8 sm:h-9",
  showDivider = false,
  className = "",
  children,
}: SBHeaderProps) {
  const formattedDate =
    typeof date === "boolean"
      ? date
        ? new Date().toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          })
        : undefined
      : date;

  return (
    <header
      className={`sb-header print-report-header shrink-0 w-full text-black select-none print:select-text ${
        showDivider
          ? "pb-2 mb-2 border-b border-slate-300"
          : "pb-0.5"
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-4">
        {/* Left: Official Vector Logo (matches QuotationFormalDocument) */}
        <div className="flex flex-col items-start shrink-0 pt-0.5">
          <img
            src={logoSrc}
            alt="SB Interlab"
            className={`${logoHeightClass} w-auto object-contain shrink-0 print:block`}
            loading="eager"
          />
          {documentTitle && (
            <div className="flex items-center gap-1.5 mt-1">
              <span className="text-[9px] font-bold text-[#00756B] uppercase tracking-widest leading-none">
                {documentTitle}
              </span>
              {documentBadge && (
                <span className="px-1.5 py-0.5 rounded text-[8px] font-bold bg-[#E6F9F7] text-[#005E56] uppercase tracking-wider">
                  {documentBadge}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Official 9/5 Moo 6 Corporate Information (matches QuotationFormalDocument) */}
        <div className="text-right leading-[1.3] shrink-0">
          <div className="text-[15px] tracking-tight leading-tight">
            <span className="font-bold text-[#00756B]">{brandPrefix}</span>
            <span className="font-medium text-[#1F2937] print:text-black">
              {brandSuffix}
            </span>
          </div>
          <div className="text-[8.5px] text-[#1F2937] print:text-black mt-0.5">
            {companyAddress}
          </div>
          <div className="text-[8.5px] text-[#1F2937] print:text-black">
            {companyEmails}
          </div>
          <div className="text-[8.5px] text-[#1F2937] print:text-black">
            Tax ID: {companyTaxId} &nbsp;Tel: {companyTel}
          </div>
          {(formattedDate || pageInfo || metaInfo) && (
            <div className="text-[8px] text-slate-500 print:text-black mt-0.5 leading-tight">
              {formattedDate && <span>Date: {formattedDate}</span>}
              {formattedDate && (pageInfo || metaInfo) && <span className="mx-1">·</span>}
              {pageInfo && <span>{pageInfo}</span>}
              {pageInfo && metaInfo && <span className="mx-1">·</span>}
              {metaInfo && <span>{metaInfo}</span>}
            </div>
          )}
        </div>
      </div>

      {subtitle && (
        <div className="text-[8.5px] text-[#1F2937] print:text-black mt-1 pt-1 border-t border-slate-200">
          {subtitle}
        </div>
      )}

      {children}
    </header>
  );
}

export default SBHeader;
