import prisma from "@/lib/prisma";
import {
  QuotationCustomerAddressOptionDTO,
  QuotationCustomerOptionDTO,
  QuotationCustomerSnapshot,
  QuotationShippingMarkOptionDTO,
} from "./quotation-dto";

export function formatCompanyAddressForQuotation(addr?: {
  formattedAddress?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  subdistrict?: string | null;
  district?: string | null;
  province?: string | null;
  postalCode?: string | null;
  country?: string | null;
} | null): string | null {
  if (!addr) return null;
  if (addr.formattedAddress?.trim()) return addr.formattedAddress.trim();
  const parts = [
    addr.addressLine1,
    addr.addressLine2,
    addr.subdistrict,
    addr.district,
    addr.province,
    addr.postalCode,
    addr.country,
  ]
    .map((p) => p?.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

function dedupeStrings(
  primary: string | null | undefined,
  list: string[] | null | undefined,
  normalizeKey: (s: string) => string
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw?: string | null) => {
    const val = (raw || "").trim();
    if (!val) return;
    const key = normalizeKey(val);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(val);
  };
  for (const item of list || []) push(item);
  push(primary);
  return out;
}

export async function fetchQuotationCustomerOptions(): Promise<
  QuotationCustomerOptionDTO[]
> {
  const companies = await prisma.company.findMany({
    select: {
      id: true,
      name: true,
      displayName: true,
      country: true,
      email: true,
      emails: true,
      phone: true,
      phones: true,
      address: true,
      contacts: {
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          email: true,
          emails: true,
          phone: true,
          phones: true,
          role: true,
        },
        orderBy: [{ createdAt: "asc" }],
      },
      addresses: {
        select: {
          id: true,
          title: true,
          companyName: true,
          type: true,
          taxId: true,
          branchNumber: true,
          formattedAddress: true,
          addressLine1: true,
          addressLine2: true,
          subdistrict: true,
          district: true,
          province: true,
          postalCode: true,
          country: true,
          isDefault: true,
        },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      },
      shippingMarks: {
        select: {
          id: true,
          mark: true,
          isDefault: true,
          usageCount: true,
          lastUsedAt: true,
        },
        orderBy: [{ isDefault: "desc" }, { lastUsedAt: "desc" }, { createdAt: "desc" }],
      },
      opportunities: {
        where: { status: "OPEN" },
        select: {
          id: true,
          topic: true,
        },
        orderBy: [{ updatedAt: "desc" }],
        take: 10,
      },
      quotations: {
        select: {
          quoteNumber: true,
          createdAt: true,
          _count: {
            select: { items: true },
          },
        },
        orderBy: [{ createdAt: "desc" }],
        take: 1,
      },
      _count: {
        select: { quotations: true },
      },
    },
  });

  const mapped: QuotationCustomerOptionDTO[] = companies.map((c) => {
    const latestQuote = c.quotations[0] || null;
    const legalFallback = (c.name || "").trim() || (c.displayName || "").trim();

    const addresses: QuotationCustomerAddressOptionDTO[] = c.addresses.map((addr) => ({
      id: addr.id,
      title: addr.title || null,
      companyName: addr.companyName?.trim() || legalFallback,
      type: addr.type,
      isDefault: addr.isDefault,
      address: formatCompanyAddressForQuotation(addr) || "",
      country: addr.country || c.country || null,
      taxId: addr.taxId?.trim() || null,
      branchNumber: addr.branchNumber?.trim() || null,
    }));

    const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0] || null;
    const resolvedAddress = defaultAddr?.address || c.address?.trim() || null;

    const emails = dedupeStrings(c.email, c.emails, (s) => s.toLowerCase());
    const phones = dedupeStrings(c.phone, c.phones, (s) =>
      s.replace(/[\s\-()]/g, "").toLowerCase()
    );

    const shippingMarks: QuotationShippingMarkOptionDTO[] = c.shippingMarks.map(
      (sm) => ({
        id: sm.id,
        mark: sm.mark,
        isDefault: sm.isDefault,
        usageCount: sm.usageCount,
        lastUsedAt: sm.lastUsedAt.toISOString(),
      })
    );

    return {
      id: c.id,
      name: c.name,
      displayName: c.displayName,
      country: c.country || defaultAddr?.country || null,
      email: emails[0] || null,
      emails,
      phone: phones[0] || null,
      phones,
      address: resolvedAddress,
      taxId: defaultAddr?.taxId || null,
      addresses,
      shippingMarks,
      contacts: c.contacts.map((ct) => {
        const ctEmails = dedupeStrings(ct.email, ct.emails, (s) => s.toLowerCase());
        const ctPhones = dedupeStrings(ct.phone, ct.phones, (s) =>
          s.replace(/[\s\-()]/g, "").toLowerCase()
        );
        return {
          id: ct.id,
          name: ct.name,
          email: ctEmails[0] || null,
          emails: ctEmails,
          phone: ctPhones[0] || null,
          phones: ctPhones,
          role: ct.role,
        };
      }),
      openOpportunities: c.opportunities.map((op) => ({
        id: op.id,
        topic: op.topic,
      })),
      lastQuotedAt: latestQuote ? latestQuote.createdAt.toISOString() : null,
      lastQuoteNumber: latestQuote?.quoteNumber || null,
      lastQuoteItemCount: latestQuote?._count.items || 0,
      quoteCount: c._count.quotations,
    };
  });

  return mapped.sort((a, b) => {
    if (a.lastQuotedAt && b.lastQuotedAt) {
      return b.lastQuotedAt.localeCompare(a.lastQuotedAt);
    }
    if (a.lastQuotedAt) return -1;
    if (b.lastQuotedAt) return 1;
    const nameA = (a.displayName || a.name || "").trim();
    const nameB = (b.displayName || b.name || "").trim();
    return nameA.localeCompare(nameB, undefined, { sensitivity: "base" });
  });
}

