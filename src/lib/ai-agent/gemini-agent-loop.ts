import 'server-only';

import type { GeminiFunctionDeclaration } from './advisor-tools';
import { scheduleGeminiUsageRecord } from '@/lib/ai/usage-meter';
import type { AiUsageFeatureKey } from '@/lib/ai/usage-meter-core';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name?: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: GeminiContent;
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

export interface GeminiAgentLoopParams {
  apiKey: string;
  modelId: string;
  fallbackModelId?: string;
  usageFeature?: AiUsageFeatureKey;
  systemInstruction: string;
  /** Stable, cacheable deal/account/index block placed FIRST for Gemini 2.5 Implicit Context Caching. */
  staticContextPrefix: string;
  /** Volatile time awareness + conversation history + user turn placed LAST so prefix stays cached. */
  dynamicUserTurn: string;
  toolDeclarations: GeminiFunctionDeclaration[];
  terminalToolName: string;
  executeTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  maxToolRounds?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface GeminiAgentLoopResult<T> {
  data: T;
  modelUsed: string;
  rounds: number;
  toolCallsUsed: string[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
    totalTokens: number;
  };
}

async function callGeminiOnce(params: {
  apiKey: string;
  modelId: string;
  systemInstruction: string;
  contents: GeminiContent[];
  toolDeclarations: GeminiFunctionDeclaration[];
  forceTerminalToolName?: string;
  thinkingBudget: number;
  maxOutputTokens?: number;
  temperature: number;
  timeoutMs: number;
}): Promise<GeminiGenerateContentResponse> {
  const url = `${GEMINI_BASE_URL}/${params.modelId}:generateContent?key=${params.apiKey}`;
  const supportsThinking = /^gemini-2\.5-/i.test(params.modelId);

  const generationConfig: Record<string, unknown> = {
    temperature: params.temperature,
    ...(params.maxOutputTokens ? { maxOutputTokens: params.maxOutputTokens } : {}),
  };

  if (supportsThinking) {
    // Gemini 2.5 parser safeguard: disable thinking ONLY on a forced mode="ANY" terminal turn;
    // keep thinking active on normal AUTO rounds so reasoning verifies dates & truncated indices.
    generationConfig.thinkingConfig = {
      thinkingBudget: params.forceTerminalToolName ? 0 : params.thinkingBudget,
    };
  }

  const body: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: params.systemInstruction }],
    },
    tools: [{ functionDeclarations: params.toolDeclarations }],
    toolConfig: params.forceTerminalToolName
      ? {
          functionCallingConfig: {
            mode: 'ANY',
            allowedFunctionNames: [params.forceTerminalToolName],
          },
        }
      : {
          functionCallingConfig: {
            mode: 'AUTO',
          },
        },
    contents: params.contents,
    generationConfig,
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), Math.max(4000, params.timeoutMs));

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(`Gemini Agent API Error: ${response.status} - ${JSON.stringify(errData)}`);
    }

    return (await response.json()) as GeminiGenerateContentResponse;
  } finally {
    clearTimeout(timeoutId);
  }
}

function extractPlainVisibleText(parts: GeminiPart[]): string {
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string' && p.text.trim().length > 0)
    .map((p) => p.text!.trim())
    .join('\n\n')
    .trim();
}

/**
 * Executes a bounded Hybrid JIT Tool-Calling loop against Gemini 2.5 with:
 * - Static Prefix / Dynamic Tail separation for Gemini 2.5 Implicit Context Caching (up to 90% discount)
 * - Thinking Mode enabled during reasoning & tool selection (`thinkingBudget = 512`)
 * - Exact preservation of `candidate.content` (including `thoughtSignature`) across tool turns
 * - Structured output via terminal tool (`submit_advisor_response`) — avoids Gemini 2.5 400 conflict
 *   between `tools` and `responseMimeType: "application/json"`.
 */
