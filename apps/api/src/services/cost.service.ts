export interface CostInput {
  promptTokens: number;
  completionTokens: number;
  inputCostPer1m: number | string;
  outputCostPer1m: number | string;
}

export function calculateCostUsd(input: CostInput): string {
  const inputRate = Number(input.inputCostPer1m);
  const outputRate = Number(input.outputCostPer1m);

  const inputCost = (input.promptTokens / 1_000_000) * inputRate;
  const outputCost = (input.completionTokens / 1_000_000) * outputRate;

  return (inputCost + outputCost).toFixed(6);
}
