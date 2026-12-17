"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import useSWR, { useSWRConfig } from "swr";
import { CompanyAddress, ContactType } from "@prisma/client";
import { ExternalLink, Loader2, Plus, Save } from "lucide-react";
import {
  createContactSafe,
  deleteCompanyAddressSafe,
  deleteContactSafe,
  saveCompanyAccount,
  setDefaultCompanyAddressSafe,
  updateContactSafe,
  type AccountOverviewResult,
  type CompanyMasterItem,
} from "@/lib/actions/contact";
import {
  deleteCompanyShippingMarkSafe,
  saveCompanyShippingMarkSafe,
  setDefaultCompanyShippingMarkSafe,
} from "@/lib/actions/shipping-mark";
import {
  getAccountOverviewKey,
  getCompanySystemLogsKey,
  getContactSystemLogsKey,
} from "@/lib/contact/account-cache-keys";
import {
  getReadableActionError,
  sanitizeContactContactabilityInput,
  unwrapActionResult,
} from "@/lib/contact/action-result";
import { isValidEmail } from "@/components/ui/EmailInput";
import { fetchAccountOverviewGet } from "@/lib/pipeline-drawer-fetchers";
import { useDialog } from "@/providers/DialogProvider";
import { usePermissions } from "@/providers/PermissionProvider";
import {
  EditDealSubBar,
  type SubBarActionItem,
  type SubBarTab,
} from "@/components/pipeline/EditDealSubBar";
import { AccountProfileSection } from "./AccountProfileSection";
import {
  AccountPeopleSection,
  buildInitialPersonForm,
  isPersonFormEqual,
  type PersonFormState,
} from "./AccountPeopleSection";
import {
  AccountChannelsSection,
  type AccountMatchedEmailItem,
  type AccountSavedPhoneItem,
} from "./AccountChannelsSection";
import { extractCorporateDomainFromEmail } from "@/lib/plan/core/tracking-types";
import { normalizeWhatsAppInputE164 } from "@/lib/inbox/account-inbox-core";
import { AccountDealsSection } from "./AccountDealsSection";

const SaleTargetTab = dynamic(
  () => import("./SaleTargetTab").then((m) => m.SaleTargetTab),
  { ssr: false }
);
const AccountLogsSection = dynamic(
  () => import("./AccountLogsSection").then((m) => m.AccountLogsSection),
  { ssr: false }
);

export type AccountSubTab = "profile" | "deals" | "target" | "log";
export type AccountProfileSectionAnchor = "people" | "channels";

export interface AccountUnifiedTabProps {
  companyId: string | null | undefined;
  /** Present when opened inside Pipeline Deal Drawer to highlight the active deal & sync board cache */
  currentDealId?: string | null;
  initialOverview?: AccountOverviewResult | null;
  initialSubTab?: AccountSubTab;
  scrollToSection?: AccountProfileSectionAnchor | null;
  selectedContactId?: string | null;
  canManageMailboxes?: boolean;
  returnTo?: string;
  onAccountUpdated?: (
    updatedCompany?: Partial<CompanyMasterItem> & { revision?: string },
    mutationId?: string
  ) => void;
}

function isAddressEqual(a: CompanyAddress, b?: CompanyAddress): boolean {
  if (!b) return false;
  return (
    (a.title || "").trim() === (b.title || "").trim() &&
    (a.companyName || "").trim() === (b.companyName || "").trim() &&
    a.type === b.type &&
    (a.taxId || "").trim() === (b.taxId || "").trim() &&
    (a.branchNumber || "").trim() === (b.branchNumber || "").trim() &&
    (a.addressLine1 || "").trim() === (b.addressLine1 || "").trim() &&
    (a.addressLine2 || "").trim() === (b.addressLine2 || "").trim() &&
    (a.subdistrict || "").trim() === (b.subdistrict || "").trim() &&
    (a.district || "").trim() === (b.district || "").trim() &&
    (a.province || "").trim() === (b.province || "").trim() &&
    (a.postalCode || "").trim() === (b.postalCode || "").trim() &&
    (a.country || "").trim() === (b.country || "").trim() &&
    (a.googleMapsUrl || "").trim() === (b.googleMapsUrl || "").trim() &&
    Boolean(a.isDefault) === Boolean(b.isDefault)
  );
}

interface ProfileFormDraft {
  displayName: string;
  name: string;
  country: string;
  accountType: ContactType;
  emails: string[];
  phones: string[];
  notes: string;
  addresses: CompanyAddress[];
}

function toProfileForm(ov: AccountOverviewResult): ProfileFormDraft {
  const c = ov.company;
  return {
    displayName: c.displayName || c.name || "",
    name: c.name || "",
    country: c.country || "",
    accountType: c.type || "CUSTOMER",
    emails: c.emails?.length ? [...c.emails] : c.email ? [c.email] : [""],
    phones: c.phones?.length ? [...c.phones] : c.phone ? [c.phone] : [""],
    notes: c.notes || "",
    addresses: ov.addresses ? [...ov.addresses] : [],
  };
}

