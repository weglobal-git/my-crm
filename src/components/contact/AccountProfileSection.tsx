"use client";

import React, { useState } from "react";
import { CompanyAddress, CompanyShippingMark, ContactType } from "@prisma/client";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  Plus,
  Star,
  Trash2,
} from "lucide-react";
import { GeminiIcon } from "@/components/ui/GeminiIcon";
import { CountrySelect } from "@/components/ui/CountrySelect";
import { AccountTypeSelect } from "@/components/ui/AccountTypeSelect";
import { AddressTypeSelect } from "@/components/ui/AddressTypeSelect";
import { AddressAutocomplete } from "@/components/contact/AddressAutocomplete";
import { PhoneInputWithCountry } from "@/components/ui/PhoneInputWithCountry";
import { mergePhonesAtIndex } from "@/lib/phone-smart-parser";
import { EmailInput } from "@/components/ui/EmailInput";
import type { ParsedAddressResult } from "@/lib/actions/places";

const TONAL_INPUT_CLASS =
  "w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors";

const FIELD_LABEL_CLASS = "text-[11px] font-medium text-slate-400";
const SECTION_TITLE_CLASS =
  "text-[11px] font-semibold uppercase tracking-wider text-slate-400";

export interface AccountAiLivingProfileSummary {
  relationshipSummary: string | null;
  buyerType: string | null;
  marketRegion: string | null;
  communicationStyle: string | null;
  preferredProducts: string[];
  specialRequirements: string[];
  lastRefreshedAt: string | null;
}

export interface AccountProfileSectionProps {
  displayName: string;
  onDisplayNameChange: (val: string) => void;
  name: string;
  onNameChange: (val: string) => void;
  country: string;
  onCountryChange: (val: string) => void;
  accountType: ContactType;
  onAccountTypeChange: (val: ContactType) => void;
  emails: string[];
  onEmailsChange: (next: string[]) => void;
  phones: string[];
  onPhonesChange: (next: string[]) => void;
  notes: string;
  onNotesChange: (val: string) => void;
  addresses: CompanyAddress[];
  draftAddress: Partial<CompanyAddress> | null;
  onDraftAddressChange: (next: Partial<CompanyAddress> | null) => void;
  onAddNewAddress: () => void;
  onUpdateAddressField: (
    addrId: string,
    field: keyof CompanyAddress,
    val: unknown
  ) => void;
  onSetDefaultAddress: (addrId: string) => void;
  onDeleteAddress: (addrId: string, title?: string | null) => void;
  shippingMarks?: CompanyShippingMark[];
  onAddShippingMark?: (mark: string) => Promise<boolean>;
  onSetDefaultShippingMark?: (markId: string) => void;
  onDeleteShippingMark?: (markId: string, mark: string) => void;
  aiLivingProfile?: AccountAiLivingProfileSummary | null;
  legacyBusinessSummary?: string | null;
  peopleSection?: React.ReactNode;
  channelsSection?: React.ReactNode;
}

function summarizeAddress(addr: Partial<CompanyAddress>): string {
  return [
    addr.addressLine1,
    addr.district,
    addr.province,
    addr.postalCode,
    addr.country,
  ]
    .filter(Boolean)
    .join(", ");
}

