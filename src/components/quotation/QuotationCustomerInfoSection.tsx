"use client";

import React, { useMemo, useState } from "react";
import { Building2, RotateCcw } from "lucide-react";
import {
  QuotationCustomerAddressOptionDTO,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
} from "@/lib/quotation/quotation-dto";
import {
  buildAccountSearchKeywords,
  collectAccountChannelOptions,
  resolveAccountDisplayName,
  resolveAccountLegalName,
} from "@/lib/quotation/customer-selection";
import { QuotationDocumentSelect } from "./QuotationDocumentSelect";
import {
  InlineComboOption,
  QuotationInlineComboField,
} from "./QuotationInlineComboField";

export interface FormalDocumentContactOption {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  emails?: string[];
  phone: string | null;
  phones?: string[];
}

interface QuotationCustomerInfoSectionProps {
  editable: boolean;
  customer: QuotationCustomerSnapshot | null;
  customerOptions?: QuotationCustomerOptionDTO[];
  isLoadingCustomers?: boolean;
  selectedAddressId?: string | null;
  selectedContactId?: string | null;
  contactOptions?: FormalDocumentContactOption[];
  addressOptions?: QuotationCustomerAddressOptionDTO[];
  isCustomerInfoModifiedFromCrm?: boolean;
  onSelectCustomer?: (customer: QuotationCustomerOptionDTO | null) => void;
  onSelectAddressId?: (addressId: string | null) => void;
  onSelectContactId?: (contactId: string | null) => void;
  onResetCustomerFieldsToCrm?: () => void;
  onChangeCustomerField?: (
    field: "address" | "email" | "phone" | "taxId",
    val: string
  ) => void;
}

const inlineFieldClass =
  "bg-transparent border-0 outline-none rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 focus:bg-[#00C4B4]/12 focus:ring-1 focus:ring-[#008C7F]/40 transition-colors";

const textClass =
  "text-[9.5px] leading-[1.35] text-[#111827] print:text-black placeholder:text-slate-400";

function formatAddressSublabel(addr: QuotationCustomerAddressOptionDTO): string {
  const parts: string[] = [];
  if (addr.title && addr.title !== addr.companyName) parts.push(addr.title);
  if (addr.taxId) parts.push(`Tax: ${addr.taxId}`);
  if (addr.address) parts.push(addr.address);
  return parts.join(" · ");
}

/**
 * Low-click Customer Information block on the formal Quotation sheet:
 * - Compact print-hidden Account Scope pill (Display Name) right in the section header
 * - Scoped Customer (People) selector -> switches Name + Email + Phone together
 * - Scoped Company / Address selector -> switches Company Name + Address + Tax ID together
 * - Hybrid inline + dropdown pickers for Address, Email, and Phone across the Account
 */
