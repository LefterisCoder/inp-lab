import { describe, expect, it } from 'vitest';
import { attributeScripts, longestInteraction, mergeAttributions } from '../src/attribution.ts';
import type { CollectedEvent, CollectedFrame, CollectedScript } from '../src/types.ts';

const event = (overrides: Partial<CollectedEvent> = {}): CollectedEvent => ({
  name: 'click',
  interactionId: 1,
  startTime: 1000,
  duration: 200,
  processingStart: 1018,
  processingEnd: 1190,
  ...overrides,
});

const script = (overrides: Partial<CollectedScript> = {}): CollectedScript => ({
  sourceURL: 'http://127.0.0.1/slow-menu/menu.js',
  sourceFunctionName: 'openMenu',
  sourceCharPosition: 0,
  invoker: 'BUTTON#menu-toggle.onclick',
  invokerType: 'event-listener',
  duration: 180,
  forcedStyleAndLayoutDuration: 2,
  ...overrides,
});

const frame = (overrides: Partial<CollectedFrame> = {}): CollectedFrame => ({
  startTime: 1010,
  duration: 190,
  blockingDuration: 140,
  scripts: [script()],
  ...overrides,
});

describe('longestInteraction', () => {
  it('picks the longest entry, since one interaction emits several', () => {
    const chosen = longestInteraction(
      [
        event({ name: 'pointerdown', duration: 40 }),
        event({ name: 'click', duration: 208 }),
        event({ name: 'pointerup', duration: 56 }),
      ],
      1000,
    );
    expect(chosen?.name).toBe('click');
    expect(chosen?.duration).toBe(208);
  });

  it('ignores interactions that finished before the mark', () => {
    const chosen = longestInteraction(
      [event({ startTime: 10, duration: 20 }), event({ startTime: 1000, duration: 50 })],
      1000,
    );
    expect(chosen?.startTime).toBe(1000);
  });

  it('keeps an interaction that began before the mark but ended after it', () => {
    expect(longestInteraction([event({ startTime: 980, duration: 100 })], 1000)).not.toBeNull();
  });

  it('returns null when nothing crossed the observable threshold', () => {
    expect(longestInteraction([], 1000)).toBeNull();
  });
});

describe('attributeScripts', () => {
  it('blames a script from a frame overlapping the interaction', () => {
    const [blamed] = attributeScripts([frame()], { startTime: 1000, duration: 200 });
    expect(blamed?.functionName).toBe('openMenu');
    expect(blamed?.durationMs).toBe(180);
    expect(blamed?.forcedStyleAndLayoutMs).toBe(2);
  });

  it('ignores frames outside the interaction window', () => {
    const outside = frame({ startTime: 5000, duration: 100 });
    expect(attributeScripts([outside], { startTime: 1000, duration: 200 })).toEqual([]);
  });

  it('merges repeated entries for the same function and sorts by time spent', () => {
    const frames = [
      frame({ scripts: [script({ duration: 50 }), script({ sourceFunctionName: 'other', duration: 10 })] }),
      frame({ scripts: [script({ duration: 70 })] }),
    ];
    const blamed = attributeScripts(frames, { startTime: 1000, duration: 200 });
    expect(blamed.map((s) => [s.functionName, s.durationMs])).toEqual([
      ['openMenu', 120],
      ['other', 10],
    ]);
  });

  it('returns nothing when the browser reported no scripts', () => {
    expect(attributeScripts([frame({ scripts: [] })], { startTime: 1000, duration: 200 })).toEqual([]);
  });
});

describe('mergeAttributions', () => {
  it('averages over the runs that saw each script, not over all runs', () => {
    const merged = mergeAttributions([
      [{ ...toAttribution(), durationMs: 100 }],
      [{ ...toAttribution(), durationMs: 200 }],
      [],
    ]);
    expect(merged[0]?.durationMs).toBe(150);
  });

  it('is empty when no run blamed anything', () => {
    expect(mergeAttributions([[], []])).toEqual([]);
  });
});

function toAttribution() {
  return {
    sourceURL: 'http://127.0.0.1/slow-menu/menu.js',
    functionName: 'openMenu',
    invoker: 'BUTTON#menu-toggle.onclick',
    invokerType: 'event-listener',
    durationMs: 0,
    forcedStyleAndLayoutMs: 0,
  };
}
