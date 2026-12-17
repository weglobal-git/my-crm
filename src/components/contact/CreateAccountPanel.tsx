"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  User,
} from "lucide-react";
import { SlideOverPanel } from "@/components/ui/SlideOverPanel";
import { CountrySelect } from "@/components/ui/CountrySelect";
import { AccountTypeSelect } from "@/components/ui/AccountTypeSelect";
import { AddressTypeSelect } from "@/components/ui/AddressTypeSelect";
import { AddressAutocomplete } from "@/components/contact/AddressAutocomplete";
import { EmailInput, isValidEmail } from "@/components/ui/EmailInput";
import { PhoneInputWithCountry } from "@/components/ui/PhoneInputWithCountry";
import {
  ContactDepartmentSelect,
  ContactRoleSelect,
} from "@/components/ui/ContactTaxonomySelect";
import { getDefaultDepartmentForRole } from "@/lib/data/contact-taxonomy";
import { mergePhonesAtIndex } from "@/lib/phone-smart-parser";
import { useDialog } from "@/providers/DialogProvider";
import { createCompanySafe, CreateCompanyAddressInput } from "@/lib/actions/contact";
import type { CreateCompanyContactInput } from "@/lib/contact/account-people-invariant";
import { getReadableActionError, unwrapActionResult } from "@/lib/contact/action-result";
import { ContactType, ContactStatus } from "@prisma/client";

const TONAL_INPUT_CLASS =
  "w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors";

const FIELD_LABEL_CLASS = "text-[11px] font-medium text-slate-400";
const SECTION_TITLE_CLASS =
  "text-[11px] font-semibold uppercase tracking-wider text-slate-400";

export interface CreatedCompanyPayload {
  id: string;
  name: string;
  displayName?: string | null;
  status?: ContactStatus;
  type?: ContactType;
  country?: string | null;
  starRating?: number;
  revision?: string;
}

interface CreateAccountPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onAccountCreated: (account: CreatedCompanyPayload, mutationId?: string) => void;
}

interface AddressDraftItem extends CreateCompanyAddressInput {
  tempId: string;
}

interface PersonDraftItem {
  tempId: string;
  name: string;
  role: string;
  contactDepartment: string;
  email: string;
  phone: string;
  isNameAutoSynced: boolean;
}

const emptyPersonDraft = (defaultName = "", autoSync = false): PersonDraftItem => ({
  tempId: `person_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
  name: defaultName,
  role: "",
  contactDepartment: "",
  email: "",
  phone: "",
  isNameAutoSynced: autoSync,
});

const emptyAddressDraft = (
  defaultCountry: string,
  isDefault = false,
  index = 1,
  defaultCompanyName = ""
): AddressDraftItem => ({
  tempId: `addr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
  title: index === 1 ? "Headquarters" : `Address #${index}`,
  companyName: defaultCompanyName,
  type: index === 1 ? "HEADQUARTERS" : "BRANCH",
  taxId: "",
  branchNumber: index === 1 ? "00000" : "",
  addressLine1: "",
  addressLine2: "",
  subdistrict: "",
  district: "",
  province: "",
  postalCode: "",
  country: defaultCountry || "Thailand",
  googleMapsUrl: "",
  isDefault,
});

