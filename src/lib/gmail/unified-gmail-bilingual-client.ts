import { syncBilingualExternalDraft } from "@/lib/actions/ai-agent";
import type { UnifiedGmailThaiSyncResult } from "@/components/ui/gmail/UnifiedGmailBodyEditor";

/**
 * Creates reusable EN -> TH and Edit-in-Thai -> Update-English callbacks for
 * any deal-backed `UnifiedGmailComposer` surface (/pipeline Gmail, AI Manager, AI Mode).
 */
export function createDealEmailBilingualHandlers(params: {
  dealId: string;
  dealTopic: string;
  getEnglishBody: () => string;
  getEnglishSubject: () => string;
  onSubjectEnSynced?: (nextSubject: string) => void;
}) {
  const onTranslateToThai = async (): Promise<{
    bodyTh: string;
    subjectTh?: string | null;
  } | null> => {
    const englishText = params.getEnglishBody().trim();
    if (!englishText) return null;
    const res = await syncBilingualExternalDraft({
      dealId: params.dealId,
      dealTopic: params.dealTopic,
      mode: "EN_TO_TH",
      channel: "EMAIL",
      englishText,
      emailSubjectEn: params.getEnglishSubject().trim() || null,
    });
    if (!res.success || !res.data) {
      throw new Error(res.error || "Could not translate email to Thai");
    }
    return {
      bodyTh: res.data.draftTextTh,
      subjectTh: res.data.emailSubjectTh ?? null,
    };
  };

  const onSyncThaiToEnglish = async (input: {
    thaiBody: string;
    thaiSubject?: string | null;
  }): Promise<UnifiedGmailThaiSyncResult | null> => {
    const res = await syncBilingualExternalDraft({
      dealId: params.dealId,
      dealTopic: params.dealTopic,
      mode: "TH_TO_EN",
      channel: "EMAIL",
      tone: "POLITE",
      thaiText: input.thaiBody,
      referenceEnglish: params.getEnglishBody(),
      emailSubjectEn: params.getEnglishSubject().trim() || null,
      emailSubjectTh: input.thaiSubject?.trim() || null,
    });
    if (!res.success || !res.data) {
      throw new Error(res.error || "Could not update English email from Thai");
    }
    if (res.data.emailSubjectEn && params.onSubjectEnSynced) {
      params.onSubjectEnSynced(res.data.emailSubjectEn);
    }
    return {
      bodyEn: res.data.draftTextEn,
      bodyTh: res.data.draftTextTh,
      subjectEn: res.data.emailSubjectEn ?? null,
      subjectTh: res.data.emailSubjectTh ?? null,
      missingTokens: res.data.missingNumbers,
    };
  };

  return { onTranslateToThai, onSyncThaiToEnglish };
}