export const AccountProfileSection = React.memo(function AccountProfileSection({
  displayName,
  onDisplayNameChange,
  name,
  onNameChange,
  country,
  onCountryChange,
  accountType,
  onAccountTypeChange,
  emails,
  onEmailsChange,
  phones,
  onPhonesChange,
  notes,
  onNotesChange,
  addresses,
  draftAddress,
  onDraftAddressChange,
  onAddNewAddress,
  onUpdateAddressField,
  onSetDefaultAddress,
  onDeleteAddress,
  shippingMarks = [],
  onAddShippingMark,
  onSetDefaultShippingMark,
  onDeleteShippingMark,
  aiLivingProfile,
  legacyBusinessSummary,
  peopleSection,
  channelsSection,
}: AccountProfileSectionProps) {
  const [expandedAddressIds, setExpandedAddressIds] = useState<Set<string>>(
    () => new Set()
  );
  const [isAddingShippingMark, setIsAddingShippingMark] = useState(false);
  const [newShippingMarkValue, setNewShippingMarkValue] = useState("");
  const [isSavingShippingMark, setIsSavingShippingMark] = useState(false);

  const handleSaveNewShippingMark = async () => {
    const trimmed = newShippingMarkValue.trim();
    if (!trimmed || !onAddShippingMark || isSavingShippingMark) return;
    setIsSavingShippingMark(true);
    try {
      const ok = await onAddShippingMark(trimmed);
      if (ok) {
        setNewShippingMarkValue("");
        setIsAddingShippingMark(false);
      }
    } finally {
      setIsSavingShippingMark(false);
    }
  };

  const toggleAddress = (id: string) => {
    setExpandedAddressIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyParsedAddressToExisting = (
    addrId: string,
    parsed: ParsedAddressResult
  ) => {
    onUpdateAddressField(addrId, "addressLine1", parsed.addressLine1 || "");
    onUpdateAddressField(addrId, "subdistrict", parsed.subdistrict || "");
    onUpdateAddressField(addrId, "district", parsed.district || "");
    onUpdateAddressField(addrId, "province", parsed.province || "");
    onUpdateAddressField(addrId, "postalCode", parsed.postalCode || "");
    onUpdateAddressField(addrId, "country", parsed.country || country || "Thailand");
    onUpdateAddressField(addrId, "googleMapsUrl", parsed.googleMapsUrl || "");
  };

  const applyParsedAddressToDraft = (parsed: ParsedAddressResult) => {
    if (!draftAddress) return;
    onDraftAddressChange({
      ...draftAddress,
      addressLine1: parsed.addressLine1 || draftAddress.addressLine1 || "",
      subdistrict: parsed.subdistrict || "",
      district: parsed.district || "",
      province: parsed.province || "",
      postalCode: parsed.postalCode || "",
      country: parsed.country || draftAddress.country || country || "Thailand",
      googleMapsUrl: parsed.googleMapsUrl || "",
    });
  };

  const aiSummaryText =
    aiLivingProfile?.relationshipSummary || legacyBusinessSummary || null;
  const aiMetaPills = [
    aiLivingProfile?.buyerType,
    aiLivingProfile?.marketRegion,
    ...(aiLivingProfile?.preferredProducts ?? []).slice(0, 3),
    ...(aiLivingProfile?.specialRequirements ?? []).slice(0, 2),
  ].filter((v): v is string => Boolean(v && v.trim()));

  return (
    <div className="flex flex-col px-4 py-3.5 pb-8 space-y-4">
      {/* Compact 0-Token AI Living Profile Strip (Flat /radar Qualification Rhythm) */}
      {(aiSummaryText || aiMetaPills.length > 0) && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 font-semibold text-[#8AB4F8]">
              <GeminiIcon className="w-3 h-3 shrink-0" />
              <span>AI Profile</span>
            </span>
            {aiMetaPills.map((pill) => (
              <React.Fragment key={pill}>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300">{pill}</span>
              </React.Fragment>
            ))}
          </div>
          {aiSummaryText && (
            <p className="text-[12.5px] leading-relaxed text-slate-200 line-clamp-3">
              {aiSummaryText}
            </p>
          )}
        </section>
      )}

      {/* Company Identity (Flat /radar Canvas + Hairline) */}
      <section
        className={
          aiSummaryText || aiMetaPills.length > 0
            ? "pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5"
            : "space-y-2.5"
        }
      >
        <h3 className={SECTION_TITLE_CLASS}>Company Profile</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className={FIELD_LABEL_CLASS}>Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => onDisplayNameChange(e.target.value)}
              placeholder="Short display name"
              className={TONAL_INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label className={FIELD_LABEL_CLASS}>Legal / Official Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Registered company name"
              className={TONAL_INPUT_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label className={FIELD_LABEL_CLASS}>Country</label>
            <CountrySelect
              value={country}
              onChange={(val) => onCountryChange(val)}
              placeholder="Select country..."
            />
          </div>
          <div className="space-y-1">
            <label className={FIELD_LABEL_CLASS}>Type</label>
            <AccountTypeSelect
              value={accountType}
              onChange={(val) => onAccountTypeChange(val)}
            />
          </div>
        </div>
      </section>

      {/* Company Contact (Emails & Phones) */}
      <section className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className={FIELD_LABEL_CLASS}>Company Email</span>
            <button
              type="button"
              onClick={() => onEmailsChange([...emails, ""])}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
          <div className="space-y-1.5">
            {emails.map((em, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <EmailInput
                    value={em}
                    onChange={(val) => {
                      const next = [...emails];
                      next[idx] = val;
                      onEmailsChange(next);
                    }}
                    placeholder="info@company.com"
                  />
                </div>
                {emails.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onEmailsChange(emails.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                    title="Remove email"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className={FIELD_LABEL_CLASS}>Company Phone</span>
            <button
              type="button"
              onClick={() => onPhonesChange([...phones, ""])}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
          <div className="space-y-1.5">
            {phones.map((ph, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <PhoneInputWithCountry
                    value={ph}
                    defaultCountryQuery={country}
                    onChange={(val) => {
                      const next = [...phones];
                      next[idx] = val;
                      onPhonesChange(next);
                    }}
                    onMultiPaste={(pastedPhones) => {
                      onPhonesChange(mergePhonesAtIndex(phones, idx, pastedPhones));
                    }}
                    placeholder="Office phone or paste multiple"
                  />
                </div>
                {phones.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      onPhonesChange(phones.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                    title="Remove phone"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className={FIELD_LABEL_CLASS}>Notes</label>
          <textarea
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            rows={2}
            placeholder="Key commercial notes, shipping terms, or preferences..."
            className={`${TONAL_INPUT_CLASS} resize-y min-h-[56px]`}
          />
        </div>
      </section>

      {/* Inline People Section (Contacts, Role, Department, Emails, Phones) */}
      {peopleSection}

      {/* Inline Channels Section (Gmail, WhatsApp, LINE Group) */}
      {channelsSection}

      {/* Compact Collapsible Addresses */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className={`${SECTION_TITLE_CLASS} flex items-center gap-1.5`}>
            <MapPin className="w-3 h-3 text-slate-500" />
            <span>Addresses</span>
            {addresses.length > 0 && (
              <span className="text-slate-500 tabular-nums font-normal">
                {addresses.length}
              </span>
            )}
          </h3>
          {!draftAddress && (
            <button
              type="button"
              onClick={onAddNewAddress}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Address
            </button>
          )}
        </div>

        {/* New Draft Address Form */}
        {draftAddress && (
          <div className="py-2.5 border-y border-[#3A3B3C]/60 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#C7F33C]">
                New Address (saved on Save)
              </span>
              <button
                type="button"
                onClick={() => onDraftAddressChange(null)}
                className="text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <AddressAutocomplete
              onAddressSelected={applyParsedAddressToDraft}
              placeholder="Search address via Google Maps..."
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="sm:col-span-2 space-y-1">
                <label className={`${FIELD_LABEL_CLASS} flex items-center gap-1`}>
                  <Building2 className="w-3 h-3 text-slate-500" />
                  <span>Company Name</span>
                </label>
                <input
                  type="text"
                  value={draftAddress.companyName ?? ""}
                  onChange={(e) =>
                    onDraftAddressChange({
                      ...draftAddress,
                      companyName: e.target.value,
                    })
                  }
                  placeholder={name || "Legal / billing company name"}
                  className={TONAL_INPUT_CLASS}
                />
              </div>
              <input
                type="text"
                value={draftAddress.title || ""}
                onChange={(e) =>
                  onDraftAddressChange({ ...draftAddress, title: e.target.value })
                }
                placeholder="Label (e.g. Headquarters)"
                className={TONAL_INPUT_CLASS}
              />
              <AddressTypeSelect
                value={draftAddress.type || "HEADQUARTERS"}
                onChange={(val) =>
                  onDraftAddressChange({ ...draftAddress, type: val })
                }
              />
              <input
                type="text"
                value={draftAddress.addressLine1 || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    addressLine1: e.target.value,
                  })
                }
                placeholder="Address line 1 *"
                className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
              />
              <input
                type="text"
                value={draftAddress.district || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    district: e.target.value,
                  })
                }
                placeholder="City / District"
                className={TONAL_INPUT_CLASS}
              />
              <input
                type="text"
                value={draftAddress.province || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    province: e.target.value,
                  })
                }
                placeholder="State / Province"
                className={TONAL_INPUT_CLASS}
              />
              <input
                type="text"
                value={draftAddress.postalCode || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    postalCode: e.target.value,
                  })
                }
                placeholder="Postal code"
                className={TONAL_INPUT_CLASS}
              />
              <input
                type="text"
                value={draftAddress.country || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    country: e.target.value,
                  })
                }
                placeholder="Country"
                className={TONAL_INPUT_CLASS}
              />
              <input
                type="text"
                value={draftAddress.taxId || ""}
                onChange={(e) =>
                  onDraftAddressChange({ ...draftAddress, taxId: e.target.value })
                }
                placeholder="Tax ID (optional)"
                className={TONAL_INPUT_CLASS}
              />
              <input
                type="text"
                value={draftAddress.branchNumber || ""}
                onChange={(e) =>
                  onDraftAddressChange({
                    ...draftAddress,
                    branchNumber: e.target.value,
                  })
                }
                placeholder="Branch no. (optional)"
                className={TONAL_INPUT_CLASS}
              />
            </div>
          </div>
        )}

        {addresses.length === 0 && !draftAddress ? (
          <p className="text-xs text-slate-500 py-1">No addresses saved yet.</p>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {addresses.map((addr) => {
              const isExpanded = expandedAddressIds.has(addr.id);
              const preview = summarizeAddress(addr);
              return (
                <div key={addr.id} className="py-2 first:pt-0 last:pb-0">
                  <div
                    onClick={() => toggleAddress(addr.id)}
                    className="flex items-center justify-between gap-2 cursor-pointer rounded-lg px-1 py-1 hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[12.5px] font-medium text-slate-100 truncate">
                            {addr.companyName || addr.title || addr.type}
                          </span>
                          {addr.companyName && addr.title && addr.title !== addr.companyName && (
                            <span className="text-[11px] text-slate-400 truncate">
                              · {addr.title}
                            </span>
                          )}
                          {addr.isDefault && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C] shrink-0">
                              Default
                            </span>
                          )}
                        </div>
                        {!isExpanded && preview && (
                          <p className="text-[11.5px] text-slate-400 truncate">
                            {preview}
                          </p>
                        )}
                      </div>
                    </div>
                    {addr.googleMapsUrl && (
                      <a
                        href={addr.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="p-1 text-slate-400 hover:text-[#C7F33C] transition-colors shrink-0"
                        title="Open Google Maps"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="mt-2 pl-5 pr-1 space-y-2">
                      <AddressAutocomplete
                        onAddressSelected={(p) =>
                          applyParsedAddressToExisting(addr.id, p)
                        }
                        placeholder="Search to replace address via Google Maps..."
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="sm:col-span-2 space-y-1">
                          <label className={`${FIELD_LABEL_CLASS} flex items-center gap-1`}>
                            <Building2 className="w-3 h-3 text-slate-500" />
                            <span>Company Name</span>
                          </label>
                          <input
                            type="text"
                            value={addr.companyName ?? ""}
                            onChange={(e) =>
                              onUpdateAddressField(
                                addr.id,
                                "companyName",
                                e.target.value
                              )
                            }
                            placeholder={name || "Legal / billing company name"}
                            className={TONAL_INPUT_CLASS}
                          />
                        </div>
                        <input
                          type="text"
                          value={addr.title || ""}
                          onChange={(e) =>
                            onUpdateAddressField(addr.id, "title", e.target.value)
                          }
                          placeholder="Label"
                          className={TONAL_INPUT_CLASS}
                        />
                        <AddressTypeSelect
                          value={addr.type}
                          onChange={(val) =>
                            onUpdateAddressField(addr.id, "type", val)
                          }
                        />
                        <input
                          type="text"
                          value={addr.addressLine1 || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "addressLine1",
                              e.target.value
                            )
                          }
                          placeholder="Address line 1 *"
                          className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
                        />
                        <input
                          type="text"
                          value={addr.addressLine2 || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "addressLine2",
                              e.target.value
                            )
                          }
                          placeholder="Address line 2"
                          className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
                        />
                        <input
                          type="text"
                          value={addr.district || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "district",
                              e.target.value
                            )
                          }
                          placeholder="City / District"
                          className={TONAL_INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={addr.province || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "province",
                              e.target.value
                            )
                          }
                          placeholder="State / Province"
                          className={TONAL_INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={addr.postalCode || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "postalCode",
                              e.target.value
                            )
                          }
                          placeholder="Postal code"
                          className={TONAL_INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={addr.country || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "country",
                              e.target.value
                            )
                          }
                          placeholder="Country"
                          className={TONAL_INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={addr.taxId || ""}
                          onChange={(e) =>
                            onUpdateAddressField(addr.id, "taxId", e.target.value)
                          }
                          placeholder="Tax ID"
                          className={TONAL_INPUT_CLASS}
                        />
                        <input
                          type="text"
                          value={addr.branchNumber || ""}
                          onChange={(e) =>
                            onUpdateAddressField(
                              addr.id,
                              "branchNumber",
                              e.target.value
                            )
                          }
                          placeholder="Branch no."
                          className={TONAL_INPUT_CLASS}
                        />
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        {!addr.isDefault ? (
                          <button
                            type="button"
                            onClick={() => onSetDefaultAddress(addr.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-[#C7F33C] transition-colors cursor-pointer"
                          >
                            <Star className="w-3 h-3" />
                            Set as default
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            Primary address
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteAddress(addr.id, addr.title)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Reusable Shipping Marks per Account */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className={`${SECTION_TITLE_CLASS} flex items-center gap-1.5`}>
            <Package className="w-3 h-3 text-slate-500" />
            <span>Shipping Marks</span>
            {shippingMarks.length > 0 && (
              <span className="text-slate-500 tabular-nums font-normal">
                {shippingMarks.length}
              </span>
            )}
          </h3>
          {onAddShippingMark && !isAddingShippingMark && (
            <button
              type="button"
              onClick={() => setIsAddingShippingMark(true)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Mark
            </button>
          )}
        </div>

        {isAddingShippingMark && onAddShippingMark && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newShippingMarkValue}
              onChange={(e) => setNewShippingMarkValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSaveNewShippingMark();
                } else if (e.key === "Escape") {
                  setIsAddingShippingMark(false);
                  setNewShippingMarkValue("");
                }
              }}
              placeholder="e.g. SB-EXPORT / C/NO. 1-UP"
              className={`${TONAL_INPUT_CLASS} flex-1`}
              autoFocus
            />
            <button
              type="button"
              disabled={isSavingShippingMark || !newShippingMarkValue.trim()}
              onClick={() => void handleSaveNewShippingMark()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#C7F33C] text-black text-xs font-semibold hover:bg-[#d7ff5b] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
            >
              {isSavingShippingMark && <Loader2 className="w-3 h-3 animate-spin" />}
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setIsAddingShippingMark(false);
                setNewShippingMarkValue("");
              }}
              className="px-2 py-1.5 text-[11px] text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </div>
        )}

        {shippingMarks.length === 0 && !isAddingShippingMark ? (
          <p className="text-xs text-slate-500 py-1">
            No shipping marks saved yet. Marks used in quotations are saved here automatically.
          </p>
        ) : (
          <div className="divide-y divide-[#3A3B3C]/60">
            {shippingMarks.map((item) => (
              <div
                key={item.id}
                className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[12.5px] font-medium text-slate-100 break-words">
                      {item.mark}
                    </span>
                    {item.isDefault && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C] shrink-0">
                        Default
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Used {item.usageCount} {item.usageCount === 1 ? "time" : "times"}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {onSetDefaultShippingMark && !item.isDefault && (
                    <button
                      type="button"
                      onClick={() => onSetDefaultShippingMark(item.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-[#C7F33C] hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                      title="Set as default shipping mark"
                    >
                      <Star className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onDeleteShippingMark && (
                    <button
                      type="button"
                      onClick={() => onDeleteShippingMark(item.id, item.mark)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                      title="Delete shipping mark"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
});