function summarizeAddress(addr: AddressDraftItem): string {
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

export function CreateAccountPanel({
  isOpen,
  onClose,
  onAccountCreated,
}: CreateAccountPanelProps) {
  const { toast, confirm } = useDialog();

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Account Profile Fields
  const [displayName, setDisplayName] = useState("");
  const [name, setName] = useState("");
  const [phones, setPhones] = useState<string[]>([""]);
  const [emails, setEmails] = useState<string[]>([""]);
  const [accountType, setAccountType] = useState<ContactType>("CUSTOMER");
  const [country, setCountry] = useState("Thailand");
  const [notes, setNotes] = useState("");

  // People (Contacts): every Account requires at least 1 active contact person
  const [people, setPeople] = useState<PersonDraftItem[]>(() => [
    emptyPersonDraft("", true),
  ]);

  // Optional Multiple Addresses (clean collapsed/on-demand rhythm matching AccountProfileSection)
  const [addresses, setAddresses] = useState<AddressDraftItem[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const isAddressExpanded = (tempId: string) => expandedIds.has(tempId);

  const toggleAddressExpand = (tempId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  };

  const handleDisplayNameChange = (val: string) => {
    const prevDisplay = displayName;
    setDisplayName(val);
    setPeople((prev) =>
      prev.map((p, idx) =>
        idx === 0 && p.isNameAutoSynced ? { ...p, name: val } : p
      )
    );
    // Keep Legal / Official Name empty until user types, or sync address companyName fallback
    if (!name && prevDisplay !== val) {
      setAddresses((prev) =>
        prev.map((a) =>
          !a.companyName || a.companyName === prevDisplay
            ? { ...a, companyName: val }
            : a
        )
      );
    }
  };

  const handleAccountNameChange = (val: string) => {
    const prevName = name;
    setName(val);
    setAddresses((prev) =>
      prev.map((a) =>
        !a.companyName || a.companyName === prevName || a.companyName === displayName
          ? { ...a, companyName: val }
          : a
      )
    );
  };

  const handlePersonChange = (
    index: number,
    field: "name" | "role" | "contactDepartment" | "email" | "phone",
    value: string
  ) => {
    setPeople((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      const autoDept =
        field === "role" && !current.contactDepartment.trim()
          ? getDefaultDepartmentForRole(value)
          : null;
      next[index] = {
        ...current,
        [field]: value,
        ...(autoDept ? { contactDepartment: autoDept } : {}),
        ...(field === "name" ? { isNameAutoSynced: false } : {}),
      };
      return next;
    });
  };

  const handleAddPerson = () => {
    setPeople((prev) => [...prev, emptyPersonDraft("", false)]);
  };

  const handleRemovePerson = (index: number) => {
    if (people.length <= 1) {
      return toast({
        title: "Cannot Remove",
        description: "Every account must have at least 1 contact person.",
        type: "warning",
      });
    }
    setPeople((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAccountCountryChange = (val: string) => {
    setCountry(val);
    setAddresses((prev) =>
      prev.map((a, idx) =>
        idx === 0 && !a.addressLine1 ? { ...a, country: val } : a
      )
    );
  };

  const handleAddAddress = () => {
    const newDraft = emptyAddressDraft(
      country,
      addresses.length === 0,
      addresses.length + 1,
      name.trim() || displayName.trim()
    );
    setAddresses((prev) => [...prev, newDraft]);
    setExpandedIds((prev) => new Set(prev).add(newDraft.tempId));
  };

  const handleRemoveAddress = async (index: number) => {
    const target = addresses[index];
    if (!target) return;

    const hasContent = Boolean(
      target.addressLine1.trim() ||
        target.district?.trim() ||
        target.province?.trim() ||
        target.taxId?.trim()
    );
    if (hasContent) {
      const ok = await confirm({
        title: "Remove Address?",
        description: `Remove ${target.title || "this address"}?`,
        confirmText: "Remove",
        cancelText: "Cancel",
        variant: "danger",
      });
      if (!ok) return;
    }

    const wasDefault = target.isDefault;
    setAddresses((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      if (wasDefault && filtered.length > 0) {
        filtered[0] = { ...filtered[0], isDefault: true };
      }
      return filtered;
    });
  };

  const handleSetMainAddress = (index: number) => {
    setAddresses((prev) =>
      prev.map((a, i) => ({
        ...a,
        isDefault: i === index,
      }))
    );
  };

  const handleAddressChange = (
    index: number,
    field: keyof CreateCompanyAddressInput,
    value: string | boolean
  ) => {
    setAddresses((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleClearAddress = (index: number) => {
    setAddresses((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current) return prev;
      next[index] = {
        ...emptyAddressDraft(
          country || "Thailand",
          current.isDefault,
          index + 1,
          name.trim() || displayName.trim()
        ),
        tempId: current.tempId,
      };
      return next;
    });
  };

  const resetForm = useCallback(() => {
    setDisplayName("");
    setName("");
    setPhones([""]);
    setEmails([""]);
    setAccountType("CUSTOMER");
    setCountry("Thailand");
    setNotes("");
    setPeople([emptyPersonDraft("", true)]);
    setAddresses([]);
    setExpandedIds(new Set());
  }, []);

  useEffect(() => {
    if (!isOpen) {
      const timer = setTimeout(() => {
        resetForm();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isOpen, resetForm]);

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      return toast({
        title: "Validation",
        description: "Display name is required.",
        type: "warning",
      });
    }
    if (!name.trim()) {
      return toast({
        title: "Validation",
        description: "Legal / official name is required.",
        type: "warning",
      });
    }
    const validEmails = emails.map((em) => em.trim()).filter(Boolean);
    const invalidEmail = validEmails.find((em) => !isValidEmail(em));
    if (invalidEmail) {
      return toast({
        title: "Invalid Email",
        description: `"${invalidEmail}" is not a valid email address.`,
        type: "warning",
      });
    }
    const validPhones = phones.map((ph) => ph.trim()).filter(Boolean);

    const validPeople: CreateCompanyContactInput[] = people
      .filter((p) => p.name.trim())
      .map((p) => ({
        name: p.name.trim(),
        role: p.role.trim() || undefined,
        contactDepartment: p.contactDepartment.trim() || undefined,
        email: p.email.trim() || undefined,
        emails: p.email.trim() ? [p.email.trim()] : undefined,
        phone: p.phone.trim() || undefined,
        phones: p.phone.trim() ? [p.phone.trim()] : undefined,
      }));
    if (validPeople.length === 0) {
      return toast({
        title: "Validation",
        description: "At least 1 contact person name is required.",
        type: "warning",
      });
    }
    const invalidPersonEmail = validPeople.find(
      (p) => p.email && !isValidEmail(p.email)
    );
    if (invalidPersonEmail?.email) {
      return toast({
        title: "Invalid Email",
        description: `"${invalidPersonEmail.email}" is not a valid contact email address.`,
        type: "warning",
      });
    }

    const partialIncompleteAddr = addresses.find(
      (a) =>
        !a.addressLine1.trim() &&
        Boolean(
          a.district?.trim() ||
            a.province?.trim() ||
            a.postalCode?.trim() ||
            a.taxId?.trim()
        )
    );
    if (partialIncompleteAddr) {
      return toast({
        title: "Validation",
        description: `Address line 1 is required for ${partialIncompleteAddr.title || "an address"}.`,
        type: "warning",
      });
    }

    const validAddresses = addresses
      .filter((a) => a.addressLine1.trim())
      .map((a) => ({
        title: a.title?.trim() || "Headquarters",
        companyName: a.companyName?.trim() || name.trim() || undefined,
        type: a.type || "HEADQUARTERS",
        taxId: a.taxId?.trim() || undefined,
        branchNumber: a.branchNumber?.trim() || undefined,
        addressLine1: a.addressLine1.trim(),
        addressLine2: a.addressLine2?.trim() || undefined,
        subdistrict: a.subdistrict?.trim() || undefined,
        district: a.district?.trim() || undefined,
        province: a.province?.trim() || undefined,
        postalCode: a.postalCode?.trim() || undefined,
        country: a.country?.trim() || country.trim() || "Thailand",
        googleMapsUrl: a.googleMapsUrl?.trim() || undefined,
        isDefault: !!a.isDefault,
      }));

    setIsSubmitting(true);
    const mutationId = `create_acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      const created = unwrapActionResult(
        await createCompanySafe(
          {
            displayName: displayName.trim(),
            name: name.trim(),
            phone: validPhones[0] || undefined,
            email: validEmails[0] || undefined,
            phones: validPhones.length > 0 ? validPhones : undefined,
            emails: validEmails.length > 0 ? validEmails : undefined,
            type: accountType,
            country: country.trim() || "Thailand",
            notes: notes.trim() || undefined,
            contacts: validPeople,
            addresses: validAddresses.length > 0 ? validAddresses : undefined,
          },
          mutationId
        )
      );

      toast({
        title: "Account Created",
        description: `Successfully registered ${created.displayName || created.name}`,
        type: "success",
      });

      resetForm();
      onClose();
      onAccountCreated(created, mutationId);
    } catch (err: unknown) {
      const msg = getReadableActionError(err, "Failed to create account");
      toast({ title: "Error", description: msg, type: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SlideOverPanel
      isOpen={isOpen}
      onClose={handleClose}
      title="Add New Account"
      subtitle="Register account profile, primary contact, and addresses"
      widthClass="w-[600px]"
      noBodyPadding={true}
      headerRight={
        <button
          type="button"
          onClick={() => {
            const formEl = document.getElementById(
              "create-account-form"
            ) as HTMLFormElement | null;
            if (formEl) formEl.requestSubmit();
          }}
          disabled={isSubmitting}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#C7F33C] text-[#111111] hover:bg-[#d7ff5b] transition-colors disabled:opacity-40 cursor-pointer"
        >
          {isSubmitting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#111111]" />
          ) : (
            <Plus className="w-3.5 h-3.5 text-[#111111]" />
          )}
          <span>Create Account</span>
        </button>
      }
    >
      <form
        id="create-account-form"
        onSubmit={handleSubmit}
        className="flex-1 overflow-y-auto custom-scrollbar flex flex-col px-4 py-3.5 pb-10 space-y-4 bg-[#252728]"
      >
        {/* Company Profile (Flat /radar Canvas — Exact Parity with AccountProfileSection) */}
        <section className="space-y-2.5">
          <h3 className={SECTION_TITLE_CLASS}>Company Profile</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className={FIELD_LABEL_CLASS}>
                Display Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => handleDisplayNameChange(e.target.value)}
                placeholder="Short display name"
                required
                className={TONAL_INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className={FIELD_LABEL_CLASS}>
                Legal / Official Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => handleAccountNameChange(e.target.value)}
                placeholder="Registered company name"
                required
                className={TONAL_INPUT_CLASS}
              />
            </div>
            <div className="space-y-1">
              <label className={FIELD_LABEL_CLASS}>Country</label>
              <CountrySelect
                value={country}
                onChange={handleAccountCountryChange}
                placeholder="Select country..."
              />
            </div>
            <div className="space-y-1">
              <label className={FIELD_LABEL_CLASS}>Type</label>
              <AccountTypeSelect
                value={accountType}
                onChange={setAccountType}
              />
            </div>
          </div>
        </section>

        {/* Contact & Channels */}
        <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-3">
          <h3 className={SECTION_TITLE_CLASS}>Contact &amp; Channels</h3>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className={FIELD_LABEL_CLASS}>
                Emails{" "}
                <span className="text-slate-500 font-normal">
                  · matches Gmail automatically
                </span>
              </span>
              <button
                type="button"
                onClick={() => setEmails((prev) => [...prev, ""])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            </div>
            <div className="space-y-1.5">
              {emails.map((emailVal, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <div className="flex-1 min-w-0">
                    <EmailInput
                      value={emailVal}
                      onChange={(val) => {
                        const next = [...emails];
                        next[idx] = val;
                        setEmails(next);
                      }}
                      placeholder="customer@company.com"
                    />
                  </div>
                  {emails.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setEmails((prev) => prev.filter((_, i) => i !== idx))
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
              <span className={FIELD_LABEL_CLASS}>
                Phones{" "}
                <span className="text-slate-500 font-normal">
                  · suggested in WhatsApp
                </span>
              </span>
              <button
                type="button"
                onClick={() => setPhones((prev) => [...prev, ""])}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            </div>
            <div className="space-y-1.5">
              {phones.map((phoneVal, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <div className="flex-1 min-w-0">
                    <PhoneInputWithCountry
                      value={phoneVal}
                      defaultCountryQuery={country}
                      onChange={(val) => {
                        const next = [...phones];
                        next[idx] = val;
                        setPhones(next);
                      }}
                      onMultiPaste={(pastedPhones) => {
                        setPhones((prev) =>
                          mergePhonesAtIndex(prev, idx, pastedPhones)
                        );
                      }}
                      placeholder="Phone number or paste multiple"
                    />
                  </div>
                  {phones.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPhones((prev) => prev.filter((_, i) => i !== idx))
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
        </section>

        {/* People (Required >= 1 contact person, flat hairline list) */}
        <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className={`${SECTION_TITLE_CLASS} flex items-center gap-1.5`}>
              <User className="w-3 h-3 text-slate-500" />
              <span>People</span>
              <span className="text-slate-500 tabular-nums font-normal">
                {people.length}
              </span>
              <span className="text-rose-400">*</span>
            </h3>
            <button
              type="button"
              onClick={handleAddPerson}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Person
            </button>
          </div>

          <div className="divide-y divide-[#3A3B3C]/60">
            {people.map((person, idx) => (
              <div
                key={person.tempId}
                className="py-2.5 first:pt-0 last:pb-0 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] font-medium text-slate-200">
                      {idx === 0 ? "Primary Contact" : `Contact #${idx + 1}`}
                    </span>
                    {idx === 0 && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C]">
                        Required
                      </span>
                    )}
                  </div>
                  {people.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemovePerson(idx)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                      title="Remove contact person"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1 sm:col-span-2">
                    <label className={FIELD_LABEL_CLASS}>
                      Full Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      value={person.name}
                      onChange={(e) =>
                        handlePersonChange(idx, "name", e.target.value)
                      }
                      placeholder={
                        idx === 0
                          ? "Auto-fills from Display Name"
                          : "e.g. Olga Ivanova"
                      }
                      required={idx === 0}
                      className={TONAL_INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className={FIELD_LABEL_CLASS}>Role / Title</label>
                    <ContactRoleSelect
                      value={person.role}
                      onChange={(val) => handlePersonChange(idx, "role", val)}
                      placeholder="Select role..."
                    />
                  </div>
                  <div className="space-y-1">
                    <label className={FIELD_LABEL_CLASS}>Department</label>
                    <ContactDepartmentSelect
                      value={person.contactDepartment}
                      onChange={(val) =>
                        handlePersonChange(idx, "contactDepartment", val)
                      }
                      placeholder="Select department..."
                    />
                  </div>
                  <div className="space-y-1">
                    <label className={FIELD_LABEL_CLASS}>Email</label>
                    <EmailInput
                      value={person.email}
                      onChange={(val) => handlePersonChange(idx, "email", val)}
                      placeholder={
                        idx === 0
                          ? "Inherits Account email if blank"
                          : "person@company.com"
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <label className={FIELD_LABEL_CLASS}>Phone</label>
                    <PhoneInputWithCountry
                      value={person.phone}
                      defaultCountryQuery={country}
                      onChange={(val) => handlePersonChange(idx, "phone", val)}
                      placeholder={
                        idx === 0
                          ? "Inherits Account phone if blank"
                          : "Phone number"
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Compact Notes */}
        <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
          <label className={SECTION_TITLE_CLASS}>Notes</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Key commercial notes, shipping terms, or preferences..."
            className={`${TONAL_INPUT_CLASS} resize-y min-h-[56px]`}
          />
        </section>

        {/* Compact Collapsible Addresses (Exact Parity with AccountProfileSection) */}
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
            <button
              type="button"
              onClick={handleAddAddress}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Address
            </button>
          </div>

          {addresses.length === 0 ? (
            <p className="text-xs text-slate-500 py-1">
              No addresses added yet. Click &ldquo;Add Address&rdquo; to register billing or shipping entities.
            </p>
          ) : (
            <div className="divide-y divide-[#3A3B3C]/60">
              {addresses.map((addr, idx) => {
                const isExpanded = isAddressExpanded(addr.tempId);
                const preview = summarizeAddress(addr);

                return (
                  <div key={addr.tempId} className="py-2 first:pt-0 last:pb-0">
                    <div
                      onClick={() => toggleAddressExpand(addr.tempId)}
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
                            {addr.companyName &&
                              addr.title &&
                              addr.title !== addr.companyName && (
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
                    </div>

                    {isExpanded && (
                      <div className="mt-2 pl-5 pr-1 space-y-2">
                        <AddressAutocomplete
                          key={addr.tempId}
                          onAddressSelected={(parsed) => {
                            if (parsed.addressLine1)
                              handleAddressChange(idx, "addressLine1", parsed.addressLine1);
                            if (parsed.subdistrict)
                              handleAddressChange(idx, "subdistrict", parsed.subdistrict);
                            if (parsed.district)
                              handleAddressChange(idx, "district", parsed.district);
                            if (parsed.province)
                              handleAddressChange(idx, "province", parsed.province);
                            if (parsed.postalCode)
                              handleAddressChange(idx, "postalCode", parsed.postalCode);
                            if (parsed.country)
                              handleAddressChange(idx, "country", parsed.country);
                            if (parsed.googleMapsUrl)
                              handleAddressChange(idx, "googleMapsUrl", parsed.googleMapsUrl);
                            if (
                              parsed.title &&
                              (!addr.title ||
                                addr.title.startsWith("Headquarters") ||
                                addr.title.startsWith("Address #"))
                            ) {
                              handleAddressChange(idx, "title", parsed.title);
                            }
                            toast({
                              title: "Address Auto-filled",
                              description: "Details populated from Google Places.",
                              type: "success",
                            });
                          }}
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
                              value={addr.companyName || ""}
                              onChange={(e) =>
                                handleAddressChange(idx, "companyName", e.target.value)
                              }
                              placeholder={name || "Legal / billing company name"}
                              className={TONAL_INPUT_CLASS}
                            />
                          </div>

                          <input
                            type="text"
                            value={addr.title || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "title", e.target.value)
                            }
                            placeholder="Label (e.g. Headquarters)"
                            className={TONAL_INPUT_CLASS}
                          />
                          <AddressTypeSelect
                            value={addr.type || "HEADQUARTERS"}
                            onChange={(val) => handleAddressChange(idx, "type", val)}
                          />

                          <input
                            type="text"
                            value={addr.addressLine1}
                            onChange={(e) =>
                              handleAddressChange(idx, "addressLine1", e.target.value)
                            }
                            placeholder="Address line 1 *"
                            className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
                          />
                          <input
                            type="text"
                            value={addr.addressLine2 || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "addressLine2", e.target.value)
                            }
                            placeholder="Address line 2"
                            className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
                          />

                          <input
                            type="text"
                            value={addr.district || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "district", e.target.value)
                            }
                            placeholder="City / District"
                            className={TONAL_INPUT_CLASS}
                          />
                          <input
                            type="text"
                            value={addr.province || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "province", e.target.value)
                            }
                            placeholder="State / Province"
                            className={TONAL_INPUT_CLASS}
                          />
                          <input
                            type="text"
                            value={addr.postalCode || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "postalCode", e.target.value)
                            }
                            placeholder="Postal code"
                            className={TONAL_INPUT_CLASS}
                          />
                          <CountrySelect
                            value={addr.country || country || "Thailand"}
                            onChange={(val) => handleAddressChange(idx, "country", val)}
                            placeholder="Country"
                          />
                          <input
                            type="text"
                            value={addr.taxId || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "taxId", e.target.value)
                            }
                            placeholder="Tax ID (optional)"
                            className={TONAL_INPUT_CLASS}
                          />
                          <input
                            type="text"
                            value={addr.branchNumber || ""}
                            onChange={(e) =>
                              handleAddressChange(idx, "branchNumber", e.target.value)
                            }
                            placeholder="Branch no. (optional)"
                            className={TONAL_INPUT_CLASS}
                          />
                        </div>

                        <div className="flex items-center justify-between pt-1">
                          {!addr.isDefault ? (
                            <button
                              type="button"
                              onClick={() => handleSetMainAddress(idx)}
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
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleClearAddress(idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Clear
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveAddress(idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </form>
    </SlideOverPanel>
  );
}
