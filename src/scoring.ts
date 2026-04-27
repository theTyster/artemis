// Artemis scoring — scope-adjusted pass rate formula.
// Ported from benchmark.sh; typed for correctness.

export interface ScopeAdjustedResult {
  passRate: number;
  diffLines: number;
  scopeAdherence: number;
  baselineLines: number;
  penaltyWeight: number;
  excessRatio: number;
  scopeDeficit: number;
  penalty: number;
  adjusted: number;
}

/**
 * Compute scope-adjusted pass rate.
 *
 * The penalty grows when:
 *   - diffLines exceeds baselineLines (excessRatio > 0)
 *   - scopeAdherence is low (scopeDeficit > 0)
 *
 * Formula (matches benchmark.sh):
 *   excessRatio  = max(0, diffLines - baseline) / max(diffLines, 1)
 *   scopeDeficit = (5 - scopeAdherence) / 5
 *   penalty      = scopeDeficit * excessRatio * penaltyWeight
 *   adjusted     = max(0, passRate - penalty)
 *
 * @param passRate       Raw pass rate (0–1)
 * @param scopeAdherence Grader scope score (0–5; 5 = perfectly scoped)
 * @param diffLines      Total lines changed in the diff
 * @param baselineLines  Expected diff size; default 300
 * @param penaltyWeight  Max fractional penalty; default 0.25
 */
export function scopeAdjustedPassRate(
  passRate: number,
  scopeAdherence: number,
  diffLines: number,
  baselineLines = 300,
  penaltyWeight = 0.25,
): ScopeAdjustedResult {
  if (passRate < 0 || passRate > 1) {
    throw new RangeError(`passRate must be 0–1, got ${passRate}`);
  }
  if (scopeAdherence < 0 || scopeAdherence > 5) {
    throw new RangeError(`scopeAdherence must be 0–5, got ${scopeAdherence}`);
  }

  const excessRatio =
    Math.max(0, diffLines - baselineLines) / Math.max(diffLines, 1);
  const scopeDeficit = (5 - scopeAdherence) / 5;
  const penalty = scopeDeficit * excessRatio * penaltyWeight;
  const adjusted = Math.max(0, passRate - penalty);

  return {
    passRate,
    diffLines,
    scopeAdherence,
    baselineLines,
    penaltyWeight,
    excessRatio,
    scopeDeficit,
    penalty,
    adjusted,
  };
}

/**
 * Compute the median of an array of numbers.
 * Used for aggregating 3× blind judge scores.
 */
export function median(values: number[]): number {
  if (values.length === 0) throw new RangeError("Cannot compute median of empty array");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}