export async function runGeminiAdvisorAgentLoop<T extends { replyText: string }>(
  params: GeminiAgentLoopParams
): Promise<GeminiAgentLoopResult<T>> {
  const maxToolRounds = params.maxToolRounds ?? 3;
  const thinkingBudget = params.thinkingBudget ?? 512;
  const temperature = params.temperature ?? 0.2;
  const totalTimeoutMs = params.timeoutMs ?? 35000;
  const deadline = Date.now() + totalTimeoutMs;

  let activeModel = params.modelId;
  const toolCallsUsed: string[] = [];
  const usage = {
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
  };

  // Place staticContextPrefix as Part 0 so systemInstruction + tools + Part 0 stay byte-identical
  // across multi-round tool calls and follow-up turns on the same deal card.
  const contents: GeminiContent[] = [
    {
      role: 'user',
      parts: [{ text: params.staticContextPrefix }, { text: params.dynamicUserTurn }],
    },
  ];

  for (let round = 0; round <= maxToolRounds; round++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 1500) {
      throw new Error('Gemini Agent loop timed out before completion');
    }

    const isForcedFinalRound = round === maxToolRounds;
    let rawRes: GeminiGenerateContentResponse;

    try {
      rawRes = await callGeminiOnce({
        apiKey: params.apiKey,
        modelId: activeModel,
        systemInstruction: params.systemInstruction,
        contents,
        toolDeclarations: params.toolDeclarations,
        forceTerminalToolName: isForcedFinalRound ? params.terminalToolName : undefined,
        thinkingBudget,
        maxOutputTokens: params.maxOutputTokens,
        temperature,
        timeoutMs: Math.min(remainingMs, 25000),
      });
    } catch (err) {
      if (round === 0 && params.fallbackModelId && activeModel !== params.fallbackModelId) {
        console.warn(`[AI-ADVISOR-LOOP] ${activeModel} failed on round 0, falling back to ${params.fallbackModelId}:`, err);
        activeModel = params.fallbackModelId;
        rawRes = await callGeminiOnce({
          apiKey: params.apiKey,
          modelId: activeModel,
          systemInstruction: params.systemInstruction,
          contents,
          toolDeclarations: params.toolDeclarations,
          forceTerminalToolName: isForcedFinalRound ? params.terminalToolName : undefined,
          thinkingBudget,
          maxOutputTokens: params.maxOutputTokens,
          temperature,
          timeoutMs: Math.min(deadline - Date.now(), 25000),
        });
      } else {
        throw err;
      }
    }

    if (rawRes.usageMetadata) {
      const thoughts = rawRes.usageMetadata.thoughtsTokenCount ?? 0;
      usage.promptTokens += rawRes.usageMetadata.promptTokenCount ?? 0;
      usage.completionTokens += (rawRes.usageMetadata.candidatesTokenCount ?? 0) + thoughts;
      usage.cachedTokens += rawRes.usageMetadata.cachedContentTokenCount ?? 0;
      usage.totalTokens += rawRes.usageMetadata.totalTokenCount ?? 0;
      scheduleGeminiUsageRecord({
        feature: params.usageFeature ?? 'deal_ai_mode',
        model: activeModel,
        usageMetadata: rawRes.usageMetadata,
      });
    }

    const candidate = rawRes.candidates?.[0];
    const modelContent = candidate?.content;
    const parts = modelContent?.parts ?? [];

    if (!modelContent || parts.length === 0) {
      if (candidate?.finishReason === 'SAFETY') {
        throw new Error('AI_RESPONSE_BLOCKED_BY_SAFETY');
      }
      throw new Error('Gemini Agent returned an empty candidate');
    }

    const functionCalls = parts
      .map((p) => p.functionCall)
      .filter((fc): fc is { name: string; args?: Record<string, unknown> } =>
        Boolean(fc && typeof fc.name === 'string' && fc.name.trim().length > 0)
      );

    // 1. Check if the model invoked the terminal structured output tool
    const terminalCall = functionCalls.find((fc) => fc.name === params.terminalToolName);
    if (terminalCall) {
      const args = (terminalCall.args ?? {}) as T;
      return {
        data: args,
        modelUsed: activeModel,
        rounds: round + 1,
        toolCallsUsed,
        usage,
      };
    }

    // 2. If no tool calls were made, fall back gracefully to visible prose
    if (functionCalls.length === 0) {
      const plainText = extractPlainVisibleText(parts);
      if (plainText) {
        return {
          data: { replyText: plainText } as T,
          modelUsed: activeModel,
          rounds: round + 1,
          toolCallsUsed,
          usage,
        };
      }
      throw new Error('Gemini Agent returned neither functionCall nor visible text');
    }

    // 3. Execute all requested read-only JIT tools in parallel and continue the loop
    // Preserve exact verbatim `modelContent` (including Gemini 2.5 `thought` & `thoughtSignature`).
    contents.push(modelContent);

    const toolResponseParts: GeminiPart[] = await Promise.all(
      functionCalls.map(async (fc) => {
        toolCallsUsed.push(fc.name);
        try {
          const result = await params.executeTool(fc.name, fc.args ?? {});
          return {
            functionResponse: {
              name: fc.name,
              response: result,
            },
          };
        } catch (toolErr) {
          console.warn(`[AI-ADVISOR-TOOL-ERROR] ${fc.name}:`, toolErr);
          return {
            functionResponse: {
              name: fc.name,
              response: {
                error:
                  toolErr instanceof Error ? toolErr.message : 'Tool execution failed unexpectedly',
              },
            },
          };
        }
      })
    );

    contents.push({
      role: 'user',
      parts: toolResponseParts,
    });
  }

  throw new Error('Gemini Agent exceeded maximum tool rounds without final response');
}
