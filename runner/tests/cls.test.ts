import { describe, expect, it } from 'vitest';
import { cumulativeLayoutShift, shiftAfterInteraction } from '../src/cls.ts';
import type { CollectedShift } from '../src/types.ts';

const shift = (value: number, startTime: number, hadRecentInput = false): CollectedShift => ({
  value,
  startTime,
  hadRecentInput,
});

describe('cumulativeLayoutShift', () => {
  it('is zero when nothing shifted', () => {
    expect(cumulativeLayoutShift([])).toBe(0);
  });

  it('excludes shifts the browser attributed to recent input', () => {
    expect(cumulativeLayoutShift([shift(0.05, 1000, true)])).toBe(0);
  });

  it('sums shifts that fall inside one session window', () => {
    expect(cumulativeLayoutShift([shift(0.01, 1000), shift(0.02, 1500)])).toBeCloseTo(0.03, 5);
  });

  it('starts a new window after a gap longer than one second', () => {
    const value = cumulativeLayoutShift([
      shift(0.01, 1000),
      shift(0.02, 2500),
      shift(0.03, 2600),
    ]);
    expect(value).toBeCloseTo(0.05, 5);
  });

  it('caps a window at five seconds and reports the largest window', () => {
    const value = cumulativeLayoutShift([
      shift(0.01, 0),
      shift(0.01, 900),
      shift(0.01, 1800),
      shift(0.01, 2700),
      shift(0.01, 3600),
      shift(0.01, 4500),
      shift(0.3, 5400),
    ]);
    expect(value).toBeCloseTo(0.3, 5);
  });

  it('ignores the order entries arrive in', () => {
    const ordered = cumulativeLayoutShift([shift(0.01, 1000), shift(0.02, 1500)]);
    const shuffled = cumulativeLayoutShift([shift(0.02, 1500), shift(0.01, 1000)]);
    expect(shuffled).toBeCloseTo(ordered, 10);
  });
});

describe('shiftAfterInteraction', () => {
  it('counts shifts the metric excludes, which is the point of reporting it', () => {
    const shifts = [shift(0.05, 1200, true), shift(0.01, 100)];
    expect(shiftAfterInteraction(shifts, 1000)).toBeCloseTo(0.05, 5);
  });

  it('ignores shifts that happened before the interaction', () => {
    expect(shiftAfterInteraction([shift(0.2, 500)], 1000)).toBe(0);
  });

  it('is zero when the interaction was never marked', () => {
    expect(shiftAfterInteraction([shift(0.2, 500)], null)).toBe(0);
  });
});
