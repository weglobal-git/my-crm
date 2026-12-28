import "server-only";

import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getCachedServerSession } from "@/lib/auth";
import { getUserVisibleMenuKeys } from "@/lib/actions/permission";
import { getContactActor, type ContactActor } from "@/lib/actions/contact";
import { maskEmail, maskPhone } from "@/lib/contact-utils";
import { buildOpportunityAccessWhere } from "@/lib/access/pipeline-policy";
import { normalizeCountryName } from "@/lib/data/countries";
import {
  buildPrismaTokenSearchWhere,
  prepareSmartSearchQuery,
  scoreSmartSearch,
} from "@/lib/smart-search";
import {
  GLOBAL_SEARCH_MIN_QUERY_LENGTH,
  type GlobalSearchAccountItem,
  type GlobalSearchCapabilities,
  type GlobalSearchContactItem,
  type GlobalSearchDealItem,
  type GlobalSearchProductItem,
  type GlobalSearchResponse,
} from "./global-search-dto";
import { searchProductsForQuery } from "./global-search-products-server";

const MAX_ACCOUNTS = 8;
const MAX_CONTACTS = 8;
const MAX_DEALS = 6;

function isSameDepartmentForActor(
  actor: ContactActor,
  deptName?: string | null
): boolean {
  if (actor.role === "ADMIN") return true;
  return Boolean(deptName && actor.departments.includes(deptName));
}

function buildDepartmentScopedContactEmailPhoneCondition(
  actor: ContactActor,
  token: string
): Prisma.ContactWhereInput[] {
  const emailPhoneOr: Prisma.ContactWhereInput[] = [
    { email: { contains: token, mode: "insensitive" } },
    { phone: { contains: token, mode: "insensitive" } },
  ];

  if (actor.role === "ADMIN") {
    return emailPhoneOr;
  }

  if (actor.departmentIds.length === 0) {
    return [];
  }

  return [
    {
      AND: [
        { departmentId: { in: actor.departmentIds } },
        { OR: emailPhoneOr },
      ],
    },
  ];
}

async function searchAccountsForQuery(
  query: string,
  actor: ContactActor
): Promise<GlobalSearchAccountItem[]> {
  const whereClause = buildPrismaTokenSearchWhere<Prisma.CompanyWhereInput>(
    query,
    (token) => [
      { displayName: { contains: token, mode: "insensitive" } },
      { name: { contains: token, mode: "insensitive" } },
      { country: { contains: token, mode: "insensitive" } },
      { email: { contains: token, mode: "insensitive" } },
      { phone: { contains: token, mode: "insensitive" } },
      { address: { contains: token, mode: "insensitive" } },
      {
        contacts: {
          some: {
            OR: [
              { name: { contains: token, mode: "insensitive" } },
              { role: { contains: token, mode: "insensitive" } },
              ...buildDepartmentScopedContactEmailPhoneCondition(actor, token),
            ],
          },
        },
      },
    ]
  );

  if (!whereClause) return [];

  const rows = await prisma.company.findMany({
    where: whereClause,
    select: {
      id: true,
      displayName: true,
      name: true,
      country: true,
      type: true,
      status: true,
      starRating: true,
      email: true,
      phone: true,
      address: true,
      _count: {
        select: {
          contacts: true,
          opportunities: true,
        },
      },
      contacts: {
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          email: true,
          phone: true,
          department: { select: { name: true } },
        },
        orderBy: [{ createdAt: "asc" }],
        take: 4,
      },
    },
    orderBy: [{ starRating: "desc" }, { updatedAt: "desc" }],
    take: 24,
  });

  if (rows.length === 0) return [];

  const prepared = prepareSmartSearchQuery(query);
  const ranked = rows
    .map((company, idx) => {
      const normalizedCountry = company.country
        ? normalizeCountryName(company.country)
        : null;
      const visibleContactStrings = company.contacts.flatMap((c) => {
        const sameDept = isSameDepartmentForActor(actor, c.department?.name);
        return [
          c.name,
          c.role,
          sameDept ? c.email : null,
          sameDept ? c.phone : null,
        ];
      });
      const score = scoreSmartSearch(
        [company.displayName, company.name],
        [
          normalizedCountry,
          company.country,
          company.email,
          company.phone,
          company.address,
          ...visibleContactStrings,
        ],
        prepared
      );
      const statusBoost = company.status === "QUALIFIED" ? 4 : 0;
      return {
        company,
        score: score + statusBoost + Math.min(company.starRating || 0, 5),
        idx,
      };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, MAX_ACCOUNTS);

  const selectedIds = ranked.map((r) => r.company.id);
  const oppGroups = await prisma.opportunity.groupBy({
    by: ["companyId", "status"],
    where: {
      companyId: { in: selectedIds },
      value: { gt: 0 },
    },
    _count: { id: true },
  });

  const oppStatsMap = new Map<string, { won: number; total: number }>();
  for (const row of oppGroups) {
    if (!row.companyId) continue;
    const cur = oppStatsMap.get(row.companyId) || { won: 0, total: 0 };
    cur.total += row._count.id;
    if (row.status === "WON") {
      cur.won += row._count.id;
    }
    oppStatsMap.set(row.companyId, cur);
  }

  return ranked.map(({ company }) => {
    const oppStats = oppStatsMap.get(company.id) || { won: 0, total: 0 };
    const successRate =
      oppStats.total > 0
        ? Math.round((oppStats.won / oppStats.total) * 100)
        : 0;

    return {
      id: company.id,
      displayName: company.displayName?.trim() || null,
      name: company.name,
      country: company.country ? normalizeCountryName(company.country) : null,
      type: company.type,
      status: company.status,
      starRating: company.starRating || 0,
      email: company.email?.trim() || null,
      phone: company.phone?.trim() || null,
      address: company.address?.trim() || null,
      contactsCount: company._count.contacts,
      totalDealsCount: oppStats.total,
      wonDealsCount: oppStats.won,
      successRate,
      contacts: company.contacts.map((c) => {
        const sameDept = isSameDepartmentForActor(actor, c.department?.name);
        return {
          id: c.id,
          name: c.name,
          role: c.role?.trim() || null,
          email: sameDept ? c.email : maskEmail(c.email),
          phone: sameDept ? c.phone : maskPhone(c.phone),
          isMasked: !sameDept,
          departmentName: c.department?.name || null,
        };
      }),
    };
  });
}

