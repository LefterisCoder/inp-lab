import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Report } from '../api/api.types';
import { ReportDetails } from './report-details';
import { element, reportWith, scannedReport } from './report.fixtures';

function render(report: Report): ComponentFixture<ReportDetails> {
  const fixture = TestBed.createComponent(ReportDetails);
  fixture.componentRef.setInput('report', report);
  fixture.detectChanges();
  return fixture;
}

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
});

describe('ReportDetails', () => {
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

  it('explains that INP and CLS do not reset on a route change', () => {
    const text = render(scannedReport([element({ routeChangedTo: '/car/results' })])).nativeElement
      .textContent as string;
    expect(text).toContain('What a single-page app means');
    expect(text).toContain('do not reset on a route change');
    expect(text).toContain('keep counting toward');
  });

  it('leaves the single-page-app note out when nothing routed', () => {
    // An ordinary page should not be told about a problem it does not have.
    const text = render(scannedReport([element({ routeChangedTo: null })])).nativeElement
      .textContent as string;
    expect(text).not.toContain('What a single-page app means');
  });

  it('shows a thumbnail for each element the scan tried', () => {
    const shot = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const fixture = render(
      scannedReport([element({ screenshot: shot }), element({ selector: '#other', screenshot: null })]),
    );
    const cells = fixture.nativeElement.querySelectorAll('.shot-cell') as NodeListOf<HTMLElement>;
    expect(cells[0]?.querySelector('img')?.getAttribute('src')).toBe(shot);
    // An element that would not take a tap has no picture, and must not leave a broken one.
    expect(cells[1]?.querySelector('img')).toBeNull();
  });

  it('marks the route a link went to in the element table', () => {
    const fixture = render(scannedReport([element({ routeChangedTo: '/car/results' })]));
    const tag = fixture.nativeElement.querySelector('.route-tag') as HTMLElement;
    expect(tag.textContent?.trim()).toBe('→ /car/results');
  });
});
