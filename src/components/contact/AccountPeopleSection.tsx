"use client";

import React, { useMemo, useState } from "react";
import useSWR from "swr";
import {
  ChevronDown,
  ChevronRight,
  History,
  Loader2,
  Mail,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import type {
  AccountOverviewResult,
  OverviewContactLog,
} from "@/lib/actions/contact";
import { getContactSystemLogsKey } from "@/lib/contact/account-cache-keys";
import { fetchContactSystemLogsGet } from "@/lib/pipeline-drawer-fetchers";
import { EmailInput } from "@/components/ui/EmailInput";
import { PhoneInputWithCountry } from "@/components/ui/PhoneInputWithCountry";
import {
  ContactDepartmentSelect,
  ContactRoleSelect,
} from "@/components/ui/ContactTaxonomySelect";
import { getDefaultDepartmentForRole } from "@/lib/data/contact-taxonomy";
import { mergePhonesAtIndex } from "@/lib/phone-smart-parser";
import { matchesSmartSearch, prepareSmartSearchQuery } from "@/lib/smart-search";

const TONAL_INPUT_CLASS =
  "w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 px-2.5 py-1.5 text-[13px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors";

export interface PersonFormState {
  name: string;
  role: string;
  contactDepartment: string;
  emails: string[];
  phones: string[];
}

export interface AccountPeopleSectionProps {
  contacts: AccountOverviewResult["contacts"];
  accountCountry?: string | null;
  searchQuery?: string;
  embedded?: boolean;
  isAddingPerson: boolean;
  onStartAddPerson?: () => void;
  onCancelAddPerson: () => void;
  onCreatePerson: (input: PersonFormState) => Promise<boolean>;
  isSavingNewPerson: boolean;
  personDrafts: Record<string, PersonFormState>;
  onUpdatePersonDraft: (
    contact: AccountOverviewResult["contacts"][number],
    patch: Partial<PersonFormState>
  ) => void;
  onDeletePerson: (personId: string, personName: string) => Promise<void>;
  initialExpandedPersonId?: string | null;
}

function formatShortDateTime(date: Date | string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(date));
}

function ContactHistoryInline({ contactId }: { contactId: string }) {
  const { data: logs, isLoading } = useSWR<OverviewContactLog[]>(
    getContactSystemLogsKey(contactId),
    () => fetchContactSystemLogsGet(contactId),
    { revalidateOnFocus: false, dedupingInterval: 10_000 }
  );

  if (isLoading && !logs) {
    return (
      <div className="py-3 flex items-center justify-center gap-2 text-[11px] text-[#9AA0A6]">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C7F33C]" />
        <span>Loading history...</span>
      </div>
    );
  }

  if (!logs || logs.length === 0) {
    return (
      <p className="py-2 text-[11.5px] text-[#6E7379] text-center">
        No changes recorded yet.
      </p>
    );
  }

  return (
    <div className="space-y-1.5 max-h-52 overflow-y-auto custom-scrollbar pt-1">
      {logs.map((log) => (
        <div
          key={log.id}
          className="rounded-lg bg-[#252728] px-2.5 py-2 space-y-0.5"
        >
          <div className="text-[10.5px] text-[#9AA0A6]">
            <span className="font-medium text-[#E8EAED]">
              {log.user?.name || "System"}
            </span>{" "}
            · {formatShortDateTime(log.createdAt)}
          </div>
          <p className="text-[11.5px] text-[#BDC1C6] whitespace-pre-wrap">
            {log.summary}
          </p>
        </div>
      ))}
    </div>
  );
}

export function buildInitialPersonForm(
  c: AccountOverviewResult["contacts"][number]
): PersonFormState {
  const emails =
    Array.isArray(c.emails) && c.emails.length > 0
      ? [...c.emails]
      : c.email
      ? [c.email]
      : [""];
  const phones =
    Array.isArray(c.phones) && c.phones.length > 0
      ? [...c.phones]
      : c.phone
      ? [c.phone]
      : [""];
  return {
    name: c.name || "",
    role: c.role || "",
    contactDepartment: c.contactDepartment || "",
    emails,
    phones,
  };
}

export function isPersonFormEqual(a: PersonFormState, b: PersonFormState): boolean {
  const cleanList = (arr: string[]) => arr.map((v) => v.trim()).filter(Boolean);
  const aEmails = cleanList(a.emails);
  const bEmails = cleanList(b.emails);
  const aPhones = cleanList(a.phones);
  const bPhones = cleanList(b.phones);
  return (
    a.name.trim() === b.name.trim() &&
    a.role.trim() === b.role.trim() &&
    a.contactDepartment.trim() === b.contactDepartment.trim() &&
    aEmails.length === bEmails.length &&
    aEmails.every((v, idx) => v === bEmails[idx]) &&
    aPhones.length === bPhones.length &&
    aPhones.every((v, idx) => v === bPhones[idx])
  );
}

