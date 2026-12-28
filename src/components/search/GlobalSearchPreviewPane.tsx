"use client";

import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Briefcase,
  Building2,
  Check,
  Copy,
  Lock,
  Mail,
  MapPin,
  Package,
  Phone,
  Search,
  Star,
  User,
} from "lucide-react";
import { IconMap } from "@/lib/menu-registry";
import type { QuotationCurrency } from "@/lib/quotation/quotation-dto";
import type {
  GlobalSearchAccountItem,
  GlobalSearchCapabilities,
  GlobalSearchContactItem,
  GlobalSearchDealItem,
  GlobalSearchProductItem,
} from "@/lib/search/global-search-dto";
import { GlobalSearchProductPreview } from "./GlobalSearchProductPreview";

export interface GlobalSearchPageItem {
  key: string;
  label: string;
  href: string;
  iconName?: string;
  parentLabel?: string;
}

export type GlobalSearchResultEntry =
  | { kind: "product"; id: string; data: GlobalSearchProductItem }
  | { kind: "account"; id: string; data: GlobalSearchAccountItem }
  | { kind: "contact"; id: string; data: GlobalSearchContactItem }
  | { kind: "deal"; id: string; data: GlobalSearchDealItem }
  | { kind: "page"; id: string; data: GlobalSearchPageItem };

interface GlobalSearchPreviewPaneProps {
  entry: GlobalSearchResultEntry | null;
  currency: QuotationCurrency;
  onCurrencyChange: (currency: QuotationCurrency) => void;
  capabilities: GlobalSearchCapabilities;
  onNavigate: (href: string) => void;
  onOpenLightbox?: (url: string, name: string) => void;
  onMobileBack?: () => void;
}

function formatAccountType(raw: string): string {
  if (!raw) return "—";
  if (raw === "TRADER") return "Trader";
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase().replace(/_/g, " ");
}

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function formatDealValue(value: number | null, currency: string | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const cur = (currency || "THB").toUpperCase();
  const formatted = value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return cur === "USD" ? `$${formatted}` : `฿${formatted}`;
}

