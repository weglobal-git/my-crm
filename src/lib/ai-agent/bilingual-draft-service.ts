import 'server-only';

import { aiGateway } from '@/lib/ai/gateway';
import { GoogleGeminiAdapter } from '@/lib/ai/adapters/gemini';
import { formatEmailDraftParagraphs } from '@/lib/plan/core/gmail-helpers';
import {
  buildBilingualRewritePrompts,
  detectMissingNumericTokens,
  normalizeMultilineDraftText,
  type BilingualDraftChannel,
  type BilingualRewriteMode,
  type BilingualRewriteTone,
  type BilingualSyncResult,
} from './bilingual-draft-core';

aiGateway.registerAdapter('GOOGLE_GEMINI', new GoogleGeminiAdapter());

const TH_TO_EN_SCHEMA = {
  type: 'object',
  properties: {
    draftTextEn: {
      type: 'string',
      description: 'Natural, ready-to-send English message matching the exact channel style.',
    },
    backTranslationTh: {
      type: 'string',
      description:
        'Honest, natural Thai translation of draftTextEn so the Thai salesperson can verify the exact meaning before sending.',
    },
    emailSubjectEn: {
      type: 'string',
      nullable: true,
      description: 'Updated English email subject (EMAIL channel only, else null).',
    },
    emailSubjectTh: {
      type: 'string',
      nullable: true,
      description: 'Thai translation of emailSubjectEn (EMAIL channel only, else null).',
    },
  },
  required: ['draftTextEn', 'backTranslationTh'],
};

const EN_TO_TH_SCHEMA = {
  type: 'object',
  properties: {
    draftTextTh: {
      type: 'string',
      description: 'Accurate, natural Thai translation of the English message.',
    },
    emailSubjectTh: {
      type: 'string',
      nullable: true,
      description: 'Thai translation of the English email subject (EMAIL channel only, else null).',
    },
  },
  required: ['draftTextTh'],
};

interface ThToEnLlmResponse {
  draftTextEn: string;
  backTranslationTh: string;
  emailSubjectEn?: string | null;
  emailSubjectTh?: string | null;
}

interface EnToThLlmResponse {
  draftTextTh: string;
  emailSubjectTh?: string | null;
}

export interface SyncBilingualDraftInput {
  mode: BilingualRewriteMode;
  channel: BilingualDraftChannel;
  tone?: BilingualRewriteTone;
  dealTopic?: string | null;
  thaiText?: string | null;
  englishText?: string | null;
  referenceEnglish?: string | null;
  emailSubjectEn?: string | null;
  emailSubjectTh?: string | null;
}

/**
 * Lightweight (~300-500 tokens, ~1s) Gemini Flash helper that translates between
 * Thai edits and channel-native English drafts (WhatsApp casual chat / Gmail B2B Humanizer)
 * with verified back-translation and deterministic numeric integrity checks.
 */
export async function syncBilingualExternalDraftWithGemini(
  input: SyncBilingualDraftInput
): Promise<{ success: boolean; data?: BilingualSyncResult; error?: string }> {
  const apiKey =
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    '';
  if (!apiKey.trim()) {
    return { success: false, error: 'GOOGLE_GEMINI_API_KEY is not configured.' };
  }

  if (input.mode === 'TH_TO_EN' && !(input.thaiText || '').trim()) {
    return { success: false, error: 'Write your Thai message first.' };
  }
  if (input.mode === 'EN_TO_TH' && !(input.englishText || '').trim()) {
    return { success: false, error: 'No English text to translate.' };
  }

  const { systemInstruction, prompt } = buildBilingualRewritePrompts(input);
  const adapter = aiGateway.getAdapter('GOOGLE_GEMINI');
  const schema = input.mode === 'TH_TO_EN' ? TH_TO_EN_SCHEMA : EN_TO_TH_SCHEMA;

  let rawData: ThToEnLlmResponse | EnToThLlmResponse;
  try {
    const res = await adapter.generateStructured<ThToEnLlmResponse | EnToThLlmResponse>({
      providerKey: 'GOOGLE_GEMINI',
      modelId: 'gemini-3.1-flash-lite',
      usageFeature: 'bilingual_sync',
      secretKey: apiKey,
      systemInstruction,
      prompt,
      schema,
      temperature: 0.15,
      maxOutputTokens: 1024,
      timeoutMs: 18000,
    });
    rawData = res.data;
  } catch (err) {
    console.warn('[BILINGUAL-DRAFT] gemini-3.1-flash-lite failed, falling back to 2.5-flash:', err);
    try {
      const fallback = await adapter.generateStructured<ThToEnLlmResponse | EnToThLlmResponse>({
        providerKey: 'GOOGLE_GEMINI',
        modelId: 'gemini-2.5-flash',
        usageFeature: 'bilingual_sync',
        secretKey: apiKey,
        systemInstruction,
        prompt,
        schema,
        temperature: 0.15,
        maxOutputTokens: 1024,
        timeoutMs: 18000,
      });
      rawData = fallback.data;
    } catch (fallbackErr) {
      return {
        success: false,
        error: fallbackErr instanceof Error ? fallbackErr.message : 'Translation failed.',
      };
    }
  }

  if (input.mode === 'EN_TO_TH') {
    const parsed = rawData as EnToThLlmResponse;
    const cleanTh = normalizeMultilineDraftText(parsed.draftTextTh, {
      isEmail: input.channel === 'EMAIL',
    });
    if (!cleanTh) {
      return { success: false, error: 'Could not translate draft to Thai.' };
    }
    return {
      success: true,
      data: {
        draftTextEn: normalizeMultilineDraftText(input.englishText, {
          isEmail: input.channel === 'EMAIL',
        }),
        draftTextTh: cleanTh,
        emailSubjectEn: input.emailSubjectEn ?? null,
        emailSubjectTh: parsed.emailSubjectTh?.trim() || null,
        missingNumbers: [],
      },
    };
  }

  const parsed = rawData as ThToEnLlmResponse;
  const isEmail = input.channel === 'EMAIL';
  const rawEn = normalizeMultilineDraftText(parsed.draftTextEn, { isEmail });
  const cleanTh = normalizeMultilineDraftText(parsed.backTranslationTh, { isEmail });
  if (!rawEn) {
    return { success: false, error: 'Could not convert Thai message to English.' };
  }

  const formattedEn = isEmail ? formatEmailDraftParagraphs(rawEn) : rawEn;
  const missingNumbers = detectMissingNumericTokens(input.thaiText || '', formattedEn);

  return {
    success: true,
    data: {
      draftTextEn: formattedEn,
      draftTextTh:
        cleanTh || normalizeMultilineDraftText(input.thaiText, { isEmail }),
      emailSubjectEn:
        isEmail
          ? parsed.emailSubjectEn?.trim() || input.emailSubjectEn?.trim() || null
          : null,
      emailSubjectTh: isEmail ? parsed.emailSubjectTh?.trim() || null : null,
      missingNumbers,
    },
  };
}
