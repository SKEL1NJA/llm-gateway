import { randomUUID } from "node:crypto";
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ChatMessage,
  LlmProvider,
} from "./types.js";

export interface MockProviderConfig {
  latencyMs?: number;
  streamChunks?: string[];
}

const DEFAULT_COMPLETION_TEXT = "Mock completion response for load testing.";
const DEFAULT_STREAM_CHUNKS = ["Mock ", "streaming ", "response ", "ok."];

function countApproxTokens(messages: ChatMessage[]): number {
  const chars = messages.reduce((sum, msg) => sum + msg.content.length, 0);
  return Math.max(1, Math.ceil(chars / 4) + messages.length * 4);
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException("Aborted", "AbortError"),
    );
  }
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class MockProvider implements LlmProvider {
  readonly name = "mock";
  private readonly latencyMs: number;
  private readonly streamChunks: string[];

  constructor(config: MockProviderConfig = {}) {
    this.latencyMs = config.latencyMs ?? 0;
    this.streamChunks = config.streamChunks ?? DEFAULT_STREAM_CHUNKS;
  }

  async chatCompletion(
    request: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    await delayWithAbort(this.latencyMs);

    const promptTokens = countApproxTokens(request.messages);
    const completionTokens = 8;

    return {
      id: `chatcmpl_mock_${randomUUID()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: request.model,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: DEFAULT_COMPLETION_TEXT,
          },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  }

  async chatCompletionStream(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>> {
    await delayWithAbort(this.latencyMs, signal);

    const encoder = new TextEncoder();
    const completionId = `chatcmpl_mock_${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const promptTokens = countApproxTokens(request.messages);
    const completionText = this.streamChunks.join("");
    const completionTokens = Math.max(1, Math.ceil(completionText.length / 4));

    const frames = [
      ...this.streamChunks.map(
        (chunk, idx) =>
          `data: ${JSON.stringify({
            id: completionId,
            object: "chat.completion.chunk",
            created,
            model: request.model,
            choices: [
              {
                index: 0,
                delta:
                  idx === 0
                    ? { role: "assistant", content: chunk }
                    : { content: chunk },
                finish_reason: null,
              },
            ],
          })}\n\n`,
      ),
      `data: ${JSON.stringify({
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model: request.model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
      })}\n\n`,
      `data: ${JSON.stringify({
        id: completionId,
        object: "chat.completion.chunk",
        created,
        model: request.model,
        choices: [],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      })}\n\n`,
      "data: [DONE]\n\n",
    ];

    let index = 0;

    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (signal?.aborted) {
          controller.error(
            signal.reason ?? new DOMException("Aborted", "AbortError"),
          );
          return;
        }

        if (index >= frames.length) {
          controller.close();
          return;
        }

        controller.enqueue(encoder.encode(frames[index]!));
        index += 1;
      },
    });
  }
}
