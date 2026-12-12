"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  Anchor,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
} from "lucide-react";
import {
  findNearestCountryPort,
  formatPortDistanceKm,
} from "@/lib/plan/core/country-ports";
import type { TrackingCardDto } from "@/lib/plan/core/tracking-types";
import type { ExportImporterItem } from "@/lib/plan/plan-snapshot";
import { ImporterFinancialCard } from "../ImporterFinancialCard";
import { ImporterPartnerDossierSection } from "../ImporterPartnerDossierSection";

const ExportLocationMap = dynamic(
  () => import("../ExportLocationMap").then((m) => m.ExportLocationMap),
  { ssr: false }
);

interface TrackingIntelTabProps {
  card: TrackingCardDto;
  importerDetail: ExportImporterItem | null;
}

function toSafeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) return null;
  if (!hasScheme && (/^[/\\]/.test(trimmed) || /\s/.test(trimmed))) return null;
  try {
    const parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeWhatsappDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, "");
  return digits.length >= 7 ? digits : null;
}

function parseSummaryBlocks(raw: string | null): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const byLines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[\s•*\-–—]+/, "").trim())
    .filter(Boolean);
  if (byLines.length >= 2) return byLines;
  const byMidDot = trimmed
    .split(/\s*[•;]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return byMidDot.length >= 2 ? byMidDot : [trimmed];
}

function extractHost(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return urlStr;
  }
}

function formatShortDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function formatResearchChannel(channel: string | null | undefined): string {
  if (channel === "ANTIGRAVITY_LOCAL_AGENT") return "Local AI ($0)";
  if (channel === "WEB_GEMINI_API") return "Gemini API";
  if (channel === "HUMAN_ANALYST") return "Verified Analyst";
  return channel || "Research";
}

function buildFallbackResearchPrompt(companyName: string, countryCode: string): string {
  return `Run priority deep research for queued SB Interlab export importer "${companyName}" (${countryCode}) using: npm --prefix /Users/light/my-crm run export-job:claim -- --job deep_company_research --country ${countryCode} --limit 1, research via search_web and export-job:fetch-page (evaluate all 8 SB Interlab long-term partner pillars into structuredFindingsJson.partnerDossier), and ingest via export-job:ingest.`;
}

/**
 * Full Company Profile & 8-Pillar SB Partner Due-Diligence tab inside Progress Tracking drawer,
 * mirroring Market Intelligence ImporterDetailDrawer so users never need to switch back.
 */
