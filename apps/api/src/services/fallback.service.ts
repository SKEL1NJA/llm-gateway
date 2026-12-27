import { AppError } from "../lib/errors.js";

export interface FallbackResult<T, TTarget> {
  result: T;
  target: TTarget;
  fallbackUsed: boolean;
  attempts: number;
}

export async function runWithFallback<T, TTarget extends { slug: string }>(
  targets: TTarget[],
  execute: (target: TTarget) => Promise<T>,
): Promise<FallbackResult<T, TTarget>> {
  if (targets.length === 0) {
    throw new AppError(
      502,
      "UPSTREAM_PROVIDER_ERROR",
      "No target models configured.",
    );
  }

  const failures: Array<{ model: string; reason: string }> = [];

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    try {
      const result = await execute(target);
      return {
        result,
        target,
        fallbackUsed: i > 0,
        attempts: i + 1,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown error";
      failures.push({ model: target.slug, reason });
    }
  }

  throw new AppError(
    502,
    "UPSTREAM_PROVIDER_ERROR",
    "All configured models failed to respond.",
    { failures },
  );
}
