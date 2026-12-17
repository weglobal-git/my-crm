import {
  QuotationCustomerAddressOptionDTO,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
} from "./quotation-dto";

export interface QuotationChannelOption {
  value: string;
  sourceLabel: string;
  isFromSelectedContact: boolean;
}

export interface ResolvedCustomerSelectionState {
  addressId: string | null;
  contactId: string | null;
  fields: Omit<QuotationCustomerSnapshot, "companyId">;
  shippedTo: string;
  shippingMark: string;
}

export function resolveAccountDisplayName(
  customer: Pick<QuotationCustomerOptionDTO, "displayName" | "name">
): string {
  return (customer.displayName || "").trim() || (customer.name || "").trim();
}

export function resolveAccountLegalName(
  customer: Pick<QuotationCustomerOptionDTO, "name" | "displayName">
): string {
  return (customer.name || "").trim() || (customer.displayName || "").trim();
}

export function resolveDefaultAddress(
  customer: QuotationCustomerOptionDTO
): QuotationCustomerAddressOptionDTO | null {
  if (!customer.addresses || customer.addresses.length === 0) return null;
  return customer.addresses.find((a) => a.isDefault) || customer.addresses[0] || null;
}

export function resolveDefaultShippingMark(
  customer: QuotationCustomerOptionDTO
): string {
  if (!customer.shippingMarks || customer.shippingMarks.length === 0) return "";
  const preferred =
    customer.shippingMarks.find((m) => m.isDefault) || customer.shippingMarks[0];
  return preferred?.mark?.trim() || "";
}

function getContactPrimaryEmail(
  contact: QuotationCustomerOptionDTO["contacts"][number] | null
): string {
  if (!contact) return "";
  const firstFromArray = (contact.emails || []).find((e) => e && e.trim());
  return (firstFromArray || contact.email || "").trim();
}

function getContactPrimaryPhone(
  contact: QuotationCustomerOptionDTO["contacts"][number] | null
): string {
  if (!contact) return "";
  const firstFromArray = (contact.phones || []).find((p) => p && p.trim());
  return (firstFromArray || contact.phone || "").trim();
}

function getAccountPrimaryEmail(customer: QuotationCustomerOptionDTO): string {
  const firstFromArray = (customer.emails || []).find((e) => e && e.trim());
  return (firstFromArray || customer.email || "").trim();
}

function getAccountPrimaryPhone(customer: QuotationCustomerOptionDTO): string {
  const firstFromArray = (customer.phones || []).find((p) => p && p.trim());
  return (firstFromArray || customer.phone || "").trim();
}

/**
 * 1-click Account selection: auto-fills billing Company Name + Address + Tax ID
 * from the default address, primary Contact Person + Email + Phone, Shipped To,
 * and default/most-recent Shipping Mark.
 */
export function buildInitialCustomerSelection(
  customer: QuotationCustomerOptionDTO
): ResolvedCustomerSelectionState {
  const displayName = resolveAccountDisplayName(customer);
  const legalName = resolveAccountLegalName(customer);
  const defaultAddr = resolveDefaultAddress(customer);
  const firstContact = customer.contacts[0] || null;

  const companyName = defaultAddr?.companyName?.trim() || legalName;
  const address = defaultAddr?.address?.trim() || customer.address?.trim() || "";
  const taxId = defaultAddr?.taxId?.trim() || customer.taxId?.trim() || "";
  const country = defaultAddr?.country?.trim() || customer.country?.trim() || "";
  const email =
    getContactPrimaryEmail(firstContact) || getAccountPrimaryEmail(customer);
  const phone =
    getContactPrimaryPhone(firstContact) || getAccountPrimaryPhone(customer);

  return {
    addressId: defaultAddr?.id || null,
    contactId: firstContact?.id || null,
    fields: {
      addressId: defaultAddr?.id || null,
      accountDisplayName: displayName,
      companyName,
      contactName: firstContact?.name || displayName,
      email,
      phone,
      address,
      country,
      taxId,
    },
    shippedTo: country,
    shippingMark: resolveDefaultShippingMark(customer),
  };
}