/**
 * Unified, compact AI-Overview-style Account Workspace shared 1:1 between
 * `/contact` and `/pipeline` (`Profile | Deals | Target | Log`).
 * Profile integrates Company Info, People, and Channels in one continuous view.
 */
export const AccountUnifiedTab = React.memo(function AccountUnifiedTab({
  companyId,
  currentDealId = null,
  initialOverview = null,
  initialSubTab = "profile",
  scrollToSection = null,
  selectedContactId = null,
  canManageMailboxes = false,
  returnTo,
  onAccountUpdated,
}: AccountUnifiedTabProps) {
  const { toast, confirm } = useDialog();
  const { mutate: globalMutate } = useSWRConfig();
  const { canSee, isAdmin } = usePermissions();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const canSeeSaleTarget =
    isAdmin || (canSee("contact") && canSee("contact.sale_target"));

  const [subTab, setSubTab] = useState<AccountSubTab>(initialSubTab);
  const [prevCompanySync, setPrevCompanySync] = useState(
    `${companyId || ""}:${initialSubTab}:${scrollToSection || ""}`
  );
  const nextCompanySync = `${companyId || ""}:${initialSubTab}:${scrollToSection || ""}`;
  if (nextCompanySync !== prevCompanySync) {
    setPrevCompanySync(nextCompanySync);
    setSubTab(scrollToSection ? "profile" : initialSubTab);
  }

  const overviewKey = companyId ? getAccountOverviewKey(companyId) : null;
  const fallbackMatch =
    initialOverview && companyId && initialOverview.company.id === companyId
      ? initialOverview
      : undefined;

  const {
    data: overview,
    error,
    isLoading,
    mutate: mutateOverview,
  } = useSWR<AccountOverviewResult>(
    overviewKey,
    () => fetchAccountOverviewGet(companyId!),
    {
      fallbackData: fallbackMatch,
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
    }
  );

  // Local profile draft synced cleanly when server overview arrives or company changes
  const serverSignature = overview
    ? `${overview.company.id}:${overview.company.name}:${overview.company.displayName || ""}:${overview.company.country || ""}:${overview.company.type}:${(overview.company.emails || []).join(",")}:${(overview.company.phones || []).join(",")}:${overview.company.notes || ""}:${overview.addresses.map((a) => `${a.id}:${a.isDefault}:${a.companyName || ""}:${a.addressLine1 || ""}`).join("|")}`
    : "";

  const [draft, setDraft] = useState<ProfileFormDraft | null>(() =>
    overview ? toProfileForm(overview) : null
  );
  const [syncedSig, setSyncedSig] = useState(serverSignature);
  if (serverSignature && serverSignature !== syncedSig && overview) {
    setSyncedSig(serverSignature);
    setDraft(toProfileForm(overview));
  }

  const [draftAddress, setDraftAddress] =
    useState<Partial<CompanyAddress> | null>(null);
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  // Inline People section state (lifted personDrafts so one Save button saves Profile + People together)
  const [isAddingPerson, setIsAddingPerson] = useState(false);
  const [isSavingNewPerson, setIsSavingNewPerson] = useState(false);
  const [personDrafts, setPersonDrafts] = useState<
    Record<string, PersonFormState>
  >({});
  const [prevDraftCompanyId, setPrevDraftCompanyId] = useState(companyId || "");
  if ((companyId || "") !== prevDraftCompanyId) {
    setPrevDraftCompanyId(companyId || "");
    setPersonDrafts({});
  }

  // Target & Log sub-tab state
  const [isAddingTarget, setIsAddingTarget] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [isSearchingLogs, setIsSearchingLogs] = useState(false);

  const overviewLoaded = Boolean(overview);
  useEffect(() => {
    if (!scrollToSection || subTab !== "profile" || !overviewLoaded) return;
    const targetId =
      scrollToSection === "channels"
        ? "account-channels-section"
        : "account-people-section";
    const timer = window.setTimeout(() => {
      const container = scrollContainerRef.current;
      const el = container?.querySelector<HTMLElement>(`#${targetId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [scrollToSection, subTab, overviewLoaded, companyId]);

  const syncInboxAndPipelineCaches = useCallback(
    (
      cid: string,
      companyPatch?: { name?: string; displayName?: string | null }
    ) => {
      // Refresh Gmail, WhatsApp/LINE Inbox & Channel Summary caches immediately when customer emails/phones change
      // Note: accountChatInboxKey tuple is ["account-chat-inbox", channel, companyId, dealId] -> companyId is key[2]
      void globalMutate(
        (key) =>
          Array.isArray(key) &&
          ((key[0] === "account-gmail-inbox" && key[1] === cid) ||
            (key[0] === "account-chat-inbox" && key[2] === cid) ||
            (key[0] === "deal-channel-summary" && key[2] === cid))
      );
      if (companyPatch && (companyPatch.name || companyPatch.displayName !== undefined)) {
        void globalMutate(
          (key) => Array.isArray(key) && key[0] === "pipeline-deals",
          (deals: Array<{ company?: { id: string; name: string; displayName?: string | null } | null }> | undefined) =>
            deals?.map((d) =>
              d.company?.id === cid
                ? {
                    ...d,
                    company: {
                      ...d.company,
                      ...(companyPatch.name ? { name: companyPatch.name } : {}),
                      ...(companyPatch.displayName !== undefined
                        ? { displayName: companyPatch.displayName }
                        : {}),
                    },
                  }
                : d
            ),
          { revalidate: false }
        );
      }
    },
    [globalMutate]
  );

  const dirtyPeopleEntries = useMemo(() => {
    if (!overview) return [] as Array<{ contact: AccountOverviewResult["contacts"][number]; form: PersonFormState }>;
    const out: Array<{ contact: AccountOverviewResult["contacts"][number]; form: PersonFormState }> = [];
    for (const contact of overview.contacts) {
      const form = personDrafts[contact.id];
      if (!form) continue;
      if (!isPersonFormEqual(form, buildInitialPersonForm(contact))) {
        out.push({ contact, form });
      }
    }
    return out;
  }, [overview, personDrafts]);

  const isCompanyProfileDirty = useMemo(() => {
    if (!overview || !draft) return false;
    const base = toProfileForm(overview);
    const clean = (arr: string[]) => arr.map((v) => v.trim()).filter(Boolean);
    const sameList = (a: string[], b: string[]) => {
      const ca = clean(a);
      const cb = clean(b);
      return ca.length === cb.length && ca.every((v, i) => v === cb[i]);
    };
    const origAddrMap = new Map(overview.addresses.map((a) => [a.id, a]));
    const hasDirtyAddr = draft.addresses.some(
      (a) => !isAddressEqual(a, origAddrMap.get(a.id))
    );
    const hasNewAddr = Boolean(
      draftAddress &&
        (draftAddress.addressLine1?.trim() ||
          draftAddress.district?.trim() ||
          draftAddress.province?.trim() ||
          draftAddress.postalCode?.trim() ||
          draftAddress.taxId?.trim())
    );
    return (
      draft.displayName.trim() !== base.displayName.trim() ||
      draft.name.trim() !== base.name.trim() ||
      draft.country.trim() !== base.country.trim() ||
      draft.accountType !== base.accountType ||
      draft.notes.trim() !== base.notes.trim() ||
      !sameList(draft.emails, base.emails) ||
      !sameList(draft.phones, base.phones) ||
      hasDirtyAddr ||
      hasNewAddr
    );
  }, [overview, draft, draftAddress]);

  const hasAnyProfileChanges = isCompanyProfileDirty || dirtyPeopleEntries.length > 0;

  const handleUpdatePersonDraft = useCallback(
    (
      contact: AccountOverviewResult["contacts"][number],
      patch: Partial<PersonFormState>
    ) => {
      setPersonDrafts((prev) => ({
        ...prev,
        [contact.id]: {
          ...(prev[contact.id] ?? buildInitialPersonForm(contact)),
          ...patch,
        },
      }));
    },
    []
  );

  const handleSaveProfile = useCallback(async () => {
    if (!companyId || !draft || isSavingProfile) return;

    // 1. Validate Company Profile fields if dirty
    const validEmails = draft.emails.map((e) => e.trim()).filter(Boolean);
    const validPhones = draft.phones.map((p) => p.trim()).filter(Boolean);
    const hasDraftAddrContent = Boolean(
      draftAddress &&
        (draftAddress.addressLine1?.trim() ||
          draftAddress.district?.trim() ||
          draftAddress.province?.trim() ||
          draftAddress.postalCode?.trim() ||
          draftAddress.taxId?.trim())
    );

    if (isCompanyProfileDirty) {
      if (!draft.displayName.trim()) {
        toast({
          title: "Validation",
          description: "Display name is required.",
          type: "warning",
        });
        return;
      }
      if (!draft.name.trim()) {
        toast({
          title: "Validation",
          description: "Legal / official name is required.",
          type: "warning",
        });
        return;
      }
      const badEmail = validEmails.find((e) => !isValidEmail(e));
      if (badEmail) {
        toast({
          title: "Invalid Email",
          description: `"${badEmail}" is not a valid email address.`,
          type: "warning",
        });
        return;
      }
      for (const addr of draft.addresses) {
        if (!addr.addressLine1?.trim()) {
          toast({
            title: "Validation",
            description: `Address line 1 is required for ${addr.title || "an address"}.`,
            type: "warning",
          });
          return;
        }
      }
      if (draftAddress && hasDraftAddrContent && !draftAddress.addressLine1?.trim()) {
        toast({
          title: "Validation",
          description: "Address line 1 is required for the new address.",
          type: "warning",
        });
        return;
      }
    }

    // 2. Validate all dirty People drafts before saving
    for (const { contact, form } of dirtyPeopleEntries) {
      if (!form.name.trim()) {
        toast({
          title: "Validation",
          description: "Contact person name is required.",
          type: "warning",
        });
        return;
      }
      if (!contact.isMasked) {
        const personEmails = form.emails.map((e) => e.trim()).filter(Boolean);
        const badPersonEmail = personEmails.find((e) => !isValidEmail(e));
        if (badPersonEmail) {
          toast({
            title: "Invalid Email",
            description: `"${badPersonEmail}" is not a valid email address.`,
            type: "warning",
          });
          return;
        }
      }
    }

    if (!isCompanyProfileDirty && dirtyPeopleEntries.length === 0) return;

    setIsSavingProfile(true);
    const mutationId = `save_acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    try {
      let savedCompanyPatch: {
        company: {
          name: string;
          displayName: string | null;
          phone: string | null;
          email: string | null;
          phones: string[];
          emails: string[];
          country: string | null;
          type: ContactType;
          notes: string | null;
        };
        revision?: string;
      } | null = null;

      if (isCompanyProfileDirty) {
        const originalMap = new Map(
          (overview?.addresses || []).map((a) => [a.id, a])
        );
        const dirtyAddresses = draft.addresses.filter(
          (a) => !isAddressEqual(a, originalMap.get(a.id))
        );

        const nextIdx = draft.addresses.length + 1;
        const newAddressInput =
          draftAddress && draftAddress.addressLine1?.trim()
            ? {
                title: draftAddress.title || `Address #${nextIdx}`,
                companyName:
                  draftAddress.companyName?.trim() || draft.name.trim() || undefined,
                type:
                  draftAddress.type ||
                  (nextIdx === 1 ? "HEADQUARTERS" : "BRANCH"),
                taxId: draftAddress.taxId?.trim() || undefined,
                branchNumber: draftAddress.branchNumber?.trim() || undefined,
                addressLine1: draftAddress.addressLine1.trim(),
                addressLine2: draftAddress.addressLine2?.trim() || undefined,
                subdistrict: draftAddress.subdistrict?.trim() || undefined,
                district: draftAddress.district?.trim() || undefined,
                province: draftAddress.province?.trim() || undefined,
                postalCode: draftAddress.postalCode?.trim() || undefined,
                country: draftAddress.country || draft.country || "Thailand",
                googleMapsUrl: draftAddress.googleMapsUrl?.trim() || undefined,
                isDefault:
                  draft.addresses.length === 0 || Boolean(draftAddress.isDefault),
              }
            : null;

        const saved = unwrapActionResult(
          await saveCompanyAccount(
            companyId,
            {
              details: {
                displayName: draft.displayName.trim(),
                name: draft.name.trim(),
                phone: validPhones[0] || null,
                email: validEmails[0] || null,
                phones: validPhones,
                emails: validEmails,
                country: draft.country.trim(),
                type: draft.accountType,
                notes: draft.notes.trim(),
              },
              updatedAddresses: dirtyAddresses.map((a) => ({
                id: a.id,
                title: a.title || "Address",
                companyName: a.companyName?.trim() ?? "",
                type: a.type,
                taxId: a.taxId ?? "",
                branchNumber: a.branchNumber ?? "",
                addressLine1: a.addressLine1.trim(),
                addressLine2: a.addressLine2?.trim() || undefined,
                subdistrict: a.subdistrict || undefined,
                district: a.district || undefined,
                province: a.province || undefined,
                postalCode: a.postalCode || undefined,
                country: a.country || "Thailand",
                googleMapsUrl: a.googleMapsUrl ?? "",
              })),
              newAddress: newAddressInput,
            },
            mutationId
          )
        );

        if (newAddressInput || (draftAddress && !hasDraftAddrContent)) {
          setDraftAddress(null);
        }

        savedCompanyPatch = {
          company: {
            name: saved.company.name,
            displayName: saved.company.displayName,
            phone: saved.company.phone,
            email: saved.company.email,
            phones: saved.company.phones,
            emails: saved.company.emails,
            country: saved.company.country,
            type: saved.company.type,
            notes: saved.company.notes,
          },
          revision: saved.revision,
        };
        void globalMutate(getCompanySystemLogsKey(companyId));
      }

      if (dirtyPeopleEntries.length > 0) {
        const savedPersonIds: string[] = [];
        for (const { contact, form } of dirtyPeopleEntries) {
          const isMasked = Boolean(contact.isMasked);
          const cleanEmails = form.emails.map((e) => e.trim()).filter(Boolean);
          const cleanPhones = form.phones.map((p) => p.trim()).filter(Boolean);
          const contactabilityPatch = sanitizeContactContactabilityInput(
            {
              email: cleanEmails[0] || "",
              emails: cleanEmails,
              phone: cleanPhones[0] || "",
              phones: cleanPhones,
            },
            isMasked
          );
          unwrapActionResult(
            await updateContactSafe(contact.id, {
              name: form.name.trim(),
              role: form.role.trim(),
              contactDepartment: form.contactDepartment.trim(),
              ...contactabilityPatch,
            })
          );
          savedPersonIds.push(contact.id);
          void globalMutate(getContactSystemLogsKey(contact.id));
        }

        setPersonDrafts((prev) => {
          const next = { ...prev };
          for (const id of savedPersonIds) delete next[id];
          return next;
        });
      }

      await mutateOverview();
      syncInboxAndPipelineCaches(
        companyId,
        savedCompanyPatch
          ? {
              name: savedCompanyPatch.company.name,
              displayName: savedCompanyPatch.company.displayName,
            }
          : undefined
      );

      onAccountUpdated?.(
        savedCompanyPatch
          ? {
              ...savedCompanyPatch.company,
              revision: savedCompanyPatch.revision,
            }
          : undefined,
        mutationId
      );

      toast({
        title: "Saved",
        description: "Account changes saved and synced with Channels.",
        type: "success",
      });
    } catch (err) {
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to save changes"),
        type: "error",
      });
    } finally {
      setIsSavingProfile(false);
    }
  }, [
    companyId,
    draft,
    draftAddress,
    isSavingProfile,
    isCompanyProfileDirty,
    dirtyPeopleEntries,
    overview?.addresses,
    mutateOverview,
    globalMutate,
    syncInboxAndPipelineCaches,
    onAccountUpdated,
    toast,
  ]);

  const handleSetDefaultAddress = async (addrId: string) => {
    if (!companyId || !draft) return;
    const prevAddresses = draft.addresses;
    const nextAddresses = prevAddresses.map((a) => ({
      ...a,
      isDefault: a.id === addrId,
    }));
    setDraft((p) => (p ? { ...p, addresses: nextAddresses } : p));
    try {
      unwrapActionResult(await setDefaultCompanyAddressSafe(companyId, addrId));
      void mutateOverview(
        (prev) => (prev ? { ...prev, addresses: nextAddresses } : prev),
        false
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      toast({ title: "Primary address updated", type: "success" });
    } catch (err) {
      setDraft((p) => (p ? { ...p, addresses: prevAddresses } : p));
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to update default address"),
        type: "error",
      });
    }
  };

  const handleDeleteAddress = async (addrId: string, title?: string | null) => {
    if (!companyId || !draft) return;
    const ok = await confirm({
      title: "Delete Address?",
      description: `Remove ${title || "this address"}?`,
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;

    const prevAddresses = draft.addresses;
    const nextAddresses = prevAddresses.filter((a) => a.id !== addrId);
    setDraft((p) => (p ? { ...p, addresses: nextAddresses } : p));
    try {
      unwrapActionResult(await deleteCompanyAddressSafe(addrId));
      void mutateOverview(
        (prev) => (prev ? { ...prev, addresses: nextAddresses } : prev),
        false
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      toast({ title: "Address deleted", type: "success" });
    } catch (err) {
      setDraft((p) => (p ? { ...p, addresses: prevAddresses } : p));
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to delete address"),
        type: "error",
      });
    }
  };

  const handleAddShippingMark = async (mark: string): Promise<boolean> => {
    if (!companyId) return false;
    try {
      const saved = unwrapActionResult(
        await saveCompanyShippingMarkSafe(companyId, mark)
      );
      const nextMark = {
        id: saved.id,
        companyId: saved.companyId,
        mark: saved.mark,
        isDefault: saved.isDefault,
        usageCount: saved.usageCount,
        lastUsedAt: new Date(saved.lastUsedAt),
        createdAt: new Date(saved.createdAt),
        updatedAt: new Date(saved.lastUsedAt),
      };
      void mutateOverview(
        (prev) => {
          if (!prev) return prev;
          const filtered = (prev.shippingMarks || []).filter(
            (m) => m.id !== nextMark.id
          );
          const nextList = [nextMark, ...filtered].sort(
            (a, b) =>
              Number(b.isDefault) - Number(a.isDefault) ||
              new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime()
          );
          return { ...prev, shippingMarks: nextList };
        },
        false
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      toast({ title: "Shipping mark saved", type: "success" });
      return true;
    } catch (err) {
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to save shipping mark"),
        type: "error",
      });
      return false;
    }
  };

  const handleSetDefaultShippingMark = async (markId: string) => {
    if (!companyId || !overview) return;
    const prevMarks = overview.shippingMarks || [];
    const nextMarks = prevMarks
      .map((m) => ({ ...m, isDefault: m.id === markId }))
      .sort(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime()
      );
    void mutateOverview(
      (prev) => (prev ? { ...prev, shippingMarks: nextMarks } : prev),
      false
    );
    try {
      unwrapActionResult(
        await setDefaultCompanyShippingMarkSafe(companyId, markId)
      );
      void globalMutate(getCompanySystemLogsKey(companyId));
      toast({ title: "Default shipping mark updated", type: "success" });
    } catch (err) {
      void mutateOverview(
        (prev) => (prev ? { ...prev, shippingMarks: prevMarks } : prev),
        false
      );
      toast({
        title: "Error",
        description: getReadableActionError(
          err,
          "Failed to update default shipping mark"
        ),
        type: "error",
      });
    }
  };

  const handleDeleteShippingMark = async (markId: string, mark: string) => {
    if (!companyId || !overview) return;
    const ok = await confirm({
      title: "Delete Shipping Mark?",
      description: `Remove "${mark}" from this account?`,
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;
    const prevMarks = overview.shippingMarks || [];
    const nextMarks = prevMarks.filter((m) => m.id !== markId);
    void mutateOverview(
      (prev) => (prev ? { ...prev, shippingMarks: nextMarks } : prev),
      false
    );
    try {
      unwrapActionResult(await deleteCompanyShippingMarkSafe(markId));
      void globalMutate(getCompanySystemLogsKey(companyId));
      toast({ title: "Shipping mark deleted", type: "success" });
    } catch (err) {
      void mutateOverview(
        (prev) => (prev ? { ...prev, shippingMarks: prevMarks } : prev),
        false
      );
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to delete shipping mark"),
        type: "error",
      });
    }
  };

  const handleCreatePerson = async (input: PersonFormState): Promise<boolean> => {
    if (!companyId || !input.name.trim()) return false;
    const cleanEmails = input.emails.map((e) => e.trim()).filter(Boolean);
    const badEmail = cleanEmails.find((e) => !isValidEmail(e));
    if (badEmail) {
      toast({
        title: "Invalid Email",
        description: `"${badEmail}" is not a valid email address.`,
        type: "warning",
      });
      return false;
    }
    const cleanPhones = input.phones.map((p) => p.trim()).filter(Boolean);

    setIsSavingNewPerson(true);
    try {
      unwrapActionResult(
        await createContactSafe({
          name: input.name.trim(),
          role: input.role.trim() || undefined,
          contactDepartment: input.contactDepartment.trim() || undefined,
          companyId,
          email: cleanEmails[0] || undefined,
          emails: cleanEmails,
          phone: cleanPhones[0] || undefined,
          phones: cleanPhones,
          type: overview?.company.type || "CUSTOMER",
          status: overview?.company.status || "QUALIFIED",
        })
      );
      setIsAddingPerson(false);
      await mutateOverview();
      syncInboxAndPipelineCaches(companyId);
      onAccountUpdated?.();
      toast({ title: "Contact added", type: "success" });
      return true;
    } catch (err) {
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to add contact"),
        type: "error",
      });
      return false;
    } finally {
      setIsSavingNewPerson(false);
    }
  };

  const handleDeletePerson = async (personId: string, personName: string) => {
    if (!companyId) return;
    const ok = await confirm({
      title: "Delete Contact?",
      description: `Remove ${personName} from this account?`,
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
    });
    if (!ok) return;

    try {
      unwrapActionResult(await deleteContactSafe(personId));
      setPersonDrafts((prev) => {
        if (!(personId in prev)) return prev;
        const next = { ...prev };
        delete next[personId];
        return next;
      });
      void mutateOverview(
        (prev) =>
          prev
            ? {
                ...prev,
                contacts: prev.contacts.filter((c) => c.id !== personId),
              }
            : prev,
        false
      );
      syncInboxAndPipelineCaches(companyId);
      onAccountUpdated?.();
      toast({ title: "Contact deleted", type: "success" });
    } catch (err) {
      toast({
        title: "Error",
        description: getReadableActionError(err, "Failed to delete contact"),
        type: "error",
      });
    }
  };

  const dealsCount = overview?.deals.length ?? 0;

  const { matchedAccountEmails, matchedAccountDomains, savedAccountPhones } = useMemo(() => {
    if (!overview) {
      return {
        matchedAccountEmails: [] as AccountMatchedEmailItem[],
        matchedAccountDomains: [] as string[],
        savedAccountPhones: [] as AccountSavedPhoneItem[],
      };
    }
    const seenEmail = new Set<string>();
    const domainSet = new Set<string>();
    const outEmails: AccountMatchedEmailItem[] = [];
    const addEmail = (
      raw: string | null | undefined,
      source: "COMPANY" | "PEOPLE",
      label: string
    ) => {
      const clean = (raw || "").trim().toLowerCase();
      if (!clean || !clean.includes("@") || seenEmail.has(clean)) return;
      seenEmail.add(clean);
      outEmails.push({ email: clean, source, label });
      const corp = extractCorporateDomainFromEmail(clean);
      if (corp) domainSet.add(corp);
    };

    const seenPhone = new Set<string>();
    const outPhones: AccountSavedPhoneItem[] = [];
    const addPhone = (
      raw: string | null | undefined,
      source: "ACCOUNT" | "CONTACT",
      label: string
    ) => {
      if (!raw || !raw.trim()) return;
      const norm = normalizeWhatsAppInputE164(raw);
      if (!norm || seenPhone.has(norm)) return;
      seenPhone.add(norm);
      outPhones.push({ phoneE164: norm, rawPhone: raw.trim(), label, source });
    };

    const companyLabel = overview.company.displayName || overview.company.name;
    addEmail(overview.company.email, "COMPANY", companyLabel);
    for (const em of overview.company.emails || []) {
      addEmail(em, "COMPANY", companyLabel);
    }
    addPhone(overview.company.phone, "ACCOUNT", companyLabel);
    for (const ph of overview.company.phones || []) {
      addPhone(ph, "ACCOUNT", companyLabel);
    }
    for (const c of overview.contacts || []) {
      if (c.isMasked || !c.isActive) continue;
      const personLabel = c.name?.trim() || "Contact";
      addEmail(c.email, "PEOPLE", personLabel);
      for (const em of c.emails || []) {
        addEmail(em, "PEOPLE", personLabel);
      }
      addPhone(c.phone, "CONTACT", personLabel);
      for (const ph of c.phones || []) {
        addPhone(ph, "CONTACT", personLabel);
      }
    }
    return {
      matchedAccountEmails: outEmails,
      matchedAccountDomains: Array.from(domainSet),
      savedAccountPhones: outPhones.slice(0, 12),
    };
  }, [overview]);

  const subTabs: SubBarTab[] = useMemo(() => {
    const items: SubBarTab[] = [
      { id: "profile", label: "Profile" },
      {
        id: "deals",
        label: dealsCount > 0 ? `Deals (${dealsCount})` : "Deals",
      },
    ];
    if (canSeeSaleTarget) {
      items.push({ id: "target", label: "Target" });
    }
    items.push({ id: "log", label: "Log" });
    return items;
  }, [dealsCount, canSeeSaleTarget]);

  const subBarActions: SubBarActionItem[] | undefined = useMemo(() => {
    if (!overview) return undefined;
    if (subTab === "deals" && !currentDealId && overview.company.name) {
      return [
        {
          id: "view-pipeline",
          label: "Pipeline",
          icon: ExternalLink,
          onClick: () =>
            window.open(
              `/pipeline?search=${encodeURIComponent(overview.company.name)}`,
              "_blank"
            ),
        },
      ];
    }
    if (subTab === "target") {
      return [
        {
          id: "add-target",
          label: "Add Target",
          icon: Plus,
          onClick: () => setIsAddingTarget(true),
        },
      ];
    }
    return undefined;
  }, [overview, subTab, currentDealId]);

  if (!companyId) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 py-12 text-center">
        <div className="space-y-1">
          <p className="text-[13px] font-medium text-[#E8EAED]">
            No account linked to this deal
          </p>
          <p className="text-xs text-[#9AA0A6]">
            Link a customer account to manage profile, contacts, deals, and targets here.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[#252728]">
      <EditDealSubBar
        tabs={subTabs}
        activeTab={subTab}
        onTabChange={(id) => setSubTab(id as AccountSubTab)}
        actions={subBarActions}
        customActionSlot={
          subTab === "profile" && overview ? (
            <button
              type="button"
              disabled={isSavingProfile || !hasAnyProfileChanges}
              onClick={() => void handleSaveProfile()}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                hasAnyProfileChanges || isSavingProfile
                  ? "bg-[#C7F33C] text-[#111111] hover:bg-[#d7ff5b] cursor-pointer"
                  : "bg-[#303134] text-slate-500 border border-[#3A3B3C]/80 cursor-default"
              } disabled:opacity-60`}
              title={
                hasAnyProfileChanges
                  ? "Save Account Profile & People changes"
                  : "All changes saved"
              }
            >
              {isSavingProfile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{isSavingProfile ? "Saving..." : "Save"}</span>
            </button>
          ) : undefined
        }
        search={
          subTab === "log"
            ? {
                isActive: isSearchingLogs,
                query: logSearch,
                placeholder: "Search log...",
                onToggle: () => setIsSearchingLogs((v) => !v),
                onChange: setLogSearch,
                onClear: () => setLogSearch(""),
              }
            : undefined
        }
      />

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto custom-scrollbar">
        {isLoading && !overview ? (
          <div className="px-4 py-12 flex items-center justify-center gap-2 text-xs text-[#9AA0A6]">
            <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            <span>Loading account...</span>
          </div>
        ) : error && !overview ? (
          <div className="px-4 py-10 text-center space-y-2.5">
            <p className="text-xs text-rose-400">
              {getReadableActionError(error, "Failed to load account")}
            </p>
            <button
              type="button"
              onClick={() => void mutateOverview()}
              className="px-3 py-1.5 rounded-full bg-[#303134] text-xs text-[#E8EAED] hover:bg-[#3C4043] cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : overview && draft ? (
          <>
            {subTab === "profile" && (
              <AccountProfileSection
                displayName={draft.displayName}
                onDisplayNameChange={(val) =>
                  setDraft((p) => (p ? { ...p, displayName: val } : p))
                }
                name={draft.name}
                onNameChange={(val) =>
                  setDraft((p) => (p ? { ...p, name: val } : p))
                }
                country={draft.country}
                onCountryChange={(val) =>
                  setDraft((p) => (p ? { ...p, country: val } : p))
                }
                accountType={draft.accountType}
                onAccountTypeChange={(val) =>
                  setDraft((p) => (p ? { ...p, accountType: val } : p))
                }
                emails={draft.emails}
                onEmailsChange={(next) =>
                  setDraft((p) => (p ? { ...p, emails: next } : p))
                }
                phones={draft.phones}
                onPhonesChange={(next) =>
                  setDraft((p) => (p ? { ...p, phones: next } : p))
                }
                notes={draft.notes}
                onNotesChange={(val) =>
                  setDraft((p) => (p ? { ...p, notes: val } : p))
                }
                addresses={draft.addresses}
                draftAddress={draftAddress}
                onDraftAddressChange={setDraftAddress}
                onAddNewAddress={() => {
                  const nextIdx = draft.addresses.length + 1;
                  setDraftAddress({
                    title: `Address #${nextIdx}`,
                    companyName: draft.name.trim() || draft.displayName.trim(),
                    type: nextIdx === 1 ? "HEADQUARTERS" : "BRANCH",
                    country: draft.country || "Thailand",
                    addressLine1: "",
                    isDefault: draft.addresses.length === 0,
                  });
                }}
                onUpdateAddressField={(addrId, field, val) =>
                  setDraft((p) =>
                    p
                      ? {
                          ...p,
                          addresses: p.addresses.map((a) =>
                            a.id === addrId ? { ...a, [field]: val } : a
                          ),
                        }
                      : p
                  )
                }
                onSetDefaultAddress={(addrId) =>
                  void handleSetDefaultAddress(addrId)
                }
                onDeleteAddress={(addrId, title) =>
                  void handleDeleteAddress(addrId, title)
                }
                shippingMarks={overview.shippingMarks || []}
                onAddShippingMark={handleAddShippingMark}
                onSetDefaultShippingMark={(markId) =>
                  void handleSetDefaultShippingMark(markId)
                }
                onDeleteShippingMark={(markId, mark) =>
                  void handleDeleteShippingMark(markId, mark)
                }
                aiLivingProfile={overview.aiLivingProfile ?? null}
                legacyBusinessSummary={overview.businessSummary}
                peopleSection={
                  <AccountPeopleSection
                    embedded
                    contacts={overview.contacts}
                    accountCountry={draft.country}
                    isAddingPerson={isAddingPerson}
                    onStartAddPerson={() => setIsAddingPerson(true)}
                    onCancelAddPerson={() => setIsAddingPerson(false)}
                    onCreatePerson={handleCreatePerson}
                    isSavingNewPerson={isSavingNewPerson}
                    personDrafts={personDrafts}
                    onUpdatePersonDraft={handleUpdatePersonDraft}
                    onDeletePerson={handleDeletePerson}
                    initialExpandedPersonId={selectedContactId}
                  />
                }
                channelsSection={
                  <AccountChannelsSection
                    companyId={companyId}
                    dealId={currentDealId}
                    accountName={
                      overview.company.displayName || overview.company.name
                    }
                    matchedEmails={matchedAccountEmails}
                    matchedDomains={matchedAccountDomains}
                    savedPhones={savedAccountPhones}
                    canManageMailboxes={canManageMailboxes || isAdmin}
                    returnTo={returnTo || (currentDealId ? "/pipeline" : "/contact")}
                  />
                }
              />
            )}

            {subTab === "deals" && (
              <AccountDealsSection
                deals={overview.deals}
                maskedOpportunityCount={overview.maskedOpportunityCount}
                currentDealId={currentDealId}
                metrics={overview.metrics}
              />
            )}

            {subTab === "target" && canSeeSaleTarget && (
              <SaleTargetTab
                companyId={companyId}
                isAddingExternal={isAddingTarget}
                onRequestStartAdd={() => setIsAddingTarget(true)}
                onCloseAddExternal={() => setIsAddingTarget(false)}
              />
            )}

            {subTab === "log" && (
              <AccountLogsSection
                companyId={companyId}
                searchQuery={logSearch}
              />
            )}
          </>
        ) : null}
      </div>
    </div>
  );
});
