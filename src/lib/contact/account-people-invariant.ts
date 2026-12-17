import type { ContactStatus, ContactType, Prisma } from "@prisma/client";

export interface CreateCompanyContactInput {
  name: string;
  role?: string;
  contactDepartment?: string;
  email?: string;
  emails?: string[];
  phone?: string;
  phones?: string[];
}

export interface CompanySeedForContacts {
  id: string;
  name: string;
  displayName?: string | null;
  email?: string | null;
  emails?: string[];
  phone?: string | null;
  phones?: string[];
  type: ContactType;
  status: ContactStatus;
}

export const LAST_CONTACT_DELETE_ERROR =
  "Cannot delete the last contact person. Every account must have at least 1 active contact.";

function normalizeChannelList(
  primary?: string | null,
  list?: string[] | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...(list || []), primary]) {
    const val = (raw || "").trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
  }
  return out;
}

/**
 * Guarantees every newly created Company (Account) has at least 1 active Contact (People).
 * - Uses caller-supplied contacts when provided (first contact inherits Account channels if blank)
 * - Falls back to 1 default active Contact named after Account Display Name (or Legal Name)
 */
export function buildInitialContactsForCompany(
  company: CompanySeedForContacts,
  inputContacts?: CreateCompanyContactInput[] | null
): Prisma.ContactCreateManyInput[] {
  const accountEmails = normalizeChannelList(company.email, company.emails);
  const accountPhones = normalizeChannelList(company.phone, company.phones);
  const fallbackName =
    (company.displayName || "").trim() || (company.name || "").trim();

  const validInputs = (inputContacts || []).filter((c) => c?.name?.trim());

  if (validInputs.length === 0) {
    return [
      {
        companyId: company.id,
        name: fallbackName,
        email: accountEmails[0] || null,
        emails: accountEmails,
        phone: accountPhones[0] || null,
        phones: accountPhones,
        type: company.type,
        status: company.status,
        isActive: true,
      },
    ];
  }

  return validInputs.map((ct, idx) => {
    const ownEmails = normalizeChannelList(ct.email, ct.emails);
    const ownPhones = normalizeChannelList(ct.phone, ct.phones);
    const resolvedEmails =
      ownEmails.length > 0 ? ownEmails : idx === 0 ? accountEmails : [];
    const resolvedPhones =
      ownPhones.length > 0 ? ownPhones : idx === 0 ? accountPhones : [];

    return {
      companyId: company.id,
      name: ct.name.trim(),
      role: ct.role?.trim() || null,
      contactDepartment: ct.contactDepartment?.trim() || null,
      email: resolvedEmails[0] || null,
      emails: resolvedEmails,
      phone: resolvedPhones[0] || null,
      phones: resolvedPhones,
      type: company.type,
      status: company.status,
      isActive: true,
    };
  });
}

/**
 * Checks whether deleting the specified contact ID(s) would leave any Account
 * without at least 1 active Contact person.
 */
export async function wouldLeaveAccountWithoutActiveContact(
  db: Pick<Prisma.TransactionClient, "contact">,
  companyId: string,
  deletingContactIds: string[]
): Promise<boolean> {
  const remainingActive = await db.contact.count({
    where: {
      companyId,
      isActive: true,
      id: { notIn: deletingContactIds },
    },
  });
  return remainingActive < 1;
}

export async function assertBulkDeleteKeepsActiveContacts(
  db: Pick<Prisma.TransactionClient, "contact">,
  contactIds: string[]
): Promise<void> {
  if (contactIds.length === 0) return;
  const targets = await db.contact.findMany({
    where: { id: { in: contactIds } },
    select: { id: true, companyId: true },
  });
  const byCompany = new Map<string, string[]>();
  for (const t of targets) {
    byCompany.set(t.companyId, [...(byCompany.get(t.companyId) || []), t.id]);
  }
  for (const [companyId, ids] of byCompany) {
    if (await wouldLeaveAccountWithoutActiveContact(db, companyId, ids)) {
      throw new Error(LAST_CONTACT_DELETE_ERROR);
    }
  }
}
