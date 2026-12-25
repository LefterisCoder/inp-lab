import type { Report } from '../api/api.types';

/** Reports for the specs to vary. */
export function reportWith(overrides: Partial<Report['summary']> = {}, runs: Report['runs'] = []): Report {
  return {
    reportVersion: 3,
    generatedAt: '2026-12-22T20:00:00.000Z',
    metric: { id: 'lab-interaction-latency', label: 'lab interaction latency', note: 'not INP' },
    target: {
      scanned: false,
      routeChangedTo: null,
      kind: 'fixture',
      name: 'slow-menu',
      title: 'Menu with an expensive click handler',
      interaction: 'tap the menu button',
    },
    throttling: {
      name: 'mobile-slow-4g',
      description: '4x CPU',
      cpuRate: 4,
      network: { downloadKbps: 1638.4, uploadKbps: 768, latencyMs: 150 },
    },
    environment: { chromiumVersion: '161.0.0.0', observableThresholdMs: 16, arch: 'arm64', platform: 'linux', cpuCount: 8, inContainer: true },
    runs,
    summary: {
      repeats: 3,
      latencyMs: { median: 208, min: 200, max: 216, p75: 216 },
      runsBelowThreshold: 0,
      clsOfficial: { median: 0, min: 0, max: 0, p75: 0 },
      shiftAfterInteraction: { median: 0.0498, min: 0.0498, max: 0.0498, p75: 0.0498 },
      topScripts: [],
      ...overrides,
    },
  };
}

export function scannedReport(elements: Report['elements']): Report {
  const base = reportWith();
  return {
    ...base,
    target: {
      kind: 'url',
      name: 'example.com',
      title: 'https://example.com/car',
      interaction: 'tap #to-results',
      scanned: true,
      routeChangedTo: elements?.find((element) => element.chosen)?.routeChangedTo ?? null,
    },
    elements,
  };
}

export function element(overrides: Partial<NonNullable<Report['elements']>[number]> = {}) {
  return {
    selector: '#to-results',
    label: 'Results',
    tag: 'a',
    latencyMs: 180,
    clsOfficial: 0,
    shiftAfterInteraction: 0.05,
    scripts: [],
    skipped: null,
    routeChangedTo: null,
    chosen: true,
    ...overrides,
  };
}
