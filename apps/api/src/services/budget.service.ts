import { AppError } from "../lib/errors.js";

const MICROS_PER_USD = 1_000_000n;

export function startOfUtcMonth(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
  );
}

export function parseUsdToMicros(usd: string): bigint {
  const trimmed = usd.trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid USD decimal value: "${usd}"`);
  }

  const whole = BigInt(match[1]!);
  const fractionRaw = (match[2] ?? "").slice(0, 6).padEnd(6, "0");
  const fraction = BigInt(fractionRaw);

  return whole * MICROS_PER_USD + fraction;
}

export async function enforceMonthlyBudget(options: {
  apiKeyId: string;
  monthlyBudgetUsd: string | null | undefined;
  getMonthlySpendUsd?: (apiKeyId: string, monthStart: Date) => Promise<string>;
  now?: Date;
}): Promise<void> {
  const { apiKeyId, monthlyBudgetUsd, getMonthlySpendUsd, now } = options;

  if (!monthlyBudgetUsd || !getMonthlySpendUsd) {
    return;
  }

  const budgetMicros = parseUsdToMicros(monthlyBudgetUsd);
  const monthStart = startOfUtcMonth(now);
  const spentUsd = await getMonthlySpendUsd(apiKeyId, monthStart);
  const spentMicros = parseUsdToMicros(spentUsd);

  if (spentMicros >= budgetMicros) {
    throw new AppError(
      429,
      "BUDGET_EXCEEDED",
      `Monthly budget of $${monthlyBudgetUsd} USD exceeded.`,
    );
  }
}