async function searchContactsForQuery(
  query: string,
  actor: ContactActor
): Promise<GlobalSearchContactItem[]> {
  const whereClause = buildPrismaTokenSearchWhere<Prisma.ContactWhereInput>(
    query,
    (token) => [
      { name: { contains: token, mode: "insensitive" } },
      { role: { contains: token, mode: "insensitive" } },
      { contactDepartment: { contains: token, mode: "insensitive" } },
      {
        company: {
          OR: [
            { displayName: { contains: token, mode: "insensitive" } },
            { name: { contains: token, mode: "insensitive" } },
            { country: { contains: token, mode: "insensitive" } },
          ],
        },
      },
      ...buildDepartmentScopedContactEmailPhoneCondition(actor, token),
    ]
  );

  if (!whereClause) return [];

  const rows = await prisma.contact.findMany({
    where: whereClause,
    select: {
      id: true,
      name: true,
      role: true,
      contactDepartment: true,
      email: true,
      phone: true,
      emails: true,
      phones: true,
      isActive: true,
      companyId: true,
      company: {
        select: {
          name: true,
          displayName: true,
          country: true,
          type: true,
        },
      },
      department: {
        select: {
          name: true,
        },
      },
    },
    orderBy: [{ isActive: "desc" }, { updatedAt: "desc" }],
    take: 24,
  });

  if (rows.length === 0) return [];

  const prepared = prepareSmartSearchQuery(query);
  const sanitized = rows.map((c, idx) => {
    const sameDept = isSameDepartmentForActor(actor, c.department?.name);
    const email = sameDept ? c.email : maskEmail(c.email);
    const phone = sameDept ? c.phone : maskPhone(c.phone);
    const emails = sameDept
      ? c.emails || []
      : (c.emails || []).map((e) => maskEmail(e) ?? "").filter(Boolean);
    const phones = sameDept
      ? c.phones || []
      : (c.phones || []).map((p) => maskPhone(p) ?? "").filter(Boolean);

    const score = scoreSmartSearch(
      [c.name, c.role],
      [
        c.contactDepartment,
        c.company.displayName,
        c.company.name,
        c.company.country,
        sameDept ? c.email : null,
        sameDept ? c.phone : null,
      ],
      prepared
    );

    return {
      item: {
        id: c.id,
        name: c.name,
        role: c.role?.trim() || null,
        contactDepartment: c.contactDepartment?.trim() || null,
        email: email?.trim() || null,
        phone: phone?.trim() || null,
        emails,
        phones,
        isMasked: !sameDept,
        isActive: c.isActive,
        companyId: c.companyId,
        companyName: c.company.name,
        companyDisplayName: c.company.displayName?.trim() || null,
        companyCountry: c.company.country
          ? normalizeCountryName(c.company.country)
          : null,
        companyType: c.company.type,
        departmentName: c.department?.name || null,
      } satisfies GlobalSearchContactItem,
      score: score + (c.isActive ? 5 : 0),
      idx,
    };
  });

  sanitized.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return sanitized.slice(0, MAX_CONTACTS).map((entry) => entry.item);
}

