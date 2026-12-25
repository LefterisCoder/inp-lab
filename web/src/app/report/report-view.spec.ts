import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Report } from '../api/api.types';
import { ReportView } from './report-view';
import { element, reportWith, scannedReport } from './report.fixtures';

function render(report: Report): ComponentFixture<ReportView> {
  const fixture = TestBed.createComponent(ReportView);
  fixture.componentRef.setInput('report', report);
  fixture.detectChanges();
  return fixture;
}

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
});

const latency = (median: number) => ({ latencyMs: { median, min: median, max: median, p75: median } });

const measured = (
  latencyMs: number | null,
  phases: Report['runs'][number]['phases'] = null,
): Report['runs'][number] => ({
  index: 1,
  latencyMs,
  eventName: 'click',
  phases,
  scripts: [],
  clsOfficial: 0,
  shiftAfterInteraction: 0,
});

const query = (fixture: ComponentFixture<ReportView>, selector: string) =>
  (fixture.nativeElement as HTMLElement).querySelector(selector);

const headlineOf = (report: Report) => query(render(report), 'h1')?.textContent;

/** Presses the coral button, which leads to the next finding. */
function next(fixture: ComponentFixture<ReportView>): string {
  (query(fixture, '.next') as HTMLElement).click();
  fixture.detectChanges();
  return query(fixture, '.findings')?.textContent ?? '';
}

describe('ReportView verdict', () => {
  it('judges the median by the INP limits, which include their own edge', () => {
    expect(headlineOf(reportWith(latency(200)))).toBe('The menu is quick');
    expect(headlineOf(reportWith(latency(201)))).toBe('The menu could be quicker');
    expect(headlineOf(reportWith(latency(500)))).toBe('The menu could be quicker');
    expect(headlineOf(reportWith(latency(501)))).toBe('The menu is slow to react');
  });

  it('puts the marker in the matching arc, and never past the end of the dial', () => {
    const marker = (ms: number) =>
      Number(/rotate\(([\d.]+)/.exec(
        query(render(reportWith(latency(ms))), '.marker')?.getAttribute('transform') ?? '',
      )?.[1]);
    expect(marker(100)).toBe(45);
    expect(marker(630)).toBeCloseTo(283.8, 1);
    expect(marker(5000)).toBe(358);
  });

  it('names the element a scan found, shortening a long name', () => {
    expect(headlineOf(scannedReport([element()]))).toContain('“Results”');
    expect(headlineOf(scannedReport([element({ label: 'a'.repeat(60) })]))).toContain('a…”');
  });

  it('does not put a bare selector in the headline', () => {
    expect(headlineOf(scannedReport(undefined))).toMatch(/^That tap/);
  });

  it('explains taps too quick to measure', () => {
    const text = render(
      reportWith({ latencyMs: null, runsBelowThreshold: 3 }, [measured(null)]),
    ).nativeElement.textContent as string;
    expect(text).toMatch(/<\s*16/);
    expect(text).toContain('is quick');
    expect(text).toContain('nothing to break down');
  });

  it('says which taps the middle leaves out', () => {
    const text = render(
      reportWith({ runsBelowThreshold: 1 }, [measured(208), measured(null), measured(208)]),
    ).nativeElement.textContent as string;
    expect(text).toContain('middle of 2 taps');
    expect(text).toContain('208, under 16, 208 ms');
    expect(text).toContain('left out');
  });

  it('shows the picture of the measured element, data URI and all', () => {
    // Angular sanitises [src]; a JPEG data URI has to survive it or the image is blank.
    const shot = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const fixture = render({ ...reportWith(), elementScreenshot: shot });
    expect(query(fixture, '.element-shot')?.getAttribute('src')).toBe(shot);
  });

  it('admits to hiding a cookie dialog', () => {
    const text = (report: Report) => render(report).nativeElement.textContent as string;
    expect(text({ ...reportWith(), consentHidden: true })).toContain('cookie dialog');
    expect(text(reportWith())).not.toContain('cookie dialog');
  });

  it('leaves the picture out when none was taken', () => {
    expect(query(render({ ...reportWith(), elementScreenshot: null }), '.element-shot')).toBeNull();
  });

  it('says when the element was found further into the app', () => {
    const text = (report: Report) => render(report).nativeElement.textContent as string;
    expect(text(scannedReport([element({ route: '/car/details' })]))).toContain('Found on /car/details');
    expect(text(scannedReport([element({ route: null })]))).not.toContain('Found on');
  });

  it('names every route of a single-page app it went into, once', () => {
    const text = render(
      scannedReport([
        element(),
        element({ chosen: false, route: '/car/details' }),
        element({ chosen: false, route: '/car/details?step=1' }),
        element({ chosen: false, route: '/car/results' }),
      ]),
    ).nativeElement.textContent as string;
    expect(text).toContain('looked for slow taps in /car/details and /car/results.');
    expect(render(scannedReport([element()])).nativeElement.textContent).not.toContain(
      'looked for slow taps',
    );
  });

  it('admits when the server is slower than the phone it stands for', () => {
    const base = reportWith();
    const slow = { ...base, environment: { ...base.environment, slowerThanDevice: true } };
    expect(render(slow).nativeElement.textContent).toContain('would react faster');
    expect(render(base).nativeElement.textContent).not.toContain('would react faster');
  });

  it('says where a route change went, and that the page did not reload', () => {
    const text = render(scannedReport([element({ routeChangedTo: '/car/results' })])).nativeElement
      .textContent as string;
    expect(text).toContain('/car/results');
    expect(text).toContain('without reloading the page');
  });
});

describe('ReportView findings', () => {
  it('breaks down the tap closest to the median', () => {
    const text = query(
      render(
        reportWith({}, [
          measured(400, { inputDelayMs: 390, processingMs: 5, presentationMs: 5 }),
          measured(208, { inputDelayMs: 18, processingMs: 180, presentationMs: 10 }),
        ]),
      ),
      '.findings',
    )?.textContent;
    expect(text).toContain('180 ms');
    expect(text).toContain('Almost all of the wait is the page’s own code');
  });

  it('names the file to fix, then what moved', () => {
    const fixture = render(
      reportWith({
        topScripts: [
          {
            sourceURL: 'http://127.0.0.1:1234/slow-menu/menu.js?v=2',
            functionName: 'openMenu',
            invoker: 'BUTTON#menu-toggle.onclick',
            invokerType: 'event-listener',
            durationMs: 184,
            forcedStyleAndLayoutMs: 2.3,
          },
        ],
      }),
    );
    const fix = next(fixture);
    expect(fix).toContain('Fix this first');
    expect(fix).toContain('menu.js');
    expect(fix).not.toContain('?v=2');
    expect(fix).toContain('openMenu');

    const moved = next(fixture);
    expect(moved).toContain('Something moved');
    expect(moved).toContain('do not show this');
    expect(moved).toContain('Test another tap');
  });

  it('does not ask for a fix, or claim movement, when there is none', () => {
    const fixture = render(
      reportWith({
        ...latency(40),
        shiftAfterInteraction: { median: 0, min: 0, max: 0, p75: 0 },
      }),
    );
    expect(query(fixture, '.findings')?.textContent).not.toContain('Fix this first');
    expect(next(fixture)).toContain('No script was blamed');
    expect(next(fixture)).toContain('Nothing on the page jumped');
  });
});
