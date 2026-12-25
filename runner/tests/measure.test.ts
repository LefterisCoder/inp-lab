import { describe, expect, it } from 'vitest';
import { clipAround } from '../src/measure.ts';

const viewport = { width: 400, height: 800 };

describe('clipAround', () => {
  it('keeps a margin of page around the element', () => {
    expect(clipAround({ x: 100, y: 200, width: 80, height: 40 }, viewport, 10)).toEqual({
      x: 90,
      y: 190,
      width: 100,
      height: 60,
    });
  });

  it('never clips outside the top left of the viewport', () => {
    const clip = clipAround({ x: 2, y: 0, width: 50, height: 20 }, viewport, 40);
    expect(clip.x).toBe(0);
    expect(clip.y).toBe(0);
  });

  it('never clips past the far edge of the viewport', () => {
    const clip = clipAround({ x: 380, y: 780, width: 60, height: 60 }, viewport, 40);
    expect(clip.x + clip.width).toBeLessThanOrEqual(viewport.width);
    expect(clip.y + clip.height).toBeLessThanOrEqual(viewport.height);
  });

  it('gives a zero-sized element something to photograph', () => {
    const clip = clipAround({ x: 399, y: 799, width: 0, height: 0 }, viewport, 0);
    expect(clip.width).toBe(1);
    expect(clip.height).toBe(1);
  });
});
