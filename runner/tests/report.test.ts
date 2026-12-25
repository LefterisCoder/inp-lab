import { describe, expect, it } from 'vitest';
import { buildReport, REPORT_VERSION } from '../src/report.ts';
import { findScenario } from '../src/scenarios.ts';
import { fixtureTarget, urlTarget } from '../src/targets.ts';
import { findThrottling } from '../src/throttling.ts';
import type { RunResult } from '../src/types.ts';

const run = (overrides: Partial<RunResult> = {}): RunResult => ({
  index: 1,
  latencyMs: 208,
  eventName: 'click',
  phases: { inputDelayMs: 18, processingMs: 187.74999, presentationMs: 10.3 },
  scripts: [],
  clsOfficial: 0,
  shiftAfterInteraction: 0.04983912,
  ...overrides,
});

const build = (runs: RunResult[]) =>
  buildReport({
    target: fixtureTarget(findScenario('slow-menu')),
    throttling: findThrottling('mobile-slow-4g'),
    runs,
    chromiumVersion: '161.0.8219.4',
    cpuRate: 4,
    hostSpeed: 1,
    now: new Date('2026-12-22T20:00:00.000Z'),
  });

describe('buildReport', () => {
  it('describes a fixture target by name', () => {
    const { target } = build([run()]);
    expect(target).toMatchObject({ kind: 'fixture', name: 'slow-menu' });
  });

  it('describes a URL target by its address and selector', () => {
    const report = buildReport({
      target: urlTarget(
        { ok: true, url: 'https://example.com/', hostname: 'example.com', address: '93.184.216.34', port: 443 },
        '#menu',
      ),
      throttling: findThrottling('mobile-slow-4g'),
      runs: [run()],
      chromiumVersion: '161.0.0.0',
      cpuRate: 4,
      hostSpeed: 1,
      now: new Date('2026-12-23T00:00:00.000Z'),
    });
    expect(report.target).toMatchObject({
      kind: 'url',
      name: 'example.com',
      title: 'https://example.com/',
      interaction: 'tap #menu',
    });
  });

  it('stamps the report version so the API can store older reports', () => {
    expect(build([run()]).reportVersion).toBe(REPORT_VERSION);
  });

  it('labels the metric as a lab measurement and not as INP', () => {
    const { metric } = build([run()]);
    expect(metric.label).toBe('lab interaction latency');
    expect(metric.note).toMatch(/not INP/);
    expect(JSON.stringify(build([run()]))).not.toMatch(/"INP"/);
  });

  it('records that the Chromium sandbox was on', () => {
    expect(build([run()]).environment['chromiumSandbox']).toBe(true);
  });

  it('summarises latency as a median over the runs', () => {
    const report = build([run({ latencyMs: 208 }), run({ latencyMs: 216 }), run({ latencyMs: 208 })]);
    expect(report.summary.latencyMs?.median).toBe(208);
    expect(report.summary.repeats).toBe(3);
  });

  it('reports no latency when every run stayed below the threshold', () => {
    const report = build([run({ latencyMs: null, phases: null })]);
    expect(report.summary.latencyMs).toBeNull();
    expect(report.summary.runsBelowThreshold).toBe(1);
  });

  it('still reports a median when only some runs were observable', () => {
    const report = build([run({ latencyMs: null, phases: null }), run({ latencyMs: 100 })]);
    expect(report.summary.latencyMs?.median).toBe(100);
    expect(report.summary.runsBelowThreshold).toBe(1);
  });

  it('keeps CLS and interaction-caused shift apart', () => {
    const report = build([run({ clsOfficial: 0, shiftAfterInteraction: 0.05 })]);
    expect(report.summary.clsOfficial.median).toBe(0);
    expect(report.summary.shiftAfterInteraction.median).toBe(0.05);
  });

  it('rounds so reports stay free of float noise', () => {
    const report = build([run()]);
    expect(report.runs[0]?.phases?.processingMs).toBe(187.7);
    expect(report.runs[0]?.shiftAfterInteraction).toBe(0.0498);
  });

  it('refuses to summarise zero runs instead of emitting NaN', () => {
    expect(() => build([])).toThrow(/zero runs/);
  });

  it('serialises to JSON without losing anything', () => {
    const report = build([run()]);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });
});
