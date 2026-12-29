import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  createSseUsageTracker,
  estimateStreamUsage,
  pipeStreamWithBackpressure,
  type WritableSseTarget,
} from "../src/services/stream-usage.service.js";

function createControllableTarget() {
  const emitter = new EventEmitter();
  const written: Uint8Array[] = [];
  let shouldPause = false;

  const target: WritableSseTarget = Object.assign(emitter, {
    destroyed: false,
    writableEnded: false,
    write(chunk: Uint8Array) {
      written.push(chunk);
      return !shouldPause;
    },
  });

  return {
    target,
    written,
    setPaused(paused: boolean) {
      shouldPause = paused;
    },
    emitDrain() {
      shouldPause = false;
      emitter.emit("drain");
    },
  };
}

describe("stream-usage service", () => {
  it("waits for drain when target write signals backpressure", async () => {
    const { target, written, setPaused, emitDrain } = createControllableTarget();
    setPaused(true);

    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls <= 2) {
          controller.enqueue(new TextEncoder().encode(`chunk-${pulls}`));
          return;
        }
        controller.close();
      },
    });

    const reader = stream.getReader();
    const tracker = createSseUsageTracker();

    let finished = false;
    const pipePromise = pipeStreamWithBackpressure({
      reader,
      target,
      tracker,
      isDisconnected: () => false,
    }).then(() => {
      finished = true;
    });

    // Wait a tick: first chunk should be written, and pipe should pause before completing
    await vi.waitFor(() => {
      expect(written).toHaveLength(1);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(written).toHaveLength(1);
    expect(finished).toBe(false);

    // Emit drain -> remaining chunk flows through and stream completes
    emitDrain();
    await pipePromise;
    expect(written).toHaveLength(2);
    expect(finished).toBe(true);
  });

  it("estimates tokens when no usage chunk arrived", () => {
    const estimated = estimateStreamUsage(
      [{ role: "user", content: "Hello gateway!" }],
      "Hello back to you!",
    );

    expect(estimated.promptTokens).toBeGreaterThan(0);
    expect(estimated.completionTokens).toBeGreaterThan(0);
    expect(estimated.totalTokens).toBe(
      estimated.promptTokens + estimated.completionTokens,
    );
  });
});