/**
 * Verifies the billing company name against the CRM Account's own addresses or
 * Legal/Display Name so documents stay strictly bound to `company.id` while
 * supporting multiple legal entities under one Account Display Name.
 */
export async function resolveVerifiedCustomerSnapshot(params: {
  company: {
    id: string;
    name: string;
    displayName: string | null;
    country: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  resolvedContactName: string | null;
  inputSnapshot: QuotationCustomerSnapshot | null | undefined;
}): Promise<QuotationCustomerSnapshot> {
  const { company, resolvedContactName, inputSnapshot } = params;
  const accountDisplayName = company.displayName?.trim() || company.name.trim();
  const legalName = company.name.trim() || accountDisplayName;

  const addresses = await prisma.companyAddress.findMany({
    where: { companyId: company.id },
    select: {
      id: true,
      companyName: true,
      isDefault: true,
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });

  let verifiedAddressId: string | null = null;
  let canonicalCompanyName = legalName;

  if (inputSnapshot?.addressId) {
    const matched = addresses.find((a) => a.id === inputSnapshot.addressId);
    if (matched) {
      verifiedAddressId = matched.id;
      canonicalCompanyName = matched.companyName?.trim() || legalName;
    }
  }

  if (!verifiedAddressId && inputSnapshot?.companyName?.trim()) {
    const requestedLower = inputSnapshot.companyName.trim().toLowerCase();
    const matchedByName = addresses.find(
      (a) => a.companyName?.trim().toLowerCase() === requestedLower
    );
    if (matchedByName) {
      verifiedAddressId = matchedByName.id;
      canonicalCompanyName = matchedByName.companyName!.trim();
    } else if (
      requestedLower === legalName.toLowerCase() ||
      requestedLower === accountDisplayName.toLowerCase()
    ) {
      canonicalCompanyName =
        requestedLower === legalName.toLowerCase() ? legalName : accountDisplayName;
    } else if (addresses.length > 0) {
      const def = addresses.find((a) => a.isDefault) || addresses[0];
      canonicalCompanyName = def.companyName?.trim() || legalName;
    }
  } else if (!verifiedAddressId && addresses.length > 0) {
    const def = addresses.find((a) => a.isDefault) || addresses[0];
    verifiedAddressId = def.id;
    canonicalCompanyName = def.companyName?.trim() || legalName;
  }

  return {
    companyId: company.id,
    addressId: verifiedAddressId,
    accountDisplayName,
    companyName: canonicalCompanyName,
    contactName: resolvedContactName || accountDisplayName,
    email: inputSnapshot?.email?.trim() || company.email || null,
    phone: inputSnapshot?.phone?.trim() || company.phone || null,
    address: inputSnapshot?.address?.trim() || company.address || null,
    country: inputSnapshot?.country?.trim() || company.country || null,
    taxId: inputSnapshot?.taxId?.trim() || null,
  };
}

/**
 * Automatically records / bumps a non-empty Shipping Mark for an Account
 * whenever a Quotation is created or updated so sales reps can reuse it later.
 */
export async function recordAccountShippingMarkUsage(
  companyId: string,
  rawShippingMark?: string | null
): Promise<void> {
  const mark = (rawShippingMark || "").trim();
  if (!companyId || !mark) return;
  try {
    const now = new Date();
    const existing = await prisma.companyShippingMark.findFirst({
      where: {
        companyId,
        mark: { equals: mark, mode: "insensitive" },
      },
      select: { id: true },
    });

    if (existing) {
      await prisma.companyShippingMark.update({
        where: { id: existing.id },
        data: {
          mark,
          usageCount: { increment: 1 },
          lastUsedAt: now,
        },
      });
      return;
    }

    const existingCount = await prisma.companyShippingMark.count({
      where: { companyId },
    });
    await prisma.companyShippingMark.create({
      data: {
        companyId,
        mark,
        isDefault: existingCount === 0,
        usageCount: 1,
        lastUsedAt: now,
      },
    });
  } catch (err) {
    console.warn("[recordAccountShippingMarkUsage] failed:", err);
  }
}
