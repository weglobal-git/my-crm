"use client";

import React, { useCallback, useState } from "react";
import { Languages, Loader2 } from "lucide-react";
import { isPredominantlyThaiText } from "@/lib/ai-agent/bilingual-draft-core";

export function shouldShowReaderTranslateToggle(mainText: string | null | undefined): boolean {
  const clean = (mainText || "").trim();
  return clean.length >= 8 && !isPredominantlyThaiText(clean);
}

interface CachedTranslation {
  translatedText: string;
  translatedSubject: string | null;
}

// In-memory browser session cache so toggling EN <-> TH or re-opening the same email costs 0 network & 0 tokens.
const clientTranslationCache = new Map<string, CachedTranslation>();

export function useGmailThreadTranslations() {
  const [activeLangByKey, setActiveLangByKey] = useState<Record<string, "EN" | "TH">>({});
  const [translatedByKey, setTranslatedByKey] = useState<Record<string, CachedTranslation>>({});
  const [loadingByKey, setLoadingByKey] = useState<Record<string, boolean>>({});
  const [errorByKey, setErrorByKey] = useState<Record<string, string | null>>({});

  const selectLanguage = useCallback(
    async (params: {
      msgKey: string;
      messageId: string;
      mainText: string;
      lang: "EN" | "TH";
    }) => {
      const { msgKey, messageId, mainText, lang } = params;
      if (lang === "EN") {
        setActiveLangByKey((prev) => ({ ...prev, [msgKey]: "EN" }));
        setErrorByKey((prev) => ({ ...prev, [msgKey]: null }));
        return;
      }

      const existing = translatedByKey[msgKey] ?? clientTranslationCache.get(msgKey);
      if (existing) {
        if (!translatedByKey[msgKey]) {
          setTranslatedByKey((prev) => ({ ...prev, [msgKey]: existing }));
        }
        setActiveLangByKey((prev) => ({ ...prev, [msgKey]: "TH" }));
        setErrorByKey((prev) => ({ ...prev, [msgKey]: null }));
        return;
      }

      setLoadingByKey((prev) => ({ ...prev, [msgKey]: true }));
      setErrorByKey((prev) => ({ ...prev, [msgKey]: null }));
      try {
        const res = await fetch("/api/gmail/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId, text: mainText }),
        });
        const data = (await res.json()) as {
          success?: boolean;
          translatedText?: string;
          translatedSubject?: string | null;
          error?: string;
        };
        if (!res.ok || !data.success || !data.translatedText) {
          throw new Error(data.error || "Translation failed");
        }
        const entry: CachedTranslation = {
          translatedText: data.translatedText,
          translatedSubject: data.translatedSubject ?? null,
        };
        clientTranslationCache.set(msgKey, entry);
        setTranslatedByKey((prev) => ({ ...prev, [msgKey]: entry }));
        setActiveLangByKey((prev) => ({ ...prev, [msgKey]: "TH" }));
      } catch (err) {
        setErrorByKey((prev) => ({
          ...prev,
          [msgKey]: err instanceof Error ? err.message : "Could not translate email",
        }));
      } finally {
        setLoadingByKey((prev) => ({ ...prev, [msgKey]: false }));
      }
    },
    [translatedByKey]
  );

  return {
    activeLangByKey,
    translatedByKey,
    loadingByKey,
    errorByKey,
    selectLanguage,
  };
}

interface PillProps {
  activeLang: "EN" | "TH";
  hasTranslation: boolean;
  isLoading: boolean;
  onSelect: (lang: "EN" | "TH") => void;
}

/**
 * Compact EN | TH reader toggle matching UnifiedGmailComposer's pill language switcher.
 */
export const GmailReaderLangToggle = React.memo(function GmailReaderLangToggle({
  activeLang,
  hasTranslation,
  isLoading,
  onSelect,
}: PillProps) {
  return (
    <div
      role="tablist"
      aria-label="Email reading language"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className="inline-flex items-center rounded-full bg-[#252728] border border-[#3A3B3C] p-0.5 text-[10px] mr-1"
    >
      {(["EN", "TH"] as const).map((lang) => (
        <button
          key={lang}
          type="button"
          role="tab"
          aria-selected={activeLang === lang}
          disabled={isLoading}
          onClick={() => onSelect(lang)}
          title={
            lang === "TH"
              ? hasTranslation
                ? "Show Thai translation (cached)"
                : "Translate email to Thai"
              : "Show original English"
          }
          className={`px-1.5 py-0.5 rounded-full font-semibold cursor-pointer transition-colors inline-flex items-center gap-0.5 disabled:opacity-60 ${
            activeLang === lang
              ? "bg-[#3A3B3C] text-[#C7F33C]"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {lang === "TH" && isLoading ? (
            <Loader2 className="w-2.5 h-2.5 animate-spin" />
          ) : lang === "TH" && !hasTranslation ? (
            <Languages className="w-2.5 h-2.5" />
          ) : null}
          <span>{lang}</span>
        </button>
      ))}
    </div>
  );
});