export const AccountPeopleSection = React.memo(function AccountPeopleSection({
  contacts,
  accountCountry = null,
  searchQuery = "",
  embedded = false,
  isAddingPerson,
  onStartAddPerson,
  onCancelAddPerson,
  onCreatePerson,
  isSavingNewPerson,
  personDrafts,
  onUpdatePersonDraft,
  onDeletePerson,
  initialExpandedPersonId = null,
}: AccountPeopleSectionProps) {
  const [inlineSearch, setInlineSearch] = useState("");
  const effectiveSearch = searchQuery || inlineSearch;
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    initialExpandedPersonId ? new Set([initialExpandedPersonId]) : new Set()
  );
  const [showLogsById, setShowLogsById] = useState<Record<string, boolean>>({});

  // Add new person form state
  const [newForm, setNewForm] = useState<PersonFormState>({
    name: "",
    role: "",
    contactDepartment: "",
    emails: [""],
    phones: [""],
  });

  const activeContactsCount = useMemo(
    () => contacts.filter((c) => c.isActive).length,
    [contacts]
  );

  const filteredContacts = useMemo(() => {
    const prepared = prepareSmartSearchQuery(effectiveSearch);
    if (prepared.tokens.length === 0) return contacts;
    return contacts.filter((c) =>
      matchesSmartSearch(
        [
          c.name,
          c.role,
          c.contactDepartment,
          c.email,
          c.phone,
          ...(Array.isArray(c.emails) ? c.emails : []),
          ...(Array.isArray(c.phones) ? c.phones : []),
        ],
        prepared
      )
    );
  }, [contacts, effectiveSearch]);

  const toggleExpand = (contact: AccountOverviewResult["contacts"][number]) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(contact.id)) {
        next.delete(contact.id);
      } else {
        next.add(contact.id);
      }
      return next;
    });
  };

  const updateDraft = (
    contact: AccountOverviewResult["contacts"][number],
    patch: Partial<PersonFormState>
  ) => {
    onUpdatePersonDraft(contact, patch);
  };

  const handleSubmitNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onCreatePerson(newForm);
    if (ok) {
      setNewForm({
        name: "",
        role: "",
        contactDepartment: "",
        emails: [""],
        phones: [""],
      });
    }
  };

  return (
    <section
      id="account-people-section"
      className={
        embedded
          ? "pt-4 border-t border-[#3A3B3C]/60 space-y-2.5 scroll-mt-3"
          : "flex flex-col px-4 py-3.5 pb-8 space-y-3.5"
      }
    >
      {embedded && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Users className="w-3 h-3 text-slate-500" />
            <span>People</span>
            {contacts.length > 0 && (
              <span className="text-slate-500 tabular-nums font-normal">
                {contacts.length}
              </span>
            )}
          </h3>
          {onStartAddPerson && !isAddingPerson && (
            <button
              type="button"
              onClick={onStartAddPerson}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C] hover:text-[#d7ff5b] transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Add Person
            </button>
          )}
        </div>
      )}

      {embedded && contacts.length > 4 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={inlineSearch}
            onChange={(e) => setInlineSearch(e.target.value)}
            placeholder="Filter people..."
            className="w-full rounded-lg bg-[#2C2E30] border border-[#3A3B3C]/80 pl-8 pr-7 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] transition-colors"
          />
          {inlineSearch && (
            <button
              type="button"
              onClick={() => setInlineSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Flat Inline Add Person Form */}
      {isAddingPerson && (
        <form
          onSubmit={handleSubmitNew}
          className="pb-3.5 border-b border-[#3A3B3C]/60 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#C7F33C]">
              New Contact Person
            </span>
            <button
              type="button"
              onClick={onCancelAddPerson}
              className="p-1 text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={newForm.name}
              onChange={(e) =>
                setNewForm((p) => ({ ...p, name: e.target.value }))
              }
              placeholder="Full name *"
              className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
              autoFocus
            />
            <ContactRoleSelect
              value={newForm.role}
              onChange={(val) =>
                setNewForm((p) => {
                  const autoDept =
                    !p.contactDepartment.trim()
                      ? getDefaultDepartmentForRole(val)
                      : null;
                  return {
                    ...p,
                    role: val,
                    ...(autoDept ? { contactDepartment: autoDept } : {}),
                  };
                })
              }
              placeholder="Role / Title"
            />
            <ContactDepartmentSelect
              value={newForm.contactDepartment}
              onChange={(val) =>
                setNewForm((p) => ({ ...p, contactDepartment: val }))
              }
              placeholder="Department"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#9AA0A6]">
                Email
              </span>
              <button
                type="button"
                onClick={() =>
                  setNewForm((p) => ({ ...p, emails: [...p.emails, ""] }))
                }
                className="text-[11px] font-medium text-[#C7F33C] cursor-pointer inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            {newForm.emails.map((em, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <EmailInput
                    value={em}
                    onChange={(val) => {
                      const next = [...newForm.emails];
                      next[idx] = val;
                      setNewForm((p) => ({ ...p, emails: next }));
                    }}
                    placeholder="name@company.com"
                  />
                </div>
                {newForm.emails.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setNewForm((p) => ({
                        ...p,
                        emails: p.emails.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 text-[#9AA0A6] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#9AA0A6]">
                Phone
              </span>
              <button
                type="button"
                onClick={() =>
                  setNewForm((p) => ({ ...p, phones: [...p.phones, ""] }))
                }
                className="text-[11px] font-medium text-[#C7F33C] cursor-pointer inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> Add
              </button>
            </div>
            {newForm.phones.map((ph, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <PhoneInputWithCountry
                    value={ph}
                    defaultCountryQuery={accountCountry}
                    onChange={(val) => {
                      const next = [...newForm.phones];
                      next[idx] = val;
                      setNewForm((p) => ({ ...p, phones: next }));
                    }}
                    onMultiPaste={(pastedPhones) => {
                      setNewForm((p) => ({
                        ...p,
                        phones: mergePhonesAtIndex(p.phones, idx, pastedPhones),
                      }));
                    }}
                    placeholder="Phone number or paste multiple"
                  />
                </div>
                {newForm.phones.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setNewForm((p) => ({
                        ...p,
                        phones: p.phones.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 text-[#9AA0A6] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancelAddPerson}
              className="px-3 py-1.5 rounded-full text-xs text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSavingNewPerson || !newForm.name.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#C7F33C] text-[#111111] text-xs font-semibold hover:bg-[#d7ff5b] disabled:opacity-40 cursor-pointer"
            >
              {isSavingNewPerson && <Loader2 className="w-3 h-3 animate-spin" />}
              Add Person
            </button>
          </div>
        </form>
      )}

      {/* Flat Contact List (/radar hairline rhythm) */}
      {filteredContacts.length === 0 ? (
        <div className={embedded ? "py-2 text-xs text-slate-500" : "py-10 text-center space-y-1"}>
          {embedded ? (
            effectiveSearch.trim()
              ? "No matching contacts."
              : "No contact persons yet."
          ) : (
            <>
              <p className="text-[13px] font-medium text-slate-200">
                {effectiveSearch.trim()
                  ? "No matching contacts"
                  : "No contact persons yet"}
              </p>
              <p className="text-xs text-slate-400">
                Add a contact email or phone to sync Gmail and WhatsApp automatically.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="divide-y divide-[#3A3B3C]/45">
          {filteredContacts.map((contact) => {
            const isExpanded = expandedIds.has(contact.id);
            const initialForm = buildInitialPersonForm(contact);
            const form = personDrafts[contact.id] ?? initialForm;
            const isDirty = Boolean(
              personDrafts[contact.id] && !isPersonFormEqual(form, initialForm)
            );
            const primaryEmail =
              contact.emails?.[0] || contact.email || null;
            const primaryPhone =
              contact.phones?.[0] || contact.phone || null;
            const showingLogs = Boolean(showLogsById[contact.id]);

            return (
              <div key={contact.id}>
                <div
                  onClick={() => toggleExpand(contact)}
                  className="flex items-center gap-3 py-2.5 px-1 -mx-1 rounded-lg cursor-pointer hover:bg-white/[0.03] transition-colors"
                >
                  <div className="w-8 h-8 rounded-full bg-[#303134] border border-[#3A3B3C]/80 shrink-0 overflow-hidden flex items-center justify-center">
                    {contact.image ? (
                      <img
                        src={contact.image}
                        alt={contact.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User className="w-4 h-4 text-slate-300" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-medium text-slate-100 truncate">
                        {contact.name}
                      </span>
                      {contact.role && (
                        <span className="text-[11px] text-slate-400 truncate">
                          · {contact.role}
                        </span>
                      )}
                      {contact.contactDepartment && (
                        <span className="text-[11px] text-slate-500 truncate">
                          · {contact.contactDepartment}
                        </span>
                      )}
                      {contact.department?.name && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-slate-300 shrink-0">
                          {contact.department.name}
                        </span>
                      )}
                      {isDirty && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#C7F33C] shrink-0"
                          title="Unsaved changes"
                        />
                      )}
                    </div>
                    {!isExpanded && (primaryEmail || primaryPhone) && (
                      <div className="flex items-center gap-3 text-[11.5px] text-slate-400 mt-0.5 truncate">
                        {primaryEmail && (
                          <span className="inline-flex items-center gap-1 truncate">
                            <Mail className="w-3 h-3 shrink-0 text-slate-500" />
                            <span className="truncate">{primaryEmail}</span>
                          </span>
                        )}
                        {primaryPhone && (
                          <span className="inline-flex items-center gap-1 shrink-0">
                            <Phone className="w-3 h-3 shrink-0 text-slate-500" />
                            <span>{primaryPhone}</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                </div>

                {isExpanded && (
                  <div className="pl-11 pr-1 pb-3 pt-1.5 space-y-2.5">
                    {contact.isMasked && (
                      <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Email &amp; phone masked by department policy.
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={form.name}
                        onChange={(e) =>
                          updateDraft(contact, { name: e.target.value })
                        }
                        placeholder="Full name *"
                        className={`${TONAL_INPUT_CLASS} sm:col-span-2`}
                      />
                      <ContactRoleSelect
                        value={form.role}
                        onChange={(val) => {
                          const autoDept =
                            !form.contactDepartment.trim()
                              ? getDefaultDepartmentForRole(val)
                              : null;
                          updateDraft(contact, {
                            role: val,
                            ...(autoDept ? { contactDepartment: autoDept } : {}),
                          });
                        }}
                        placeholder="Role / Title"
                      />
                      <ContactDepartmentSelect
                        value={form.contactDepartment}
                        onChange={(val) =>
                          updateDraft(contact, {
                            contactDepartment: val,
                          })
                        }
                        placeholder="Department"
                      />
                    </div>

                    {!contact.isMasked && (
                      <>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[#9AA0A6]">
                              Emails
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(contact, {
                                  emails: [...form.emails, ""],
                                })
                              }
                              className="text-[11px] font-medium text-[#C7F33C] cursor-pointer inline-flex items-center gap-0.5"
                            >
                              <Plus className="w-3 h-3" /> Add
                            </button>
                          </div>
                          {form.emails.map((em, idx) => (
                            <div key={idx} className="flex items-center gap-1.5">
                              <div className="flex-1 min-w-0">
                                <EmailInput
                                  value={em}
                                  onChange={(val) => {
                                    const next = [...form.emails];
                                    next[idx] = val;
                                    updateDraft(contact, { emails: next });
                                  }}
                                  placeholder="name@company.com"
                                />
                              </div>
                              {form.emails.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(contact, {
                                      emails: form.emails.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                  className="p-1.5 text-[#9AA0A6] hover:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[#9AA0A6]">
                              Phones
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(contact, {
                                  phones: [...form.phones, ""],
                                })
                              }
                              className="text-[11px] font-medium text-[#C7F33C] cursor-pointer inline-flex items-center gap-0.5"
                            >
                              <Plus className="w-3 h-3" /> Add
                            </button>
                          </div>
                          {form.phones.map((ph, idx) => (
                            <div key={idx} className="flex items-center gap-1.5">
                              <div className="flex-1 min-w-0">
                                <PhoneInputWithCountry
                                  value={ph}
                                  defaultCountryQuery={accountCountry}
                                  onChange={(val) => {
                                    const next = [...form.phones];
                                    next[idx] = val;
                                    updateDraft(contact, { phones: next });
                                  }}
                                  onMultiPaste={(pastedPhones) => {
                                    updateDraft(contact, {
                                      phones: mergePhonesAtIndex(
                                        form.phones,
                                        idx,
                                        pastedPhones
                                      ),
                                    });
                                  }}
                                  placeholder="Phone number or paste multiple"
                                />
                              </div>
                              {form.phones.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(contact, {
                                      phones: form.phones.filter(
                                        (_, i) => i !== idx
                                      ),
                                    })
                                  }
                                  className="p-1.5 text-[#9AA0A6] hover:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setShowLogsById((prev) => ({
                              ...prev,
                              [contact.id]: !prev[contact.id],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                        >
                          <History className="w-3 h-3" />
                          {showingLogs ? "Hide History" : "History"}
                        </button>
                        <button
                          type="button"
                          disabled={contact.isActive && activeContactsCount <= 1}
                          title={
                            contact.isActive && activeContactsCount <= 1
                              ? "Every account must have at least 1 active contact person"
                              : "Delete contact"
                          }
                          onClick={() =>
                            void onDeletePerson(contact.id, contact.name)
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#9AA0A6] hover:text-rose-400 disabled:opacity-35 disabled:hover:text-[#9AA0A6] disabled:cursor-not-allowed cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </div>

                    {showingLogs && (
                      <ContactHistoryInline contactId={contact.id} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
});
