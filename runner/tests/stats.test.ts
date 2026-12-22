import { describe, expect, it } from 'vitest';
import { median, percentile, round, summarise } from '../src/stats.ts';

describe('median', () => {
  it('takes the middle value of an odd-length sample', () => {
    expect(median([208, 216, 208, 240, 200])).toBe(208);
  });

  it('averages the two middle values of an even-length sample', () => {
    expect(median([10, 20, 30, 40])).toBe(25);
  });

  it('does not mutate the caller’s array', () => {
    const values = [3, 1, 2];
    median(values);
    expect(values).toEqual([3, 1, 2]);
  });

  it('rejects an empty sample rather than returning NaN', () => {
    expect(() => median([])).toThrow(RangeError);
  });
});

describe('percentile', () => {
  it('uses nearest rank, so p75 of five samples is the fourth smallest', () => {
    expect(percentile([10, 20, 30, 40, 50], 0.75)).toBe(40);
  });

  it('returns the maximum at p100 and the minimum at p0', () => {
    expect(percentile([10, 20, 30], 1)).toBe(30);
    expect(percentile([10, 20, 30], 0)).toBe(10);
  });

  it('rejects fractions outside 0..1', () => {
    expect(() => percentile([1], 1.5)).toThrow(RangeError);
  });
});

describe('summarise', () => {
  it('reports median, min, max and p75 together', () => {
    expect(summarise([208, 216, 208, 240, 200])).toEqual({
      median: 208,
      min: 200,
      max: 240,
      p75: 216,
    });
  });
});

describe('round', () => {
  it('keeps one decimal by default', () => {
    expect(round(187.74999)).toBe(187.7);
  });

  it('supports the four decimals layout shift needs', () => {
    expect(round(0.04983912, 4)).toBe(0.0498);
  });

  it('never emits negative zero, which would serialise as -0', () => {
    expect(Object.is(round(-0.00001, 2), 0)).toBe(true);
  });
});