async function searchDealsForQuery(
  query: string,
  actor: ContactActor,
  canSeeDealFinancials: boolean
): Promise<GlobalSearchDealItem[]> {
  const searchWhere = buildPrismaTokenSearchWhere<Prisma.OpportunityWhereInput>(
    query,
    (token) => [
      { topic: { contains: token, mode: "insensitive" } },
      { hotNote: { contains: token, mode: "insensitive" } },
      { invoiceId: { contains: token, mode: "insensitive" } },
      {
        company: {
          OR: [
            { displayName: { contains: token, mode: "insensitive" } },
            { name: { contains: token, mode: "insensitive" } },
          ],
        },
      },
      { stage: { name: { contains: token, mode: "insensitive" } } },
      { owner: { name: { contains: token, mode: "insensitive" } } },
    ]
  );

  if (!searchWhere) return [];

  const accessWhere = buildOpportunityAccessWhere({
    id: actor.id,
    name: actor.name,
    role: actor.role,
    departments: actor.departments,
    departmentIds: actor.departmentIds,
  });

  const where: Prisma.OpportunityWhereInput =
    Object.keys(accessWhere).length > 0
      ? { AND: [accessWhere, searchWhere] }
      : searchWhere;

  const rows = await prisma.opportunity.findMany({
    where,
    select: {
      id: true,
      topic: true,
      status: true,
      type: true,
      value: true,
      currency: true,
      dueDate: true,
      goodsReadyDate: true,
      goodsLoadingDate: true,
      companyId: true,
      company: {
        select: {
          displayName: true,
          name: true,
        },
      },
      stage: {
        select: {
          name: true,
        },
      },
      owner: {
        select: {
          name: true,
        },
      },
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 18,
  });

  if (rows.length === 0) return [];

  const prepared = prepareSmartSearchQuery(query);
  const ranked = rows
    .map((deal, idx) => {
      const companyName =
        deal.company?.displayName?.trim() || deal.company?.name || null;
      const score = scoreSmartSearch(
        [deal.topic],
        [companyName, deal.company?.name, deal.stage?.name, deal.owner?.name],
        prepared
      );
      const openBoost = deal.status === "OPEN" ? 10 : 0;
      return {
        item: {
          id: deal.id,
          topic: deal.topic,
          status: deal.status,
          type: deal.type,
          stageName: deal.stage?.name || null,
          companyId: deal.companyId,
          companyName,
          ownerName: deal.owner?.name || null,
          value: canSeeDealFinancials ? deal.value : null,
          currency: canSeeDealFinancials ? deal.currency || "THB" : null,
          dueDate: deal.dueDate ? deal.dueDate.toISOString() : null,
          goodsReadyDate: deal.goodsReadyDate
            ? deal.goodsReadyDate.toISOString()
            : null,
          goodsLoadingDate: deal.goodsLoadingDate
            ? deal.goodsLoadingDate.toISOString()
            : null,
        } satisfies GlobalSearchDealItem,
        score: score + openBoost,
        idx,
      };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  return ranked.slice(0, MAX_DEALS).map((entry) => entry.item);
}

export async function executeGlobalSearch(
  rawQuery: string
): Promise<GlobalSearchResponse> {
  const session = await getCachedServerSession();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const actor = await getContactActor(session);
  const isAdmin = actor.role === "ADMIN";
  const visibleKeys = isAdmin ? [] : await getUserVisibleMenuKeys(actor.id);
  const hasAny = (keys: readonly string[]) =>
    isAdmin || keys.some((k) => visibleKeys.includes(k));

  const capabilities: GlobalSearchCapabilities = {
    canSearchProducts: hasAny(["product", "quotation", "pipeline.information"]),
    canSearchAccounts: hasAny(["contact", "pipeline.information"]),
    canSearchDeals: hasAny(["pipeline"]),
    canOpenProductPage: hasAny(["product", "quotation", "pipeline.information"]),
    canOpenContactPage: hasAny(["contact"]),
    canOpenContactInbox: hasAny(["contact.email"]),
    canOpenPipelinePage: hasAny(["pipeline"]),
  };

  const query = rawQuery.trim();
  if (query.length < GLOBAL_SEARCH_MIN_QUERY_LENGTH) {
    return {
      query,
      products: [],
      accounts: [],
      contacts: [],
      deals: [],
      capabilities,
    };
  }

  const canSeeDealFinancials = hasAny(["pipeline.information"]);

  const [products, accounts, contacts, deals] = await Promise.all([
    capabilities.canSearchProducts
      ? searchProductsForQuery(query)
      : Promise.resolve<GlobalSearchProductItem[]>([]),
    capabilities.canSearchAccounts
      ? searchAccountsForQuery(query, actor)
      : Promise.resolve<GlobalSearchAccountItem[]>([]),
    capabilities.canSearchAccounts
      ? searchContactsForQuery(query, actor)
      : Promise.resolve<GlobalSearchContactItem[]>([]),
    capabilities.canSearchDeals
      ? searchDealsForQuery(query, actor, canSeeDealFinancials)
      : Promise.resolve<GlobalSearchDealItem[]>([]),
  ]);

  return {
    query,
    products,
    accounts,
    contacts,
    deals,
    capabilities,
  };
}
