import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measureScenario, type MeasureOutcome } from '../src/measure.ts';
import { findScenario } from '../src/scenarios.ts';
import { fixtureTarget } from '../src/targets.ts';
import { startFixtureServer, type FixtureServer } from '../src/server.ts';
import { median } from '../src/stats.ts';
import { findThrottling } from '../src/throttling.ts';
import type { RunResult } from '../src/types.ts';

const REPEATS = 3;
const WARMUPS = 1;

let server: FixtureServer;
const outcomes = new Map<string, MeasureOutcome>();

/** Median latency, treating runs below the observable threshold as the threshold itself. */
function medianLatency(runs: readonly RunResult[]): number {
  return median(runs.map((run) => run.latencyMs ?? 16));
}

beforeAll(async () => {
  server = await startFixtureServer();

  // Sequential on purpose: concurrent browsers would share the throttled CPU budget.
  for (const [key, scenarioName, throttlingName] of [
    ['slow', 'slow-menu', 'mobile-slow-4g'],
    ['fast', 'fast-menu', 'mobile-slow-4g'],
    ['late', 'late-shift', 'mobile-slow-4g'],
    ['slow-old-phone', 'slow-menu', 'old-phone-slow-4g'],
  ] as const) {
    outcomes.set(
      key,
      await measureScenario({
        target: fixtureTarget(findScenario(scenarioName)),
        throttling: findThrottling(throttlingName),
        origin: server.origin,
        repeats: REPEATS,
        warmups: WARMUPS,
      }),
    );
  }
}, 300_000);

afterAll(async () => {
  await server?.close();
});

function outcome(key: string): MeasureOutcome {
  const found = outcomes.get(key);
  if (!found) throw new Error(`no outcome recorded for ${key}`);
  return found;
}

describe('real Chromium', () => {
  it('launches with its own sandbox on', () => {
    // measureScenario always passes chromiumSandbox: true. Chromium aborts at startup
    // when it cannot build a sandbox, so reaching here at all is the assertion.
    expect(outcome('slow').chromiumVersion).toMatch(/^\d+\.\d+/);
  });

  it('produces exactly the requested number of measured runs', () => {
    expect(outcome('slow').runs).toHaveLength(REPEATS);
  });
});

describe('slow-menu', () => {
  it('is slow enough to be worth reporting', () => {
    expect(medianLatency(outcome('slow').runs)).toBeGreaterThan(70);
  });

  it('breaks the latency into phases that add up to the total', () => {
    for (const run of outcome('slow').runs) {
      const { phases, latencyMs } = run;
      expect(phases).not.toBeNull();
      if (!phases || latencyMs === null) continue;
      const total = phases.inputDelayMs + phases.processingMs + phases.presentationMs;
      expect(total).toBeCloseTo(latencyMs, 0);
    }
  });

  it('blames the handler in menu.js rather than guessing', () => {
    const scripts = outcome('slow').runs.flatMap((run) => run.scripts);
    expect(scripts.length).toBeGreaterThan(0);
    const blamed = scripts.find((script) => script.functionName === 'openMenu');
    expect(blamed, 'openMenu should be blamed').toBeDefined();
    expect(blamed?.sourceURL).toContain('/slow-menu/menu.js');
    expect(blamed?.invoker).toContain('menu-toggle');
    expect(blamed?.durationMs).toBeGreaterThan(50);
  });

  it('reports the shift it causes even though CLS excludes it', () => {
    const runs = outcome('slow').runs;
    expect(median(runs.map((run) => run.clsOfficial))).toBe(0);
    expect(median(runs.map((run) => run.shiftAfterInteraction))).toBeGreaterThan(0.01);
  });
});

describe('fast-menu, the control', () => {
  it('is much faster than the slow version of the same interaction', () => {
    const fast = medianLatency(outcome('fast').runs);
    const slow = medianLatency(outcome('slow').runs);
    expect(fast).toBeLessThan(slow / 2);
  });

  it('shifts nothing, before or after the interaction', () => {
    for (const run of outcome('fast').runs) {
      expect(run.clsOfficial).toBe(0);
      expect(run.shiftAfterInteraction).toBe(0);
    }
  });

  it('blames no script, since no frame ran long enough to be reported', () => {
    expect(outcome('fast').runs.flatMap((run) => run.scripts)).toEqual([]);
  });
});

describe('late-shift', () => {
  it('counts a banner that lands after the input window toward CLS', () => {
    expect(median(outcome('late').runs.map((run) => run.clsOfficial))).toBeGreaterThan(0.005);
  });

  it('stays fast, so a bad CLS is not mistaken for slow interaction', () => {
    expect(medianLatency(outcome('late').runs)).toBeLessThan(
      medianLatency(outcome('slow').runs) / 2,
    );
  });
});

describe('throttling', () => {
  it('actually changes the measurement, which is the point of the lab', () => {
    // Two and a half times slower by definition, on any host: both are adjusted to it. An
    // unthrottled run would not do here, since a slow host is close to a phone already.
    const oldPhone = medianLatency(outcome('slow-old-phone').runs);
    const everyday = medianLatency(outcome('slow').runs);
    expect(oldPhone).toBeGreaterThan(everyday * 1.5);
  });
});
