import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/lib/errors.js";
import {
  enforceMonthlyBudget,
  parseUsdToMicros,
  startOfUtcMonth,
} from "../src/services/budget.service.js";

describe("budget service", () => {
  it("converts decimal USD strings to exact microdollars without float drift", () => {
    expect(parseUsdToMicros("0")).toBe(0n);
    expect(parseUsdToMicros("25")).toBe(25_000_000n);
    expect(parseUsdToMicros("25.5")).toBe(25_500_000n);
    expect(parseUsdToMicros("0.000040")).toBe(40n);
  });

  it("computes the UTC start of month boundary", () => {
    const start = startOfUtcMonth(new Date("2026-12-29T18:45:12.345Z"));
    expect(start.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("allows spend strictly under budget and throws 429 BUDGET_EXCEEDED once reached", async () => {
    const getMonthlySpendUsd = vi
      .fn()
      .mockResolvedValueOnce("24.999999")
      .mockResolvedValueOnce("25.000000");

    await expect(
      enforceMonthlyBudget({
        apiKeyId: "key_1",
        monthlyBudgetUsd: "25.00",
        getMonthlySpendUsd,
      }),
    ).resolves.toBeUndefined();

    await expect(
      enforceMonthlyBudget({
        apiKeyId: "key_1",
        monthlyBudgetUsd: "25.00",
        getMonthlySpendUsd,
      }),
    ).rejects.toMatchObject({
      statusCode: 429,
      code: "BUDGET_EXCEEDED",
    } satisfies Partial<AppError>);
  });
});
