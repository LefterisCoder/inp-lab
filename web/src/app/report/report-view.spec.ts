import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Report } from '../api/api.types';
import { ReportView } from './report-view';

function reportWith(overrides: Partial<Report['summary']> = {}, runs: Report['runs'] = []): Report {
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

function scannedReport(elements: Report['elements']): Report {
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

function element(overrides: Partial<NonNullable<Report['elements']>[number]> = {}) {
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

function render(report: Report): ComponentFixture<ReportView> {
  const fixture = TestBed.createComponent(ReportView);
  fixture.componentRef.setInput('report', report);
  fixture.detectChanges();
  return fixture;
}

beforeEach(() => {
  TestBed.configureTestingModule({ imports: [ReportView] });
});

describe('ReportView', () => {
  it('shows the median latency as the headline', () => {
    const text = render(reportWith()).nativeElement.textContent as string;
    expect(text).toContain('208');
    expect(text).toContain('median over 3 runs');
  });

  it('explains that a fast interaction is below the observable threshold', () => {
    const text = render(reportWith({ latencyMs: null, runsBelowThreshold: 3 })).nativeElement
      .textContent as string;
    expect(text).toContain('< 16');
    expect(text).toContain('unmeasurable');
  });

  it('says plainly when no script was blamed, rather than showing an empty table', () => {
    const text = render(reportWith()).nativeElement.textContent as string;
    expect(text).toContain('No script was blamed');
    expect(text).toContain('longer than');
  });

  it('ranks the scripts it was given', () => {
    const text = render(
      reportWith({
        topScripts: [
          {
            sourceURL: 'http://127.0.0.1:1234/slow-menu/menu.js',
            functionName: 'openMenu',
            invoker: 'BUTTON#menu-toggle.onclick',
            invokerType: 'event-listener',
            durationMs: 184,
            forcedStyleAndLayoutMs: 2.3,
          },
        ],
      }),
    ).nativeElement.textContent as string;

    expect(text).toContain('openMenu');
    // The long origin is trimmed to the path so the table stays readable.
    expect(text).toContain('/slow-menu/menu.js');
    expect(text).not.toContain('127.0.0.1:1234');
  });

  it('explains why CLS is zero while the interaction clearly moved the page', () => {
    const text = render(reportWith()).nativeElement.textContent as string;
    expect(text).toContain('These disagree on purpose');
  });

  it('does not claim a disagreement when both shift numbers are zero', () => {
    const text = render(
      reportWith({ shiftAfterInteraction: { median: 0, min: 0, max: 0, p75: 0 } }),
    ).nativeElement.textContent as string;
    expect(text).not.toContain('These disagree on purpose');
  });

  it('marks an individual run that stayed below the threshold', () => {
    const text = render(
      reportWith({}, [
        {
          index: 1,
          latencyMs: null,
          eventName: null,
          phases: null,
          scripts: [],
          clsOfficial: 0,
          shiftAfterInteraction: 0,
        },
      ]),
    ).nativeElement.textContent as string;
    expect(text).toContain('below 16 ms');
  });

  it('shows the phase breakdown from the first run that has one', () => {
    const text = render(
      reportWith({}, [
        {
          index: 1,
          latencyMs: 208,
          eventName: 'click',
          phases: { inputDelayMs: 18, processingMs: 187.7, presentationMs: 10.3 },
          scripts: [],
          clsOfficial: 0,
          shiftAfterInteraction: 0.0498,
        },
      ]),
    ).nativeElement.textContent as string;

    expect(text).toContain('Input delay');
    expect(text).toContain('187.7');
  });
});

describe('ReportView on a scanned page', () => {
  it('says which page and element the measurement came from', () => {
    const text = render(scannedReport([element()])).nativeElement.textContent as string;
    expect(text).toContain('Found on');
    expect(text).toContain('/car');
    expect(text).toContain('#to-results');
  });

  it('says where a route change went, and that the page did not reload', () => {
    const text = render(scannedReport([element({ routeChangedTo: '/car/results' })])).nativeElement
      .textContent as string;
    expect(text).toContain('/car/results');
    expect(text).toContain('without reloading the page');
  });

  it('explains that INP and CLS do not reset on a route change', () => {
    const text = render(scannedReport([element({ routeChangedTo: '/car/results' })])).nativeElement
      .textContent as string;
    expect(text).toContain('This page routes in the browser');
    expect(text).toContain('do not reset on a route change');
    expect(text).toContain('keep counting toward');
  });

  it('leaves the single-page-app note out when nothing routed', () => {
    // An ordinary page should not be told about a problem it does not have.
    const text = render(scannedReport([element({ routeChangedTo: null })])).nativeElement
      .textContent as string;
    expect(text).not.toContain('This page routes in the browser');
  });

  it('marks the route a link went to in the element table', () => {
    const fixture = render(scannedReport([element({ routeChangedTo: '/car/results' })]));
    const tag = fixture.nativeElement.querySelector('.route-tag') as HTMLElement;
    expect(tag.textContent?.trim()).toBe('→ /car/results');
  });
});