export const TrackingIntelTab = React.memo(function TrackingIntelTab({
  card,
  importerDetail,
}: TrackingIntelTabProps) {
  const [showMap, setShowMap] = useState(false);
  const [isQueuingResearch, setIsQueuingResearch] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [isSavingAccount, setIsSavingAccount] = useState<
    "ACTIVE" | "FUTURE_POOL" | null
  >(null);
  const [accountSyncState, setAccountSyncState] = useState<{
    entityId: string;
    msg: string | null;
    companyId: string | null;
  } | null>(null);

  const activeSyncState =
    accountSyncState?.entityId === card.id ? accountSyncState : null;
  const accountSyncMsg = activeSyncState?.msg ?? null;
  const effectiveCrmCompanyId =
    activeSyncState?.companyId ??
    importerDetail?.crmCompanyId ??
    card.crmCompanyId ??
    null;

  const handleSaveToCrmAccount = async (
    accountMode: "ACTIVE" | "FUTURE_POOL"
  ) => {
    setIsSavingAccount(accountMode);
    setAccountSyncState({
      entityId: card.id,
      msg: null,
      companyId: activeSyncState?.companyId ?? null,
    });
    try {
      const accountType =
        card.trackingGoal === "SERVICE_PARTNER" ? "PARTNER" : "CUSTOMER";
      const res = await fetch(`/api/plan/importers/${card.id}/push-crm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          createOpportunity: false,
          accountMode,
          accountType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAccountSyncState({
          entityId: card.id,
          msg: data.error || "Failed to save to CRM Account",
          companyId: activeSyncState?.companyId ?? null,
        });
        return;
      }
      const nextCid = data.companyId
        ? String(data.companyId)
        : (activeSyncState?.companyId ?? null);
      const total = Number(data.totalContactsInAccount ?? 0);
      const synced = Number(data.contactsSyncedCount ?? 0);
      const poolLabel =
        accountMode === "FUTURE_POOL" ? "Future Pool (OFF)" : "Active Account (ON)";
      setAccountSyncState({
        entityId: card.id,
        companyId: nextCid,
        msg:
          synced > 0
            ? `Saved +${synced} contact(s) to ${poolLabel} (${total} total)`
            : `Synced to ${poolLabel} (${total} contacts)`,
      });
    } catch {
      setAccountSyncState({
        entityId: card.id,
        msg: "Network error saving to Account",
        companyId: activeSyncState?.companyId ?? null,
      });
    } finally {
      setIsSavingAccount(null);
    }
  };

  const qualification = importerDetail?.qualification ?? null;
  const latestResearch = importerDetail?.latestResearch ?? null;
  const summaryText =
    qualification?.summaryTh ||
    latestResearch?.summary ||
    null;

  const contactsList = Array.isArray(importerDetail?.contacts)
    ? importerDetail.contacts
    : [];
  const personContacts = contactsList.filter((c) => c.contactType === "PERSON");
  const roleInboxContacts = contactsList.filter((c) => c.contactType !== "PERSON");
  const decisionMakers = importerDetail?.decisionMakers ?? [];
  const totalContactsCount =
    contactsList.length > 0 ? contactsList.length : decisionMakers.length;

  const brandEvidenceTags = Array.from(
    new Set(
      [
        ...(importerDetail?.topSuppliers ?? []),
        ...(importerDetail?.brandsOrProducts ?? []),
      ]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  ).slice(0, 16);

  const phone = importerDetail?.phone ?? card.phone;
  const email = importerDetail?.email ?? card.email;
  const website = importerDetail?.website ?? card.website;
  const address = importerDetail?.address ?? card.address;
  const lat = importerDetail?.latitude ?? card.latitude;
  const lng = importerDetail?.longitude ?? card.longitude;
  const companyWhatsappDigits = sanitizeWhatsappDigits(
    importerDetail?.whatsappDigits ?? card.whatsappDigits
  );
  const websiteHref = toSafeHttpUrl(website);

  const hasCoordinates =
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001);

  const nearestPort = hasCoordinates
    ? findNearestCountryPort(card.countryCode, lat as number, lng as number)
    : null;
  const nearestPortLabel = nearestPort
    ? `${nearestPort.port.name} (${nearestPort.port.code}) · ${formatPortDistanceKm(nearestPort.distanceKm)}`
    : null;
  const googleMapsHref = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
    : address
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${card.companyName}, ${address}`
        )}`
      : null;

  const fdaSkus = importerDetail?.totalFdaSkus ?? card.totalActiveFdaSkus ?? 0;
  const blShipments = importerDetail?.totalBlShipments24m ?? card.totalBlShipments24m ?? 0;
  const researchStatus = importerDetail?.deepResearchStatus ?? "IDLE";

  const validCitations = latestResearch
    ? latestResearch.citations
        .map((c) => ({ ...c, href: toSafeHttpUrl(c.url) }))
        .filter((c): c is typeof c & { href: string } => Boolean(c.href))
    : [];

  const handleRunDeepResearch = async () => {
    if (isQueuingResearch) return;
    setIsQueuingResearch(true);
    try {
      const res = await fetch(
        `/api/plan/importers/${encodeURIComponent(card.id)}/queue-research`,
        { method: "POST" }
      );
      const data = (await res.json().catch(() => ({}))) as { prompt?: string };
      const prompt =
        data.prompt || buildFallbackResearchPrompt(card.companyName, card.countryCode);
      await navigator.clipboard.writeText(prompt).catch(() => undefined);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2400);
    } finally {
      setIsQueuingResearch(false);
    }
  };

  const handleCopyPrompt = async () => {
    const prompt = buildFallbackResearchPrompt(card.companyName, card.countryCode);
    await navigator.clipboard.writeText(prompt).catch(() => undefined);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-3.5 space-y-4 hide-scrollbar">
      {/* Section 1: Qualification Strip + Bulleted Company Summary */}
      <section className="space-y-2.5">
        {qualification && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
            <span className="font-semibold text-slate-200">
              {qualification.businessRole.replace(/_/g, " ")}
            </span>
            <span className="text-slate-600">·</span>
            <span>
              Import: {qualification.importExperience.replace(/_/g, " ")}
            </span>
            {qualification.obmFit && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-[#C7F33C] font-medium">OBM Fit</span>
              </>
            )}
            {qualification.oemFit && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-slate-200">OEM Fit</span>
              </>
            )}
            {qualification.carriedOriginCountries.length > 0 && (
              <>
                <span className="text-slate-600">·</span>
                <span>
                  Origins: {qualification.carriedOriginCountries.join(", ")}
                </span>
              </>
            )}
          </div>
        )}

        {summaryText ? (
          (() => {
            const blocks = parseSummaryBlocks(summaryText);
            if (blocks.length >= 2) {
              return (
                <ul className="space-y-1.5 text-[12.5px] text-slate-200 leading-relaxed pl-3.5 list-disc marker:text-slate-500">
                  {blocks.map((line, idx) => (
                    <li key={idx}>{line}</li>
                  ))}
                </ul>
              );
            }
            return (
              <p className="text-[12.5px] text-slate-200 leading-relaxed">
                {blocks[0]}
              </p>
            );
          })()
        ) : (
          <p className="text-[12px] text-slate-500">
            No profile summary yet — click Run Now below to generate the 8-pillar SB Interlab partner dossier.
          </p>
        )}
      </section>

      {/* Section 1.5: Verified Financial Profile (Official AFS PDF / Free Gov APIs) */}
      <ImporterFinancialCard
        entityId={card.id}
        companyName={card.companyName}
        countryCode={card.countryCode}
        initialProfile={importerDetail?.financialProfile ?? null}
      />

      {/* Section 2: 8-Pillar SB Interlab Partner Due-Diligence */}
      <ImporterPartnerDossierSection
        dossier={latestResearch?.partnerDossier ?? null}
        carriedOrigins={qualification?.carriedOriginCountries ?? []}
        carriedBrands={brandEvidenceTags}
        obmFit={qualification?.obmFit}
        oemFit={qualification?.oemFit}
        fdaSkus={fdaSkus}
        blShipments={blShipments}
        nearestPortLabel={nearestPortLabel}
        researchStatus={researchStatus}
        isQueuingResearch={isQueuingResearch}
        copiedPrompt={copiedPrompt}
        onRunDeepResearch={() => void handleRunDeepResearch()}
        onCopyPrompt={() => void handleCopyPrompt()}
      />

      {/* Section 3: Contact & Location */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Contact &amp; Location
          </h3>
          <div className="flex items-center gap-3 text-[11px]">
            {hasCoordinates && (
              <button
                type="button"
                onClick={() => setShowMap((v) => !v)}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
              >
                <MapPin className="w-3 h-3" />
                <span>{showMap ? "Hide Map" : "Show Map"}</span>
                {showMap ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}
            {googleMapsHref && (
              <a
                href={googleMapsHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-400 hover:text-[#C7F33C] transition-colors"
              >
                <span>Maps</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-[12px]">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Phone
            </div>
            <div className="flex items-center gap-2 mt-0.5 min-w-0">
              {phone ? (
                <a
                  href={`tel:${phone}`}
                  className="text-slate-200 hover:text-[#C7F33C] tabular-nums truncate"
                >
                  {phone}
                </a>
              ) : companyWhatsappDigits ? (
                <span className="text-slate-200 tabular-nums truncate">
                  +{companyWhatsappDigits}
                </span>
              ) : (
                <span className="text-slate-500">—</span>
              )}
              {companyWhatsappDigits && (
                <a
                  href={`https://wa.me/${companyWhatsappDigits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-emerald-300 hover:underline shrink-0"
                >
                  <MessageCircle className="w-3 h-3" />
                  <span>WA</span>
                </a>
              )}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">
              Email
            </div>
            <div className="mt-0.5 truncate">
              {email ? (
                <a
                  href={`mailto:${email}`}
                  className="text-slate-200 hover:text-[#C7F33C] truncate"
                  title={email}
                >
                  {email}
                </a>
              ) : (
                <span className="text-slate-500">—</span>
              )}
            </div>
          </div>

          {websiteHref && (
            <div className="sm:col-span-2 min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                Website
              </div>
              <a
                href={websiteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#C7F33C] hover:underline mt-0.5 break-all"
              >
                <Globe className="w-3 h-3 shrink-0" />
                <span>{website}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </a>
            </div>
          )}

          {address && (
            <div className="sm:col-span-2 min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                Address
              </div>
              <p className="text-slate-300 leading-snug mt-0.5">{address}</p>
            </div>
          )}
        </div>

        {nearestPortLabel && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
            <Anchor className="w-3 h-3 text-slate-500 shrink-0" />
            <span>Nearest Sea Port:</span>
            <span className="text-slate-200 font-medium">{nearestPortLabel}</span>
          </div>
        )}

        {showMap && hasCoordinates && (
          <div className="pt-1">
            <ExportLocationMap
              mode="single"
              pin={{
                lat: lat as number,
                lng: lng as number,
                name: card.companyName,
                address,
              }}
              nearestPort={nearestPort}
            />
          </div>
        )}
      </section>

      {/* Section 4: Decision Makers & Contacts */}
      <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Decision Makers &amp; Contacts
            <span className="ml-1.5 text-slate-500 tabular-nums">
              {totalContactsCount}
            </span>
          </h3>
          <div className="flex items-center gap-1.5 flex-wrap">
            {effectiveCrmCompanyId && (
              <a
                href="/contact"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#242D16] border border-[#688523] text-[10px] font-semibold text-[#C7F33C] hover:underline"
                title="Open in CRM Accounts & Contacts (/contact)"
              >
                <Check className="w-2.5 h-2.5" />
                <span>In Account</span>
              </a>
            )}
            <button
              type="button"
              disabled={isSavingAccount !== null}
              onClick={() => void handleSaveToCrmAccount("ACTIVE")}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-[10px] font-semibold text-slate-200 hover:text-[#C7F33C] disabled:opacity-40 transition-colors cursor-pointer"
              title="Save as Active CRM Account (ON) + all contacts"
            >
              {isSavingAccount === "ACTIVE" ? (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              ) : (
                <Building2 className="w-2.5 h-2.5" />
              )}
              <span>{effectiveCrmCompanyId ? "Sync ON" : "Active (ON)"}</span>
            </button>
            <button
              type="button"
              disabled={isSavingAccount !== null}
              onClick={() => void handleSaveToCrmAccount("FUTURE_POOL")}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] hover:border-slate-400 text-[10px] font-medium text-slate-400 hover:text-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
              title="Store in CRM Future Pool (OFF / Inactive) for future campaigns without cluttering active customers"
            >
              {isSavingAccount === "FUTURE_POOL" && (
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
              )}
              <span>Future Pool (OFF)</span>
            </button>
          </div>
        </div>
        {accountSyncMsg && (
          <p className="text-[11px] text-[#C7F33C]">{accountSyncMsg}</p>
        )}

        {contactsList.length > 0 ? (
          <div className="space-y-2">
            {[...personContacts, ...roleInboxContacts].map((contact) => {
              const linkedinHref = toSafeHttpUrl(contact.linkedinUrl);
              const waDigits = sanitizeWhatsappDigits(contact.whatsappDigits);
              return (
                <div
                  key={contact.id}
                  className="py-1.5 border-b border-[#3A3B3C]/35 last:border-b-0 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 text-[12px]">
                      <span className="font-medium text-slate-100 truncate">
                        {contact.fullName ||
                          contact.jobTitle ||
                          contact.department ||
                          "Corporate Desk"}
                      </span>
                      {contact.fullName && contact.jobTitle && (
                        <span className="text-[11px] text-slate-400 truncate">
                          {contact.jobTitle}
                        </span>
                      )}
                      {contact.sourceProvider === "GMAIL_AUTO_CAPTURE" && (
                        <span className="px-1.5 py-0.2 rounded bg-[#252728] border border-[#3A3B3C] text-[9.5px] text-slate-400 shrink-0">
                          Gmail CC
                        </span>
                      )}
                    </div>
                    {linkedinHref && (
                      <a
                        href={linkedinHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-[#C7F33C] shrink-0"
                      >
                        <span>LinkedIn</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                  {(contact.email || contact.phone || waDigits) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                      {contact.email && (
                        <a
                          href={`mailto:${contact.email}`}
                          className="inline-flex items-center gap-1 hover:text-[#C7F33C] truncate"
                        >
                          <Mail className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="truncate">{contact.email}</span>
                        </a>
                      )}
                      {(contact.phone || waDigits) && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Phone className="w-3 h-3 text-slate-500 shrink-0" />
                          <span>{contact.phone || `+${waDigits}`}</span>
                        </span>
                      )}
                      {waDigits && (
                        <a
                          href={`https://wa.me/${waDigits}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-emerald-300 hover:underline"
                        >
                          <MessageCircle className="w-2.5 h-2.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : decisionMakers.length > 0 ? (
          <div className="space-y-1.5">
            {decisionMakers.map((dm, idx) => {
              const dmHref = toSafeHttpUrl(dm.linkedinUrl);
              return (
                <div
                  key={idx}
                  className="py-1 border-b border-[#3A3B3C]/35 last:border-b-0 flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="font-medium text-slate-100 truncate">
                    {dm.name}
                    {dm.title && (
                      <span className="font-normal text-slate-400"> · {dm.title}</span>
                    )}
                  </span>
                  {dmHref && (
                    <a
                      href={dmHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-400 hover:text-[#C7F33C] shrink-0"
                    >
                      <span>LinkedIn</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[11.5px] text-slate-500">
            No contacts yet — run Deep Research above to discover decision makers.
          </p>
        )}
      </section>

      {/* Section 5: Carried Brands & Suppliers */}
      {brandEvidenceTags.length > 0 && (
        <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Carried Brands &amp; Suppliers
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {brandEvidenceTags.map((tag) => (
              <span
                key={tag}
                className="px-2 py-0.5 rounded bg-[#3A3B3C]/60 text-[11px] text-slate-300"
              >
                {tag}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Section 6: Verified Evidence & Citations */}
      {latestResearch && validCitations.length > 0 && (
        <section className="pt-3.5 border-t border-[#3A3B3C]/60 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Verified Evidence · {formatResearchChannel(latestResearch.sourceChannel)}
            </span>
            {formatShortDate(latestResearch.createdAt) && (
              <span className="tabular-nums">
                {formatShortDate(latestResearch.createdAt)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {validCitations.map((cite, idx) => (
              <a
                key={idx}
                href={cite.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-[#C7F33C] truncate max-w-full"
                title={cite.href}
              >
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">
                  {cite.title || extractHost(cite.href)}
                </span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
});
