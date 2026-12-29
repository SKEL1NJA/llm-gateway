import { AppError } from "../lib/errors.js";
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  LlmProvider,
} from "./types.js";

export interface OpenAiCompatibleProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  allowedModelSuffix?: string;
  includeUsageInStream?: boolean;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
  fetchFn?: typeof fetch;
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly allowedModelSuffix?: string;
  private readonly includeUsageInStream: boolean;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetchFn: typeof fetch;

  constructor(config: OpenAiCompatibleProviderConfig) {
    this.name = config.name;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.allowedModelSuffix = config.allowedModelSuffix;
    this.includeUsageInStream = config.includeUsageInStream ?? false;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.extraHeaders = config.extraHeaders ?? {};
    this.fetchFn = config.fetchFn ?? fetch;
  }

  async chatCompletion(
    request: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    const response = await this.sendRequest(request, false);
    return (await response.json()) as ChatCompletionResponse;
  }

  async chatCompletionStream(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>> {
    const response = await this.sendRequest(request, true, signal);
    if (!response.body) {
      throw new AppError(
        502,
        "UPSTREAM_PROVIDER_ERROR",
        `Provider ${this.name} returned an empty stream.`,
      );
    }
    return response.body;
  }

  private async sendRequest(
    request: ChatCompletionRequest,
    stream: boolean,
    externalSignal?: AbortSignal,
  ): Promise<Response> {
    if (
      this.allowedModelSuffix &&
      !request.model.endsWith(this.allowedModelSuffix)
    ) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Provider ${this.name} only allows models ending in "${this.allowedModelSuffix}".`,
      );
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = externalSignal
      ? AbortSignal.any([externalSignal, timeoutSignal])
      : timeoutSignal;

    const url = `${this.baseUrl}/chat/completions`;
    const response = await this.fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        ...(request.max_tokens !== undefined
          ? { max_tokens: request.max_tokens }
          : {}),
        stream,
        ...(stream && this.includeUsageInStream
          ? { stream_options: { include_usage: true } }
          : {}),
      }),
      signal,
    });

    if (!response.ok) {
      throw new AppError(
        502,
        "UPSTREAM_PROVIDER_ERROR",
        `Provider ${this.name} returned HTTP ${response.status}.`,
      );
    }

    return response;
  }
}
