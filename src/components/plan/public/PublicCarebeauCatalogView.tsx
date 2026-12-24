"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Award,
  CheckCircle2,
  ExternalLink,
  Factory,
  FileCheck2,
  Globe2,
  Mail,
  MessageCircle,
  Package,
} from "lucide-react";
import type { TrackedCatalogSheetPayload } from "@/lib/plan/core/outreach-playbook";

interface PublicCarebeauCatalogViewProps {
  catalogId: string;
  sheet: Omit<TrackedCatalogSheetPayload, "entityId">;
}

function getOrCreateSessionId(catalogId: string): string {
  if (typeof window === "undefined") return "ssr";
  const key = `carebeau_cat_sid:${catalogId}`;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function PublicCarebeauCatalogView({
  catalogId,
  sheet,
}: PublicCarebeauCatalogViewProps) {
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const startedAtRef = useRef<number>(0);
  const sessionIdRef = useRef<string>("");

  const postViewBeacon = (clickedItem?: string | null) => {
    const sid = sessionIdRef.current || getOrCreateSessionId(catalogId);
    sessionIdRef.current = sid;
    const now = Date.now();
    const startMs = startedAtRef.current || now;
    const durationSec = Math.max(2, Math.round((now - startMs) / 1000));
    void fetch(`/api/public/catalog/${encodeURIComponent(catalogId)}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify({
        sessionId: sid,
        durationSec,
        ...(clickedItem ? { clickedItem } : {}),
      }),
    }).catch(() => undefined);
  };

  useEffect(() => {
    startedAtRef.current = Date.now();
    sessionIdRef.current = getOrCreateSessionId(catalogId);

    // Wait 1.5s of real visible browser dwell time to filter automated link scanners
    const initialTimer = window.setTimeout(() => {
      if (document.visibilityState === "visible") {
        postViewBeacon();
      }
    }, 1500);

    let beats = 0;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "visible" || beats >= 10) return;
      beats++;
      postViewBeacon();
    }, 15_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogId]);

  const handleSelectItem = (label: string) => {
    setSelectedItem(label);
    postViewBeacon(label);
  };

  const whatsappDigits = sheet.senderWhatsapp.replace(/\D/g, "") || "66800517505";
  const whatsappText = encodeURIComponent(
    selectedItem
      ? `Hi ${sheet.senderName}, we reviewed the Carebeau sheet for ${sheet.companyName} and would like MOQ and sample details for ${selectedItem}.`
      : `Hi ${sheet.senderName}, we reviewed the Carebeau sheet for ${sheet.companyName} and would like to discuss MOQs and samples.`
  );
  const mailtoSubject = encodeURIComponent(
    `Carebeau Samples & MOQ Inquiry - ${sheet.companyName}`
  );
  const mailtoBody = encodeURIComponent(
    selectedItem
      ? `Hi ${sheet.senderName},\n\nWe reviewed your 1-page Carebeau overview and are interested in MOQs and free samples for ${selectedItem}.\n\nBest regards,`
      : `Hi ${sheet.senderName},\n\nWe reviewed your 1-page Carebeau overview and would like to receive factory pricing, MOQ details, and samples.\n\nBest regards,`
  );

  return (
    <main className="min-h-screen bg-[#1B1D1E] text-slate-100 py-8 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto border border-[#333538] rounded-2xl bg-[#252728] overflow-hidden">
        {/* Header */}
        <header className="px-6 py-6 border-b border-[#333538] space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#C7F33C]">
              SB Interlab Co., Ltd. · Thailand
            </span>
            <span className="text-xs text-slate-400">
              Prepared for {sheet.companyName} ({sheet.countryName})
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            Carebeau Factory-Direct Distribution Overview
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Direct Thai beauty, body, and spa care manufacturer without trading
            middlemen. Curated starter range for {sheet.companyName}
            {sheet.retailers.length > 0
              ? ` across ${sheet.retailers.join(" & ")}`
              : ` in ${sheet.countryName}`}
            .
          </p>

          <div className="flex flex-wrap gap-2 pt-1 text-xs">
            {[
              { icon: Factory, label: "Direct Thai Factory (40+ Years)" },
              { icon: Package, label: "300+ Ready-to-Ship SKUs" },
              { icon: Globe2, label: "Exported to 40+ Countries" },
              { icon: Award, label: "ISO 22716 GMP · CICOT Halal" },
            ].map((item) => (
              <span
                key={item.label}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1F2023] border border-[#3A3B3C] text-slate-200"
              >
                <item.icon className="w-3.5 h-3.5 text-[#C7F33C]" />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </header>

        {/* Trade & Compliance Advantage */}
        <section className="px-6 py-5 border-b border-[#333538] flex items-start gap-3">
          <FileCheck2 className="w-5 h-5 text-[#C7F33C] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Import Duty &amp; Local Registration Support ({sheet.countryName})
            </h2>
            <p className="text-sm text-slate-200 leading-relaxed">
              Factory-direct pricing, flexible starter MOQs for market testing,{" "}
              {sheet.dutyAdvantage || "full export compliance documentation"}, and
              complete cosmetic notification paperwork prepared by our regulatory
              team.
            </p>
          </div>
        </section>

        {/* Recommended Hero SKUs (Interactive Interest Tracking) */}
        <section className="px-6 py-5 border-b border-[#333538] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Recommended Carebeau Starter Lineup
            </h2>
            <span className="text-[11px] text-slate-400">
              Click an item to request samples
            </span>
          </div>

          <div className="divide-y divide-[#3A3B3C]/70 border border-[#3A3B3C] rounded-xl overflow-hidden bg-[#1F2023]">
            {sheet.heroSkus.map((sku, idx) => {
              const isSelected = selectedItem === sku;
              return (
                <button
                  key={sku}
                  type="button"
                  onClick={() => handleSelectItem(sku)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[#C7F33C]/12 text-white"
                      : "hover:bg-[#2A2C2E] text-slate-200"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xs font-bold text-[#C7F33C] tabular-nums w-5 shrink-0">
                      0{idx + 1}
                    </span>
                    <span className="text-sm font-medium truncate">{sku}</span>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 inline-flex items-center gap-1 ${
                      isSelected ? "text-[#C7F33C]" : "text-slate-400"
                    }`}
                  >
                    {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{isSelected ? "Selected" : "Request Sample"}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {sheet.recommendedCategories.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Core Categories
              </h3>
              <ul className="space-y-1 text-xs text-slate-300">
                {sheet.recommendedCategories.map((cat) => (
                  <li key={cat} className="flex items-start gap-2">
                    <span className="text-[#C7F33C]">•</span>
                    <span>{cat}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Direct Contact CTA Footer */}
        <footer className="px-6 py-5 bg-[#1F2023] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-white">{sheet.senderName}</p>
            <p className="text-xs text-slate-400">
              Overseas Sales Manager · SB Interlab Co., Ltd. (Thailand)
            </p>
            <a
              href="https://www.carebeau-enjoy.com/menu-categories/all-product"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => postViewBeacon("Full Carebeau Website Catalog")}
              className="inline-flex items-center gap-1 text-xs text-[#C7F33C] hover:underline pt-1"
            >
              <span>Browse Full Carebeau Catalog</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <a
              href={`https://wa.me/${whatsappDigits}?text=${whatsappText}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => postViewBeacon("CTA: WhatsApp Request")}
              className="h-9 px-4 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Request Samples on WhatsApp</span>
            </a>
            <a
              href={`mailto:${sheet.senderEmail}?subject=${mailtoSubject}&body=${mailtoBody}`}
              onClick={() => postViewBeacon("CTA: Email Request")}
              className="h-9 px-4 rounded-full border border-[#4E4F50] hover:bg-[#3A3B3C] text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email Export Team</span>
            </a>
          </div>
        </footer>
      </div>
    </main>
  );
}
