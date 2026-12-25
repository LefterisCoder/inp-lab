import { describe, expect, it } from 'vitest';
import { calibratedRate } from '../src/host-speed.ts';

describe('calibratedRate', () => {
  it('slows a slower host down by less, and a faster one by more', () => {
    expect(calibratedRate(10, 1)).toBe(10);
    expect(calibratedRate(10, 0.45)).toBe(4.5);
    expect(calibratedRate(4, 1.5)).toBe(6);
  });

  it('never asks for a speed-up, which nothing can give', () => {
    expect(calibratedRate(1, 0.5)).toBe(1);
  });
});
