import { describe, expect, it } from "vitest";
import { AppError } from "../src/lib/errors.js";
import { calculateCostUsd } from "../src/services/cost.service.js";
import { runWithFallback } from "../src/services/fallback.service.js";

describe("cost service", () => {
  it("calculates USD cost formatted to 6 decimal places", () => {
    const cost = calculateCostUsd({
      promptTokens: 1_000,
      completionTokens: 500,
      inputCostPer1m: "0.590000",
      outputCostPer1m: "0.790000",
    });

    expect(cost).toBe("0.000985");
  });

  it("returns 0.000000 for zero tokens", () => {
    const cost = calculateCostUsd({
      promptTokens: 0,
      completionTokens: 0,
      inputCostPer1m: 1,
      outputCostPer1m: 2,
    });

    expect(cost).toBe("0.000000");
  });
});

describe("fallback service", () => {
  const targets = [
    { slug: "primary-model" },
    { slug: "fallback-model" },
  ];

  it("returns the primary result without marking fallbackUsed", async () => {
    const outcome = await runWithFallback(targets, async (t) => `ok:${t.slug}`);

    expect(outcome).toEqual({
      result: "ok:primary-model",
      target: { slug: "primary-model" },
      fallbackUsed: false,
      attempts: 1,
    });
  });

  it("falls back when the primary model fails", async () => {
    const outcome = await runWithFallback(targets, async (t) => {
      if (t.slug === "primary-model") {
        throw new Error("timeout");
      }
      return `ok:${t.slug}`;
    });

    expect(outcome).toEqual({
      result: "ok:fallback-model",
      target: { slug: "fallback-model" },
      fallbackUsed: true,
      attempts: 2,
    });
  });

  it("throws 502 UPSTREAM_PROVIDER_ERROR without leaking failure details when all models fail", async () => {
    const logged: Array<{ model: string; reason: string }> = [];

    let caught: unknown;
    try {
      await runWithFallback(
        targets,
        async (t) => {
          throw new Error(`secret upstream error for ${t.slug}`);
        },
        (failure) => logged.push(failure),
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    const appError = caught as AppError;
    expect(appError.statusCode).toBe(502);
    expect(appError.code).toBe("UPSTREAM_PROVIDER_ERROR");
    expect(appError.details).toBeUndefined();
    expect(logged).toEqual([
      { model: "primary-model", reason: "secret upstream error for primary-model" },
      { model: "fallback-model", reason: "secret upstream error for fallback-model" },
    ]);
  });
});
