/** Google's INP limits: quick up to the first, slow past the second. */
export const QUICK_MS = 200;
export const SLOW_MS = 500;

export type Verdict = 'quick' | 'fair' | 'slow';

/** Null means every tap was too quick for Chromium to report. */
export function verdictOf(ms: number | null): Verdict {
  if (ms === null || ms <= QUICK_MS) return 'quick';
  return ms <= SLOW_MS ? 'fair' : 'slow';
}
