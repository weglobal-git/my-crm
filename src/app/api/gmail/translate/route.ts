import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getCachedServerSession } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { aiGateway } from "@/lib/ai/gateway";
import { GoogleGeminiAdapter } from "@/lib/ai/adapters/gemini";
import { isPredominantlyThaiText } from "@/lib/ai-agent/bilingual-draft-core";
import {
  buildGmailMessageTranslatePrompt,
  buildGmailTranslateCacheHash,
  formatTranslatedEmailOutput,
  GMAIL_MESSAGE_TRANSLATE_SCHEMA,
  GMAIL_TRANSLATE_CACHE_ENDPOINT,
  GMAIL_TRANSLATE_CACHE_PROVIDER,
  GMAIL_TRANSLATE_CACHE_TTL_MS,
  normalizeTextForTranslation,
} from "@/lib/gmail/gmail-translate-core";

export const dynamic = "force-dynamic";

aiGateway.registerAdapter("GOOGLE_GEMINI", new GoogleGeminiAdapter());

interface TranslateResponseBody {
  translatedText: string;
  translatedSubject?: string | null;
}

export async function POST(request: NextRequest) {
  const session = await getCachedServerSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { messageId?: string; text?: string; subject?: string | null };
  try {
    body = (await request.json()) as { messageId?: string; text?: string; subject?: string | null };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const rawText = typeof body.text === "string" ? body.text.trim() : "";
  if (!rawText) {
    return NextResponse.json({ error: "Email text is required" }, { status: 400 });
  }

  const cleanSubject = typeof body.subject === "string" ? body.subject.trim() || null : null;
  const messageId = typeof body.messageId === "string" ? body.messageId.trim() || null : null;

  // 0-token shortcut if already Thai
  if (isPredominantlyThaiText(rawText)) {
    return NextResponse.json({
      success: true,
      translatedText: normalizeTextForTranslation(rawText),
      translatedSubject: cleanSubject,
      cacheHit: true,
    });
  }

  const requestHash = buildGmailTranslateCacheHash({
    messageId,
    text: rawText,
    subject: cleanSubject,
  });

  // 1. Shared Team Cache in Neon DB (1 translation shared across all staff & both /pipeline and /radar)
  const now = new Date();
  try {
    const cached = await prisma.exportApiCacheEntry.findUnique({
      where: {
        provider_endpointKey_requestHash: {
          provider: GMAIL_TRANSLATE_CACHE_PROVIDER,
          endpointKey: GMAIL_TRANSLATE_CACHE_ENDPOINT,
          requestHash,
        },
      },
      select: { status: true, expiresAt: true, responseSummaryJson: true },
    });
    if (
      cached &&
      cached.status === "SUCCESS" &&
      cached.expiresAt.getTime() > now.getTime() &&
      cached.responseSummaryJson &&
      typeof cached.responseSummaryJson === "object"
    ) {
      const payload = cached.responseSummaryJson as {
        translatedText?: unknown;
        translatedSubject?: unknown;
      };
      if (typeof payload.translatedText === "string" && payload.translatedText.trim()) {
        return NextResponse.json({
          success: true,
          translatedText: payload.translatedText,
          translatedSubject:
            typeof payload.translatedSubject === "string" ? payload.translatedSubject : null,
          cacheHit: true,
        });
      }
    }
  } catch (cacheErr) {
    console.warn("[GMAIL-TRANSLATE] Cache read skipped:", cacheErr);
  }

  // 2. Cache miss -> ultra-lean on-demand Gemini 3.1 Flash-Lite translation (auto-metered!)
  const apiKey = (
    process.env.GOOGLE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "GOOGLE_GEMINI_API_KEY is not configured." },
      { status: 503 }
    );
  }

  const { systemInstruction, prompt } = buildGmailMessageTranslatePrompt({
    text: rawText,
    subject: cleanSubject,
  });
  const adapter = aiGateway.getAdapter("GOOGLE_GEMINI");

  try {
    let aiRes;
    try {
      aiRes = await adapter.generateStructured<TranslateResponseBody>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-3.1-flash-lite",
        usageFeature: "bilingual_sync",
        secretKey: apiKey,
        systemInstruction,
        prompt,
        schema: GMAIL_MESSAGE_TRANSLATE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 1600,
        timeoutMs: 18_000,
      });
    } catch {
      aiRes = await adapter.generateStructured<TranslateResponseBody>({
        providerKey: "GOOGLE_GEMINI",
        modelId: "gemini-2.5-flash",
        usageFeature: "bilingual_sync",
        secretKey: apiKey,
        systemInstruction,
        prompt,
        schema: GMAIL_MESSAGE_TRANSLATE_SCHEMA,
        temperature: 0.1,
        maxOutputTokens: 1600,
        timeoutMs: 20_000,
      });
    }

    const translatedText = formatTranslatedEmailOutput(aiRes.data.translatedText);
    if (!translatedText) {
      return NextResponse.json(
        { error: "Translation returned empty content." },
        { status: 502 }
      );
    }
    const translatedSubject = aiRes.data.translatedSubject?.trim() || null;

    // Persist into Shared Team DB Cache (180d TTL)
    const expiresAt = new Date(now.getTime() + GMAIL_TRANSLATE_CACHE_TTL_MS);
    const summaryJson = {
      translatedText,
      translatedSubject,
    } as unknown as Prisma.InputJsonValue;

    await prisma.exportApiCacheEntry
      .upsert({
        where: {
          provider_endpointKey_requestHash: {
            provider: GMAIL_TRANSLATE_CACHE_PROVIDER,
            endpointKey: GMAIL_TRANSLATE_CACHE_ENDPOINT,
            requestHash,
          },
        },
        create: {
          provider: GMAIL_TRANSLATE_CACHE_PROVIDER,
          endpointKey: GMAIL_TRANSLATE_CACHE_ENDPOINT,
          requestHash,
          status: "SUCCESS",
          httpStatus: 200,
          recordsReturned: 1,
          responseSummaryJson: summaryJson,
          fetchedAt: now,
          expiresAt,
        },
        update: {
          status: "SUCCESS",
          httpStatus: 200,
          recordsReturned: 1,
          responseSummaryJson: summaryJson,
          fetchedAt: now,
          expiresAt,
        },
      })
      .catch((err) => {
        console.warn("[GMAIL-TRANSLATE] Cache write skipped:", err);
      });

    return NextResponse.json({
      success: true,
      translatedText,
      translatedSubject,
      cacheHit: false,
    });
  } catch (err) {
    console.error("[GMAIL-TRANSLATE] Failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to translate email" },
      { status: 500 }
    );
  }
}
