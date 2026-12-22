import type { Stats } from './types.ts';

/** Median of a non-empty list; mean of the two middle values for an even count. */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('median of an empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  if (sorted.length % 2 === 1) return sorted[mid] as number;
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Nearest-rank percentile, so p75 of 5 samples is the 4th smallest. */
export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) throw new RangeError('percentile of an empty list');
  if (fraction < 0 || fraction > 1) throw new RangeError(`fraction out of range: ${fraction}`);
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[rank - 1] as number;
}

export function summarise(values: readonly number[]): Stats {
  return {
    median: median(values),
    min: Math.min(...values),
    max: Math.max(...values),
    p75: percentile(values, 0.75),
  };
}

/** Rounds to a fixed number of decimals, avoiding -0 and float noise in reports. */
export function round(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor + Number.EPSILON) / factor || 0;
}
