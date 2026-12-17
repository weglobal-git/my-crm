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
  Save,
  ShieldAlert,
  Trash2,
  User,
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
  searchQuery: string;
  isAddingPerson: boolean;
  onCancelAddPerson: () => void;
  onCreatePerson: (input: PersonFormState) => Promise<boolean>;
  isSavingNewPerson: boolean;
  onSavePerson: (personId: string, form: PersonFormState) => Promise<void>;
  savingPersonId: string | null;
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

function buildInitialPersonForm(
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

export const AccountPeopleSection = React.memo(function AccountPeopleSection({
  contacts,
  searchQuery,
  isAddingPerson,
  onCancelAddPerson,
  onCreatePerson,
  isSavingNewPerson,
  onSavePerson,
  savingPersonId,
  onDeletePerson,
  initialExpandedPersonId = null,
}: AccountPeopleSectionProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    initialExpandedPersonId ? new Set([initialExpandedPersonId]) : new Set()
  );
  const [showLogsById, setShowLogsById] = useState<Record<string, boolean>>({});
  const [draftForms, setDraftForms] = useState<Record<string, PersonFormState>>(
    {}
  );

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
    const prepared = prepareSmartSearchQuery(searchQuery);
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
  }, [contacts, searchQuery]);

  const toggleExpand = (contact: AccountOverviewResult["contacts"][number]) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(contact.id)) {
        next.delete(contact.id);
      } else {
        next.add(contact.id);
        setDraftForms((forms) =>
          forms[contact.id]
            ? forms
            : { ...forms, [contact.id]: buildInitialPersonForm(contact) }
        );
      }
      return next;
    });
  };

  const updateDraft = (
    contact: AccountOverviewResult["contacts"][number],
    patch: Partial<PersonFormState>
  ) => {
    setDraftForms((prev) => ({
      ...prev,
      [contact.id]: {
        ...(prev[contact.id] ?? buildInitialPersonForm(contact)),
        ...patch,
      },
    }));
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
    <div className="flex flex-col px-4 py-3.5 pb-8 space-y-3.5">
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
            <input
              type="text"
              value={newForm.role}
              onChange={(e) =>
                setNewForm((p) => ({ ...p, role: e.target.value }))
              }
              placeholder="Role / Title (e.g. Purchasing)"
              className={TONAL_INPUT_CLASS}
            />
            <input
              type="text"
              value={newForm.contactDepartment}
              onChange={(e) =>
                setNewForm((p) => ({ ...p, contactDepartment: e.target.value }))
              }
              placeholder="Department"
              className={TONAL_INPUT_CLASS}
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
                    onChange={(val) => {
                      const next = [...newForm.phones];
                      next[idx] = val;
                      setNewForm((p) => ({ ...p, phones: next }));
                    }}
                    placeholder="+66 81 234 5678"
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
        <div className="py-10 text-center space-y-1">
          <p className="text-[13px] font-medium text-slate-200">
            {searchQuery.trim()
              ? "No matching contacts"
              : "No contact persons yet"}
          </p>
          <p className="text-xs text-slate-400">
            Add a contact email or phone to sync Gmail and WhatsApp automatically.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[#3A3B3C]/60">
          {filteredContacts.map((contact) => {
            const isExpanded = expandedIds.has(contact.id);
            const form = draftForms[contact.id] ?? buildInitialPersonForm(contact);
            const primaryEmail =
              contact.emails?.[0] || contact.email || null;
            const primaryPhone =
              contact.phones?.[0] || contact.phone || null;
            const isSaving = savingPersonId === contact.id;
            const showingLogs = Boolean(showLogsById[contact.id]);

            return (
              <div key={contact.id} className="py-1 first:pt-0">
                <div
                  onClick={() => toggleExpand(contact)}
                  className="flex items-center gap-2.5 py-2 px-1 -mx-1 rounded-lg cursor-pointer hover:bg-white/[0.03] transition-colors"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}

                  <div className="w-7 h-7 rounded-full bg-[#3A3B3C] shrink-0 overflow-hidden flex items-center justify-center">
                    {contact.image ? (
                      <img
                        src={contact.image}
                        alt={contact.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <User className="w-3.5 h-3.5 text-slate-300" />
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
                      {contact.department?.name && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#3A3B3C]/80 text-slate-300 shrink-0">
                          {contact.department.name}
                        </span>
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
                </div>

                {isExpanded && (
                  <div className="pl-6 pr-1 pb-3 pt-1.5 space-y-2.5">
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
                      <input
                        type="text"
                        value={form.role}
                        onChange={(e) =>
                          updateDraft(contact, { role: e.target.value })
                        }
                        placeholder="Role / Title"
                        className={TONAL_INPUT_CLASS}
                      />
                      <input
                        type="text"
                        value={form.contactDepartment}
                        onChange={(e) =>
                          updateDraft(contact, {
                            contactDepartment: e.target.value,
                          })
                        }
                        placeholder="Department"
                        className={TONAL_INPUT_CLASS}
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
                                  onChange={(val) => {
                                    const next = [...form.phones];
                                    next[idx] = val;
                                    updateDraft(contact, { phones: next });
                                  }}
                                  placeholder="+66 81 234 5678"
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

                      <button
                        type="button"
                        disabled={isSaving || !form.name.trim()}
                        onClick={() => void onSavePerson(contact.id, form)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#C7F33C] text-[#111111] text-[11.5px] font-semibold hover:bg-[#d7ff5b] disabled:opacity-40 cursor-pointer"
                      >
                        {isSaving ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        Save
                      </button>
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
    </div>
  );
});