/**
 * Smart bundle switch when choosing a Company / Address under the selected Account.
 * Updates Company Name, Address, Tax ID, and Country atomically in 1 click.
 */
export function applyAddressSelection(
  customer: QuotationCustomerOptionDTO,
  addressId: string | null,
  prevFields: Omit<QuotationCustomerSnapshot, "companyId">
): Omit<QuotationCustomerSnapshot, "companyId"> {
  const displayName = resolveAccountDisplayName(customer);
  const legalName = resolveAccountLegalName(customer);
  const matched = addressId
    ? customer.addresses.find((a) => a.id === addressId) || null
    : null;

  if (!matched) {
    return {
      ...prevFields,
      addressId: null,
      accountDisplayName: displayName,
      companyName: legalName,
      address: customer.address?.trim() || "",
      country: customer.country?.trim() || prevFields.country || "",
      taxId: customer.taxId?.trim() || "",
    };
  }

  return {
    ...prevFields,
    addressId: matched.id,
    accountDisplayName: displayName,
    companyName: matched.companyName?.trim() || legalName,
    address: matched.address?.trim() || "",
    country: matched.country?.trim() || customer.country?.trim() || "",
    taxId: matched.taxId?.trim() || "",
  };
}

/**
 * Smart bundle switch when choosing a Contact Person under the selected Account.
 * Updates Customer name + switches Email & Phone to that person's channels
 * (gracefully falling back to Account channels when the person has none).
 */
export function applyContactSelection(
  customer: QuotationCustomerOptionDTO,
  contactId: string | null,
  prevFields: Omit<QuotationCustomerSnapshot, "companyId">
): Omit<QuotationCustomerSnapshot, "companyId"> {
  const displayName = resolveAccountDisplayName(customer);
  const matched = contactId
    ? customer.contacts.find((ct) => ct.id === contactId) || null
    : null;

  const nextEmail =
    getContactPrimaryEmail(matched) ||
    getAccountPrimaryEmail(customer) ||
    prevFields.email ||
    "";
  const nextPhone =
    getContactPrimaryPhone(matched) ||
    getAccountPrimaryPhone(customer) ||
    prevFields.phone ||
    "";

  return {
    ...prevFields,
    accountDisplayName: displayName,
    contactName: matched?.name || displayName,
    email: nextEmail,
    phone: nextPhone,
  };
}

/**
 * Deduplicated, priority-ordered Email and Phone options scoped to the selected Account:
 * 1) Selected Contact's channels
 * 2) Account-level channels
 * 3) Other Contacts under the same Account
 */
export function collectAccountChannelOptions(
  customer: QuotationCustomerOptionDTO | null,
  selectedContactId: string | null
): {
  emailOptions: QuotationChannelOption[];
  phoneOptions: QuotationChannelOption[];
} {
  if (!customer) {
    return { emailOptions: [], phoneOptions: [] };
  }

  const emailOptions: QuotationChannelOption[] = [];
  const phoneOptions: QuotationChannelOption[] = [];
  const seenEmails = new Set<string>();
  const seenPhones = new Set<string>();

  const pushEmail = (
    raw: string | null | undefined,
    sourceLabel: string,
    isFromSelectedContact: boolean
  ) => {
    const val = (raw || "").trim();
    if (!val) return;
    const key = val.toLowerCase();
    if (seenEmails.has(key)) return;
    seenEmails.add(key);
    emailOptions.push({ value: val, sourceLabel, isFromSelectedContact });
  };

  const pushPhone = (
    raw: string | null | undefined,
    sourceLabel: string,
    isFromSelectedContact: boolean
  ) => {
    const val = (raw || "").trim();
    if (!val) return;
    const digitsKey = val.replace(/[\s\-()]/g, "").toLowerCase();
    if (seenPhones.has(digitsKey)) return;
    seenPhones.add(digitsKey);
    phoneOptions.push({ value: val, sourceLabel, isFromSelectedContact });
  };

  const selectedContact = selectedContactId
    ? customer.contacts.find((c) => c.id === selectedContactId) || null
    : null;

  // 1. Selected contact first
  if (selectedContact) {
    const label = selectedContact.role
      ? `${selectedContact.name} · ${selectedContact.role}`
      : `${selectedContact.name} · Contact`;
    for (const em of selectedContact.emails || []) pushEmail(em, label, true);
    pushEmail(selectedContact.email, label, true);
    for (const ph of selectedContact.phones || []) pushPhone(ph, label, true);
    pushPhone(selectedContact.phone, label, true);
  }

  // 2. Account-level channels
  for (const em of customer.emails || []) pushEmail(em, "Account", false);
  pushEmail(customer.email, "Account", false);
  for (const ph of customer.phones || []) pushPhone(ph, "Account", false);
  pushPhone(customer.phone, "Account", false);

  // 3. Other contacts under this Account
  for (const ct of customer.contacts || []) {
    if (selectedContact && ct.id === selectedContact.id) continue;
    const label = ct.role ? `${ct.name} · ${ct.role}` : `${ct.name} · Contact`;
    for (const em of ct.emails || []) pushEmail(em, label, false);
    pushEmail(ct.email, label, false);
    for (const ph of ct.phones || []) pushPhone(ph, label, false);
    pushPhone(ct.phone, label, false);
  }

  return { emailOptions, phoneOptions };
}