export function QuotationCustomerInfoSection({
  editable,
  customer,
  customerOptions = [],
  isLoadingCustomers = false,
  selectedAddressId = null,
  selectedContactId = null,
  contactOptions = [],
  addressOptions = [],
  isCustomerInfoModifiedFromCrm = false,
  onSelectCustomer,
  onSelectAddressId,
  onSelectContactId,
  onResetCustomerFieldsToCrm,
  onChangeCustomerField,
}: QuotationCustomerInfoSectionProps) {
  const [accountOpenTick, setAccountOpenTick] = useState(0);

  const customerCompanyId = customer?.companyId || null;
  const selectedAccount = useMemo(
    () =>
      customerCompanyId
        ? customerOptions.find((c) => c.id === customerCompanyId) || null
        : null,
    [customerCompanyId, customerOptions]
  );

  const resolvedAddressOptions = useMemo(
    () =>
      addressOptions.length > 0
        ? addressOptions
        : selectedAccount?.addresses || [],
    [addressOptions, selectedAccount]
  );

  const resolvedContactOptions = useMemo(
    () =>
      contactOptions.length > 0
        ? contactOptions
        : selectedAccount?.contacts || [],
    [contactOptions, selectedAccount]
  );

  const { emailOptions, phoneOptions } = useMemo(
    () => collectAccountChannelOptions(selectedAccount, selectedContactId),
    [selectedAccount, selectedContactId]
  );

  const accountSelectOptions = useMemo(
    () =>
      customerOptions.map((c) => {
        const label = resolveAccountDisplayName(c);
        const parts: string[] = [];
        if (c.country) parts.push(c.country);
        if (c.addresses.length > 1) {
          parts.push(`${c.addresses.length} companies`);
        }
        if (c.contacts.length > 0) {
          parts.push(
            `${c.contacts.length} ${c.contacts.length === 1 ? "person" : "people"}`
          );
        }
        if (c.quoteCount > 0) {
          parts.push(`${c.quoteCount} ${c.quoteCount === 1 ? "quote" : "quotes"}`);
        }
        return {
          value: c.id,
          label,
          sublabel: parts.join(" · ") || undefined,
          searchKeywords: buildAccountSearchKeywords(c),
        };
      }),
    [customerOptions]
  );

  const companyAddressSelectOptions = useMemo(() => {
    if (!selectedAccount) return [];
    const legalName = resolveAccountLegalName(selectedAccount);
    const mapped = resolvedAddressOptions.map((addr) => ({
      value: addr.id,
      label: addr.companyName || legalName,
      badge: addr.isDefault ? "Default" : undefined,
      sublabel: formatAddressSublabel(addr) || undefined,
      searchKeywords: [addr.title || "", addr.address, addr.taxId || ""],
    }));

    if (mapped.length === 0) {
      return [
        {
          value: "",
          label: legalName,
          sublabel: selectedAccount.address || "Account Legal / Official Name",
        },
      ];
    }

    return mapped;
  }, [selectedAccount, resolvedAddressOptions]);

  const addressComboOptions = useMemo<InlineComboOption[]>(() => {
    if (resolvedAddressOptions.length < 2) return [];
    return resolvedAddressOptions
      .filter((addr) => Boolean(addr.address))
      .map((addr) => ({
        id: addr.id,
        value: addr.address,
        label: addr.address,
        badge: addr.isDefault ? "Default" : undefined,
        sublabel: [addr.companyName, addr.title, addr.taxId ? `Tax: ${addr.taxId}` : null]
          .filter(Boolean)
          .join(" · "),
        isDefault: addr.isDefault,
      }));
  }, [resolvedAddressOptions]);

  const emailComboOptions = useMemo<InlineComboOption[]>(
    () =>
      emailOptions.map((item) => ({
        id: `em:${item.value.toLowerCase()}`,
        value: item.value,
        label: item.value,
        sublabel: item.sourceLabel,
        badge: item.isFromSelectedContact ? "Contact" : undefined,
      })),
    [emailOptions]
  );

  const phoneComboOptions = useMemo<InlineComboOption[]>(
    () =>
      phoneOptions.map((item) => ({
        id: `ph:${item.value}`,
        value: item.value,
        label: item.value,
        sublabel: item.sourceLabel,
        badge: item.isFromSelectedContact ? "Contact" : undefined,
      })),
    [phoneOptions]
  );

  const activeAccountLabel =
    selectedAccount
      ? resolveAccountDisplayName(selectedAccount)
      : customer?.accountDisplayName || customer?.companyName || "";

  const triggerOpenAccountPicker = () => {
    setAccountOpenTick((t) => t + 1);
  };

  return (
    <div className="col-span-7 min-w-0 space-y-[2px]">
      {/* Section Header + Compact Print-Hidden CRM Account Scope Pill */}
      <div className="flex items-center justify-between gap-2 mb-0.5 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wide text-[#00756B] shrink-0">
            CUSTOMER INFORMATION
          </div>

          {editable && onSelectCustomer && (
            <div className="print-hidden min-w-0">
              <QuotationDocumentSelect
                ariaLabel="Account Scope"
                title="CRM Account (Display Name) — scopes Company, People, Email, Phone & Shipping Marks. Hidden when printed."
                searchable
                searchPlaceholder="Search account, company, or contact..."
                emptyText={
                  isLoadingCustomers
                    ? "Loading accounts..."
                    : "No matching CRM account"
                }
                minMenuWidth={300}
                openTriggerTick={accountOpenTick}
                value={customer?.companyId || ""}
                options={accountSelectOptions}
                onChange={(val) => {
                  const found =
                    customerOptions.find((c) => c.id === val) || null;
                  onSelectCustomer(found);
                }}
                renderTriggerLabel={() => (
                  <span className="inline-flex items-center gap-1 min-w-0">
                    <Building2 className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate max-w-[170px]">
                      {activeAccountLabel
                        ? `Account: ${activeAccountLabel}`
                        : isLoadingCustomers
                        ? "Loading accounts..."
                        : "Select Account..."}
                    </span>
                  </span>
                )}
                triggerClassName={
                  activeAccountLabel
                    ? "text-[8.5px] font-semibold bg-[#E6F9F7] hover:bg-[#00C4B4]/20 text-[#005E56] rounded-full px-2 py-[2px] leading-tight"
                    : "text-[8.5px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-full px-2 py-[2px] leading-tight"
                }
                chevronClassName={
                  activeAccountLabel
                    ? "w-2.5 h-2.5 text-[#00756B]"
                    : "w-2.5 h-2.5 text-amber-700"
                }
              />
            </div>
          )}
        </div>

        {editable &&
          isCustomerInfoModifiedFromCrm &&
          onResetCustomerFieldsToCrm && (
            <button
              type="button"
              onClick={onResetCustomerFieldsToCrm}
              title="Address, email, phone, or Tax ID differs from CRM Account master record. Click to restore CRM values."
              className="print-hidden inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 text-[8px] font-semibold cursor-pointer transition-colors shrink-0"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Reset CRM</span>
            </button>
          )}
      </div>

      {/* Row 1: Customer (People scoped to selected Account) */}
      <div className="flex items-center gap-1.5">
        <span className="font-bold text-black shrink-0">Customer:</span>
        {editable && !customer && onSelectCustomer ? (
          <button
            type="button"
            onClick={triggerOpenAccountPicker}
            className="print-hidden text-left text-[9.5px] leading-[1.35] text-amber-700 font-semibold hover:text-[#00756B] rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 transition-colors cursor-pointer"
          >
            Select Account above first...
          </button>
        ) : editable && customer && onSelectContactId && resolvedContactOptions.length > 1 ? (
          <>
            <div className="print-hidden flex-1 min-w-0">
              <QuotationDocumentSelect
                ariaLabel="Select customer contact"
                title="Select contact person under this Account (auto-updates Email & Phone)"
                align="left"
                minMenuWidth={250}
                searchable={resolvedContactOptions.length > 5}
                searchPlaceholder="Search person..."
                value={selectedContactId || ""}
                options={resolvedContactOptions.map((ct) => ({
                  value: ct.id,
                  label: ct.name,
                  sublabel:
                    [ct.role, ct.email, ct.phone].filter(Boolean).join(" · ") ||
                    undefined,
                }))}
                onChange={(val) => onSelectContactId(val || null)}
                renderTriggerLabel={() =>
                  customer.contactName ||
                  resolvedContactOptions[0]?.name ||
                  activeAccountLabel ||
                  customer.companyName
                }
                triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] text-[#111827] max-w-full`}
                chevronClassName="w-2.5 h-2.5 text-slate-400"
              />
            </div>
            <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black break-words">
              {customer.contactName ||
                resolvedContactOptions[0]?.name ||
                activeAccountLabel ||
                customer.companyName}
            </span>
          </>
        ) : (
          <span className="text-[9.5px] leading-[1.35] text-[#111827] print:text-black break-words">
            {customer?.contactName ||
              resolvedContactOptions[0]?.name ||
              activeAccountLabel ||
              customer?.companyName ||
              ""}
          </span>
        )}
      </div>

      {/* Row 2: Company (Billing Company / Address entity scoped to selected Account) */}
      <div className="flex items-center gap-1.5">
        <span className="font-bold text-black shrink-0">Company:</span>
        {editable && !customer && onSelectCustomer ? (
          <button
            type="button"
            onClick={triggerOpenAccountPicker}
            className="print-hidden text-left text-[9.5px] leading-[1.35] text-slate-400 hover:text-[#00756B] rounded px-1 -mx-1 hover:bg-[#00C4B4]/10 transition-colors cursor-pointer"
          >
            Select Account above first...
          </button>
        ) : editable &&
          customer &&
          onSelectAddressId &&
          companyAddressSelectOptions.length > 1 ? (
          <>
            <div className="print-hidden min-w-0 flex-1">
              <QuotationDocumentSelect
                ariaLabel="Company Account"
                title="Select Company / Address entity under this Account (auto-updates Company, Address & Tax ID)"
                searchable={companyAddressSelectOptions.length > 4}
                searchPlaceholder="Search company or address..."
                minMenuWidth={300}
                value={selectedAddressId || ""}
                options={companyAddressSelectOptions}
                onChange={(val) => onSelectAddressId(val || null)}
                renderTriggerLabel={() => (
                  <span className="text-[#111827] font-medium">
                    {customer.companyName ||
                      (selectedAccount
                        ? resolveAccountLegalName(selectedAccount)
                        : "")}
                  </span>
                )}
                triggerClassName={`${inlineFieldClass} text-[9.5px] leading-[1.35] max-w-full`}
                chevronClassName="w-2.5 h-2.5 text-[#00756B]"
              />
            </div>
            <span className="hidden print:inline text-[9.5px] leading-[1.35] text-black break-words">
              {customer.companyName || ""}
            </span>
          </>
        ) : (
          <span className="text-[9.5px] leading-[1.35] text-[#111827] font-medium print:font-normal print:text-black break-words">
            {customer?.companyName || ""}
          </span>
        )}
      </div>

      {/* Row 3: Address (Inline editable + 1-click Address switcher when Account has multiple addresses) */}
      <div className="flex items-baseline gap-1.5">
        <span className="font-bold text-black shrink-0">Address:</span>
        <QuotationInlineComboField
          ariaLabel="Customer address"
          value={customer?.address || ""}
          editable={Boolean(editable && onChangeCustomerField)}
          onChange={(val) => onChangeCustomerField?.("address", val)}
          onSelectOption={(opt) => {
            if (onSelectAddressId) {
              onSelectAddressId(opt.id);
            } else {
              onChangeCustomerField?.("address", opt.value);
            }
          }}
          options={addressComboOptions}
          headerLabel="Account Addresses"
          minMenuWidth={310}
          placeholder="Customer address..."
          textClassName={textClass}
        />
      </div>

      {/* Row 4: Email (Inline editable + 1-click picker across Account & Contact emails) */}
      <div className="flex items-baseline gap-1.5">
        <span className="font-bold text-black shrink-0">Email:</span>
        <QuotationInlineComboField
          ariaLabel="Customer email"
          value={customer?.email || ""}
          editable={Boolean(editable && onChangeCustomerField)}
          onChange={(val) => onChangeCustomerField?.("email", val)}
          options={emailComboOptions}
          headerLabel="Account & Contact Emails"
          minMenuWidth={270}
          placeholder="email@company.com"
          textClassName={textClass}
        />
      </div>

      {/* Row 5: Phone (Inline editable + 1-click picker across Account & Contact phones) */}
      <div className="flex items-baseline gap-1.5">
        <span className="font-bold text-black shrink-0">Phone:</span>
        <QuotationInlineComboField
          ariaLabel="Customer phone"
          value={customer?.phone || ""}
          editable={Boolean(editable && onChangeCustomerField)}
          onChange={(val) => onChangeCustomerField?.("phone", val)}
          options={phoneComboOptions}
          headerLabel="Account & Contact Phones"
          minMenuWidth={260}
          placeholder="+66..."
          textClassName={textClass}
        />
      </div>

      {/* Row 6: Tax ID */}
      <div className="flex items-baseline gap-1.5">
        <span className="font-bold text-black shrink-0">Tax ID:</span>
        {editable && onChangeCustomerField ? (
          <>
            <input
              type="text"
              value={customer?.taxId || ""}
              onChange={(e) => onChangeCustomerField("taxId", e.target.value)}
              placeholder="Tax ID (optional)"
              className={`print-hidden ${inlineFieldClass} ${textClass} flex-1 min-w-0`}
            />
            <span className={`hidden print:inline ${textClass} break-words`}>
              {customer?.taxId || ""}
            </span>
          </>
        ) : (
          <span className={`${textClass} break-words`}>
            {customer?.taxId || ""}
          </span>
        )}
      </div>
    </div>
  );
}
