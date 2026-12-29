import { AppError } from "../lib/errors.js";

export interface FallbackResult<T, TTarget> {
  result: T;
  target: TTarget;
  fallbackUsed: boolean;
  attempts: number;
}

export interface FallbackFailure {
  model: string;
  reason: string;
}

export async function runWithFallback<T, TTarget extends { slug: string }>(
  targets: TTarget[],
  execute: (target: TTarget) => Promise<T>,
  onFailure?: (failure: FallbackFailure) => void,
): Promise<FallbackResult<T, TTarget>> {
  if (targets.length === 0) {
    throw new AppError(
      502,
      "UPSTREAM_PROVIDER_ERROR",
      "No target models configured.",
    );
  }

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
      onFailure?.({ model: target.slug, reason });
    }
  }

  throw new AppError(
    502,
    "UPSTREAM_PROVIDER_ERROR",
    "All configured models failed to respond.",
  );
}