export function GlobalSearchPreviewPane({
  entry,
  currency,
  onCurrencyChange,
  capabilities,
  onNavigate,
  onOpenLightbox,
  onMobileBack,
}: GlobalSearchPreviewPaneProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCopy = (key: string, value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1600);
  };

  if (!entry) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-6 py-8 text-center">
        <div className="w-10 h-10 rounded-xl bg-[#252728] border border-[#3A3B3C] flex items-center justify-center mb-3">
          <Search className="w-4 h-4 text-[#C7F33C]" />
        </div>
        <p className="text-xs font-semibold text-slate-200">Global CRM Search</p>
        <p className="text-[11px] text-slate-400 mt-1 max-w-[280px] leading-relaxed">
          Type a product name, formula, HS-Code, SKU, account, contact, or deal to inspect specs and pricing instantly.
        </p>
      </div>
    );
  }

  const mobileBackBar = onMobileBack ? (
    <div className="md:hidden flex items-center gap-2 px-3 py-2 border-b border-[#3A3B3C]/70 bg-[#252728] shrink-0">
      <button
        type="button"
        onClick={onMobileBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Back to results</span>
      </button>
    </div>
  ) : null;

  if (entry.kind === "product") {
    return (
      <GlobalSearchProductPreview
        product={entry.data}
        currency={currency}
        onCurrencyChange={onCurrencyChange}
        canOpenProductPage={capabilities.canOpenProductPage}
        copiedKey={copiedKey}
        onCopy={handleCopy}
        onNavigate={onNavigate}
        onOpenLightbox={onOpenLightbox}
        mobileBackBar={mobileBackBar}
      />
    );
  }

  if (entry.kind === "account") {
    const account = entry.data;
    const primaryTitle = account.displayName || account.name;
    const showOfficial =
      account.displayName &&
      account.name.trim().toLowerCase() !== account.displayName.trim().toLowerCase();

    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {mobileBackBar}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className="px-4 pt-3.5 pb-3 border-b border-[#3A3B3C]/60">
            <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 uppercase tracking-wider">
                {formatAccountType(account.type)}
              </span>
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                  account.status === "QUALIFIED"
                    ? "bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/30"
                    : "bg-[#3A3B3C] text-slate-400 border border-[#4E4F50]"
                }`}
              >
                {account.status}
              </span>
              {account.starRating > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#C7F33C] tabular-nums">
                  <Star className="w-3 h-3 fill-[#C7F33C]" />
                  {account.starRating}/5
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-100 leading-snug">{primaryTitle}</h3>
            {showOfficial && <p className="text-xs text-slate-400 mt-0.5">{account.name}</p>}
          </div>

          <div className="px-4 py-3 border-b border-[#3A3B3C]/60 divide-y divide-[#3A3B3C]/50 text-xs">
            <div className="py-1.5 first:pt-0 flex items-center justify-between gap-3">
              <span className="text-slate-400">Country</span>
              <span className="text-slate-200">{account.country || "—"}</span>
            </div>
            <div className="py-1.5 flex items-center justify-between gap-3 tabular-nums">
              <span className="text-slate-400">Deals</span>
              <span className="text-slate-200">
                {account.wonDealsCount}/{account.totalDealsCount} Won ({account.successRate}%)
              </span>
            </div>
            {account.email && (
              <div className="py-1.5 flex items-center justify-between gap-3">
                <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                  <Mail className="w-3 h-3" /> Email
                </span>
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-slate-200 truncate">{account.email}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(`acc-email-${account.id}`, account.email!)}
                    className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C] cursor-pointer shrink-0"
                    title="Copy email"
                  >
                    {copiedKey === `acc-email-${account.id}` ? <Check className="w-3 h-3 text-[#C7F33C]" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            )}
            {account.phone && (
              <div className="py-1.5 flex items-center justify-between gap-3">
                <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                  <Phone className="w-3 h-3" /> Phone
                </span>
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-slate-200 tabular-nums truncate">{account.phone}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(`acc-phone-${account.id}`, account.phone!)}
                    className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C] cursor-pointer shrink-0"
                    title="Copy phone"
                  >
                    {copiedKey === `acc-phone-${account.id}` ? <Check className="w-3 h-3 text-[#C7F33C]" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            )}
            {account.address && (
              <div className="py-1.5 flex items-start justify-between gap-3">
                <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                  <MapPin className="w-3 h-3 mt-0.5" /> Address
                </span>
                <span className="text-slate-300 text-right leading-relaxed">{account.address}</span>
              </div>
            )}
          </div>

          <div className="px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Contacts ({account.contactsCount})
            </div>
            {account.contacts.length === 0 ? (
              <p className="text-xs text-slate-500">No active contacts listed</p>
            ) : (
              <div className="divide-y divide-[#3A3B3C]/50">
                {account.contacts.map((c) => (
                  <div key={c.id} className="py-2 first:pt-0 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-200 truncate">{c.name}</span>
                        {c.role && <span className="text-[11px] text-slate-400 truncate">· {c.role}</span>}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5 flex items-center gap-2">
                        {c.isMasked && <Lock className="w-3 h-3 text-slate-500 shrink-0" />}
                        <span className="truncate">
                          {[c.email, c.phone].filter(Boolean).join(" · ") || "No contact info"}
                        </span>
                      </div>
                    </div>
                    {capabilities.canOpenContactPage && (
                      <button
                        type="button"
                        onClick={() =>
                          onNavigate(
                            `/contact?accountId=${encodeURIComponent(account.id)}&tab=people&contactId=${encodeURIComponent(c.id)}`
                          )
                        }
                        className="text-[11px] text-slate-400 hover:text-[#C7F33C] px-2 py-1 rounded hover:bg-[#3A3B3C] transition-colors shrink-0 cursor-pointer"
                      >
                        View
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {capabilities.canOpenContactPage && (
          <div className="px-4 py-2.5 border-t border-[#3A3B3C]/70 bg-[#252728] flex items-center justify-between gap-2 shrink-0">
            <div>
              {capabilities.canOpenContactInbox && (
                <button
                  type="button"
                  onClick={() => onNavigate(`/contact?accountId=${encodeURIComponent(account.id)}&tab=email`)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#4E4F50] text-slate-200 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Open Inbox</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate(`/contact?accountId=${encodeURIComponent(account.id)}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors cursor-pointer"
            >
              <span>Open Account</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  if (entry.kind === "contact") {
    const contact = entry.data;
    const companyTitle = contact.companyDisplayName || contact.companyName;

    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {mobileBackBar}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className="px-4 pt-3.5 pb-3 border-b border-[#3A3B3C]/60">
            <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 uppercase tracking-wider">
                Contact
              </span>
              {!contact.isActive && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-red-900/30 border border-red-900/50 text-red-400 text-[10px] font-semibold uppercase tracking-wider">
                  Inactive
                </span>
              )}
              {contact.isMasked && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#3A3B3C] text-slate-400 text-[10px] font-medium">
                  <Lock className="w-2.5 h-2.5" />
                  Department masked
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-100 leading-snug">{contact.name}</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {[contact.role, contact.contactDepartment].filter(Boolean).join(" · ") || companyTitle}
            </p>
          </div>

          <div className="px-4 py-3 divide-y divide-[#3A3B3C]/50 text-xs">
            <div className="py-2 first:pt-0 flex items-center justify-between gap-3">
              <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                <Building2 className="w-3 h-3" /> Account
              </span>
              <span className="text-slate-100 font-medium text-right truncate">{companyTitle}</span>
            </div>
            {contact.companyCountry && (
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Country</span>
                <span className="text-slate-200">{contact.companyCountry}</span>
              </div>
            )}
            <div className="py-2 flex items-center justify-between gap-3">
              <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                <Mail className="w-3 h-3" /> Email
              </span>
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-slate-200 truncate">{contact.email || "—"}</span>
                {contact.email && !contact.isMasked && (
                  <button
                    type="button"
                    onClick={() => handleCopy(`c-email-${contact.id}`, contact.email!)}
                    className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C] cursor-pointer shrink-0"
                    title="Copy email"
                  >
                    {copiedKey === `c-email-${contact.id}` ? <Check className="w-3 h-3 text-[#C7F33C]" /> : <Copy className="w-3 h-3" />}
                  </button>
                )}
              </div>
            </div>
            <div className="py-2 flex items-center justify-between gap-3">
              <span className="text-slate-400 inline-flex items-center gap-1.5 shrink-0">
                <Phone className="w-3 h-3" /> Phone
              </span>
              <div className="flex items-center gap-1 min-w-0">
                <span className="text-slate-200 tabular-nums truncate">{contact.phone || "—"}</span>
                {contact.phone && !contact.isMasked && (
                  <button
                    type="button"
                    onClick={() => handleCopy(`c-phone-${contact.id}`, contact.phone!)}
                    className="p-1 rounded text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C] cursor-pointer shrink-0"
                    title="Copy phone"
                  >
                    {copiedKey === `c-phone-${contact.id}` ? <Check className="w-3 h-3 text-[#C7F33C]" /> : <Copy className="w-3 h-3" />}
                  </button>
                )}
              </div>
            </div>
            {contact.departmentName && (
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Owner Dept</span>
                <span className="text-slate-300">{contact.departmentName}</span>
              </div>
            )}
          </div>
        </div>

        {capabilities.canOpenContactPage && (
          <div className="px-4 py-2.5 border-t border-[#3A3B3C]/70 bg-[#252728] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  `/contact?accountId=${encodeURIComponent(contact.companyId)}&tab=people&contactId=${encodeURIComponent(contact.id)}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors cursor-pointer"
            >
              <span>Open Contact</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  if (entry.kind === "deal") {
    const deal = entry.data;
    const dueText = formatShortDate(deal.dueDate);
    const readyText = formatShortDate(deal.goodsReadyDate);
    const loadingText = formatShortDate(deal.goodsLoadingDate);

    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {mobileBackBar}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          <div className="px-4 pt-3.5 pb-3 border-b border-[#3A3B3C]/60">
            <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider ${
                  deal.status === "OPEN"
                    ? "bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/30"
                    : deal.status === "WON"
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-red-900/30 text-red-400 border border-red-900/50"
                }`}
              >
                {deal.status}
              </span>
              {deal.stageName && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] text-[10px] font-medium text-slate-300">
                  {deal.stageName}
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-100 leading-snug">{deal.topic}</h3>
            {deal.companyName && <p className="text-xs text-slate-400 mt-0.5">{deal.companyName}</p>}
          </div>

          <div className="px-4 py-3 divide-y divide-[#3A3B3C]/50 text-xs">
            {deal.value !== null && (
              <div className="py-2 first:pt-0 flex items-center justify-between gap-3 tabular-nums">
                <span className="text-slate-400">Deal Value</span>
                <span className="text-sm font-semibold text-[#C7F33C]">
                  {formatDealValue(deal.value, deal.currency)}
                </span>
              </div>
            )}
            {deal.ownerName && (
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400 inline-flex items-center gap-1.5">
                  <User className="w-3 h-3" /> Owner
                </span>
                <span className="text-slate-200">{deal.ownerName}</span>
              </div>
            )}
            {dueText && (
              <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
                <span className="text-slate-400">Due Date</span>
                <span className="text-slate-200">{dueText}</span>
              </div>
            )}
            {readyText && (
              <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
                <span className="text-slate-400">Goods Ready</span>
                <span className="text-slate-200">{readyText}</span>
              </div>
            )}
            {loadingText && (
              <div className="py-2 flex items-center justify-between gap-3 tabular-nums">
                <span className="text-slate-400">Loading Date</span>
                <span className="text-slate-200">{loadingText}</span>
              </div>
            )}
          </div>
        </div>

        {capabilities.canOpenPipelinePage && (
          <div className="px-4 py-2.5 border-t border-[#3A3B3C]/70 bg-[#252728] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(`/pipeline?dealId=${encodeURIComponent(deal.id)}`)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors cursor-pointer"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Open Deal</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const page = entry.data;
  const PageIcon = page.iconName ? IconMap[page.iconName] || Search : Search;
  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between p-5">
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#252728] border border-[#3A3B3C] flex items-center justify-center text-[#C7F33C]">
            <PageIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-100 truncate">{page.label}</h3>
            {page.parentLabel && <p className="text-xs text-slate-400 truncate">{page.parentLabel}</p>}
          </div>
        </div>

        <div className="pt-3 border-t border-[#3A3B3C]/60 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Quick Global Lookup
          </div>
          <div className="space-y-1.5 text-xs text-slate-400">
            {capabilities.canSearchProducts && (
              <div className="flex items-center gap-2">
                <Package className="w-3.5 h-3.5 text-[#C7F33C] shrink-0" />
                <span>
                  <strong className="text-slate-200 font-medium">Products</strong> — name, formula, HS-Code, SKU, quotation &amp; step price
                </span>
              </div>
            )}
            {capabilities.canSearchAccounts && (
              <>
                <div className="flex items-center gap-2">
                  <Building2 className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  <span>
                    <strong className="text-slate-200 font-medium">Accounts</strong> — company name, country, email, phone
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <User className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  <span>
                    <strong className="text-slate-200 font-medium">Contacts</strong> — person name, role, email, phone
                  </span>
                </div>
              </>
            )}
            {capabilities.canSearchDeals && (
              <div className="flex items-center gap-2">
                <Briefcase className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                <span>
                  <strong className="text-slate-200 font-medium">Deals</strong> — deal topic, invoice ID, stage, owner
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => onNavigate(page.href)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors cursor-pointer"
        >
          <span>Go to {page.label}</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
