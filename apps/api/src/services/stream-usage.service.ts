import type { EventEmitter } from "node:events";
import type { ChatMessage } from "../providers/types.js";

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface WritableSseTarget extends EventEmitter {
  readonly destroyed: boolean;
  readonly writableEnded: boolean;
  write(chunk: Uint8Array): boolean;
}

export interface SseUsageTracker {
  push(chunk: Uint8Array): void;
  flush(): void;
  getReportedUsage(): TokenUsage | null;
  getCompletionText(): string;
}

function extractUsageObject(payload: Record<string, unknown>): TokenUsage | null {
  const xGroq =
    typeof payload.x_groq === "object" && payload.x_groq !== null
      ? (payload.x_groq as Record<string, unknown>)
      : null;
  const candidate = payload.usage ?? xGroq?.usage;

  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }

  const record = candidate as Record<string, unknown>;
  const prompt = record.prompt_tokens;
  const completion = record.completion_tokens;
  const total = record.total_tokens;

  if (
    typeof prompt !== "number" ||
    !Number.isFinite(prompt) ||
    prompt < 0 ||
    typeof completion !== "number" ||
    !Number.isFinite(completion) ||
    completion < 0
  ) {
    return null;
  }

  const totalTokens =
    typeof total === "number" && Number.isFinite(total) && total >= 0
      ? total
      : prompt + completion;

  return {
    promptTokens: Math.trunc(prompt),
    completionTokens: Math.trunc(completion),
    totalTokens: Math.trunc(totalTokens),
  };
}

export function createSseUsageTracker(): SseUsageTracker {
  const decoder = new TextDecoder();
  let lineBuffer = "";
  let completionText = "";
  let reportedUsage: TokenUsage | null = null;

  function processLine(rawLine: string) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) {
      return;
    }

    const data = line.slice("data:".length).trim();
    if (!data || data === "[DONE]") {
      return;
    }

    try {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      const usage = extractUsageObject(parsed);
      if (usage) {
        reportedUsage = usage;
      }

      if (Array.isArray(parsed.choices)) {
        for (const choice of parsed.choices) {
          if (typeof choice !== "object" || choice === null) continue;
          const delta = (choice as Record<string, unknown>).delta;
          if (typeof delta !== "object" || delta === null) continue;
          const content = (delta as Record<string, unknown>).content;
          if (typeof content === "string") {
            completionText += content;
          }
        }
      }
    } catch {
      // Ignore non-JSON or truncated SSE lines
    }
  }

  function drainLines(flushRemaining: boolean) {
    let newlineIdx = lineBuffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = lineBuffer.slice(0, newlineIdx);
      lineBuffer = lineBuffer.slice(newlineIdx + 1);
      processLine(line);
      newlineIdx = lineBuffer.indexOf("\n");
    }

    if (flushRemaining && lineBuffer.length > 0) {
      const trailing = lineBuffer;
      lineBuffer = "";
      processLine(trailing);
    }
  }

  return {
    push(chunk: Uint8Array) {
      lineBuffer += decoder.decode(chunk, { stream: true });
      drainLines(false);
    },
    flush() {
      lineBuffer += decoder.decode();
      drainLines(true);
    },
    getReportedUsage() {
      return reportedUsage;
    },
    getCompletionText() {
      return completionText;
    },
  };
}

function estimateTextTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / 4);
}

export function estimateStreamUsage(
  messages: ChatMessage[],
  completionText: string,
): TokenUsage {
  const promptTokens = Math.max(
    1,
    messages.reduce(
      (sum, msg) => sum + 4 + estimateTextTokens(msg.content),
      0,
    ),
  );
  const completionTokens = estimateTextTokens(completionText);

  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
  };
}

function waitForDrainOrClose(target: WritableSseTarget): Promise<void> {
  if (target.destroyed || target.writableEnded) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const onDone = () => {
      target.off("drain", onDone);
      target.off("close", onDone);
      target.off("error", onDone);
      resolve();
    };

    target.on("drain", onDone);
    target.on("close", onDone);
    target.on("error", onDone);
  });
}

export async function pipeStreamWithBackpressure(options: {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  target: WritableSseTarget;
  tracker: SseUsageTracker;
  isDisconnected: () => boolean;
}): Promise<void> {
  const { reader, target, tracker, isDisconnected } = options;

  while (!isDisconnected() && !target.destroyed && !target.writableEnded) {
    const { done, value } = await reader.read();
    if (isDisconnected() || target.destroyed || target.writableEnded) {
      break;
    }
    if (done) {
      break;
    }

    tracker.push(value);
    const canContinue = target.write(value);
    if (!canContinue) {
      await waitForDrainOrClose(target);
    }
  }
}