export function buildCrmCustomerBaseline(
  customer: QuotationCustomerOptionDTO | null,
  selectedAddressId: string | null,
  selectedContactId: string | null
): {
  companyName: string;
  address: string;
  email: string;
  phone: string;
  taxId: string;
} | null {
  if (!customer) return null;
  const matchedAddress = selectedAddressId
    ? customer.addresses.find((a) => a.id === selectedAddressId) || null
    : resolveDefaultAddress(customer);
  const matchedContact = selectedContactId
    ? customer.contacts.find((ct) => ct.id === selectedContactId) || null
    : null;

  return {
    companyName: (
      matchedAddress?.companyName || resolveAccountLegalName(customer)
    ).trim(),
    address: (matchedAddress?.address || customer.address || "").trim(),
    email: (
      getContactPrimaryEmail(matchedContact) || getAccountPrimaryEmail(customer)
    ).trim(),
    phone: (
      getContactPrimaryPhone(matchedContact) || getAccountPrimaryPhone(customer)
    ).trim(),
    taxId: (matchedAddress?.taxId || customer.taxId || "").trim(),
  };
}

export function resolveSelectedAddressIdFromSnapshot(
  customer: QuotationCustomerOptionDTO,
  snapshot: Pick<QuotationCustomerSnapshot, "addressId" | "companyName" | "address">
): string | null {
  if (!customer.addresses || customer.addresses.length === 0) return null;
  if (
    snapshot.addressId &&
    customer.addresses.some((a) => a.id === snapshot.addressId)
  ) {
    return snapshot.addressId;
  }
  const snapComp = (snapshot.companyName || "").trim().toLowerCase();
  const snapAddr = (snapshot.address || "").trim().toLowerCase();
  if (snapAddr) {
    const exactBoth = customer.addresses.find(
      (a) =>
        a.address.trim().toLowerCase() === snapAddr &&
        (!snapComp || a.companyName.trim().toLowerCase() === snapComp)
    );
    if (exactBoth) return exactBoth.id;
    const addrMatch = customer.addresses.find(
      (a) => a.address.trim().toLowerCase() === snapAddr
    );
    if (addrMatch) return addrMatch.id;
  }
  if (snapComp) {
    const compMatch = customer.addresses.find(
      (a) => a.companyName.trim().toLowerCase() === snapComp
    );
    if (compMatch) return compMatch.id;
  }
  return resolveDefaultAddress(customer)?.id || null;
}

export function buildAccountSearchKeywords(
  customer: QuotationCustomerOptionDTO
): string[] {
  const tokens: string[] = [];
  if (customer.name) tokens.push(customer.name);
  if (customer.country) tokens.push(customer.country);
  for (const addr of customer.addresses || []) {
    if (addr.companyName) tokens.push(addr.companyName);
    if (addr.title) tokens.push(addr.title);
  }
  for (const ct of customer.contacts || []) {
    if (ct.name) tokens.push(ct.name);
  }
  return tokens;
}
