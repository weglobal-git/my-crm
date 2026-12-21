import type { AiUsageFeatureKey } from "./usage-meter-core";

export interface InlineMediaPart {
  mimeType: string;
  dataBase64: string;
}

export interface StructuredAIRequest<T = unknown> {
  providerKey: string;
  modelId: string;
  secretKey: string;
  usageFeature?: AiUsageFeatureKey;
  systemInstruction?: string;
  prompt: string;
  inlineParts?: InlineMediaPart[];
  schema: object; // JSON Schema for output
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  _returnType?: T;
}

export interface AIUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens?: number;
  cachedInputTokens?: number;
  totalTokens: number;
}

export interface AIResult<T = unknown> {
  data: T;
  usage: AIUsage;
  providerRequestId?: string;
  rawResponse?: unknown;
}

export interface ProviderConfig {
  secretKey: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface ProviderHealth {
  isHealthy: boolean;
  statusMessage: string;
  latencyMs: number;
}

export interface ModelCapabilities {
  isValid: boolean;
  supportsStructuredOutput: boolean;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  error?: string;
}

export interface AIGatewayAdapter {
  generateStructured<T>(request: StructuredAIRequest<T>): Promise<AIResult<T>>;
  healthCheck(config: ProviderConfig): Promise<ProviderHealth>;
  validateModel(config: ProviderConfig, modelId: string): Promise<ModelCapabilities>;
}

export class AIGateway {
  private adapters: Map<string, AIGatewayAdapter> = new Map();

  registerAdapter(providerKey: string, adapter: AIGatewayAdapter) {
    this.adapters.set(providerKey, adapter);
  }

  getAdapter(providerKey: string): AIGatewayAdapter {
    const adapter = this.adapters.get(providerKey);
    if (!adapter) {
      throw new Error(`No AI adapter registered for provider: ${providerKey}`);
    }
    return adapter;
  }
}

import { GoogleGeminiAdapter } from "./adapters/gemini";

export const aiGateway = new AIGateway();

// Register adapters
aiGateway.registerAdapter("GOOGLE_GEMINI", new GoogleGeminiAdapter());
