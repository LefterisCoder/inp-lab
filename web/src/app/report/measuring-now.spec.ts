import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Run, RunProgress, RunStatus } from '../api/api.types';
import { MeasuringNow } from './measuring-now';

function run(
  status: RunStatus,
  progress: RunProgress | null = null,
  repeats = 5,
  target: { url?: string | null; selector?: string | null } = {},
): Run {
  return {
    id: 'run-1',
    scenario: target.url ? null : 'slow-menu',
    url: target.url ?? null,
    selector: target.selector ?? null,
    throttling: 'mobile-slow-4g',
    repeats,
    status,
    report: null,
    error: null,
    createdAt: new Date(Date.now() - 12_000).toISOString(),
    startedAt: status === 'QUEUED' ? null : new Date(Date.now() - 7_000).toISOString(),
    finishedAt: null,
    progress,
  };
}

function render(value: Run): ComponentFixture<MeasuringNow> {
  const fixture = TestBed.createComponent(MeasuringNow);
  fixture.componentRef.setInput('run', value);
  fixture.detectChanges();
  return fixture;
}

const textOf = (fixture: ComponentFixture<MeasuringNow>) =>
  (fixture.nativeElement as HTMLElement).textContent ?? '';

const headlineOf = (fixture: ComponentFixture<MeasuringNow>) =>
  (fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent;

/** The ring as one letter per piece: d(one), a(ctive) or t(odo). */
const ringOf = (fixture: ComponentFixture<MeasuringNow>) =>
  [...(fixture.nativeElement as HTMLElement).querySelectorAll('.piece')]
    .map((piece) => ['done', 'active', 'todo'].find((state) => piece.classList.contains(state))?.[0])
    .join('');

const measuring = (completed: number, total = 6, warmups = 1): RunProgress => ({
  phase: 'measuring',
  completed,
  total,
  warmups,
});

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
});

describe('MeasuringNow', () => {
  it('fills nothing in while the run is queued', () => {
    const fixture = render(run('QUEUED'));
    expect(headlineOf(fixture)).toBe('Waiting for a turn');
    expect(ringOf(fixture)).toBe('tttttt');
  });

  it('claims no tap before the worker has reported one', () => {
    const fixture = render(run('RUNNING'));
    expect(headlineOf(fixture)).toBe('Opening the page');
    expect(ringOf(fixture)).toBe('tttttt');
  });

  it('starts with the practice tap', () => {
    const fixture = render(run('RUNNING', measuring(0)));
    expect(headlineOf(fixture)).toBe('Practice tap');
    expect(ringOf(fixture)).toBe('attttt');
  });

  it('does not count the practice tap in the number it shows', () => {
    // completed = 3 means the practice tap plus two real ones are done.
    const fixture = render(run('RUNNING', measuring(3)));
    expect(headlineOf(fixture)).toBe('Tap 3 of 5');
    expect(ringOf(fixture)).toBe('dddatt');
  });

  it('says so once every tap is done', () => {
    const fixture = render(run('RUNNING', measuring(6)));
    expect(headlineOf(fixture)).toBe('Adding it up');
    expect(ringOf(fixture)).toBe('dddddd');
  });

  it('handles a run configured without a practice tap', () => {
    const fixture = render(run('RUNNING', measuring(1, 3, 0), 3));
    expect(headlineOf(fixture)).toBe('Tap 2 of 3');
    expect(textOf(fixture)).not.toContain('practice');
  });

  it('gives each element a piece while it looks for the slowest', () => {
    const fixture = render(
      run('RUNNING', { phase: 'scanning', completed: 1, total: 4, warmups: 0 }, 5, {
        url: 'https://example.com/',
      }),
    );
    expect(headlineOf(fixture)).toBe('Checking 2 of 4');
    expect(ringOf(fixture)).toBe('datt');
    expect(textOf(fixture)).toContain('We tap each element once');
  });

  it('still has room for every piece at the most taps allowed', () => {
    const piece = render(run('RUNNING', measuring(0, 26), 25)).nativeElement.querySelector('.piece');
    expect(Number.parseFloat(piece.getAttribute('stroke-dasharray'))).toBeGreaterThan(0);
  });

  it('announces each step to screen readers', () => {
    const status = render(run('RUNNING', measuring(3))).nativeElement.querySelector('[role=status]');
    expect(status.textContent).toBe('Tap 3 of 5');
  });

  it('passes on what the worker says it is doing', () => {
    const note = '“Μενού” took 40 ms. Loading the page again for “Cart”.';
    expect(textOf(render(run('RUNNING', { ...measuring(1), note })))).toContain(note);
  });

  it('has something to say before the worker does', () => {
    expect(textOf(render(run('RUNNING')))).toContain('Starting the browser');
    expect(textOf(render(run('QUEUED')))).toContain('Waiting for one of them to finish');
  });

  it('announces a single-page app once a tap has proved it, with where it will look', () => {
    expect(textOf(render(run('RUNNING', measuring(1))))).not.toContain('single-page app');
    const text = textOf(
      render(run('RUNNING', { ...measuring(1), routes: ['/car/details', '/car/results'] })),
    );
    expect(text).toContain('This is a single-page app');
    expect(text).toContain('/car/details');
    expect(text).toContain('/car/results');
  });

  it('counts nothing while a scan is still searching the page', () => {
    const fixture = render(
      run(
        'RUNNING',
        { phase: 'scanning', completed: 0, total: 0, warmups: 0, note: 'Looking for things to tap.' },
        5,
        { url: 'https://example.com/' },
      ),
    );
    expect(headlineOf(fixture)).toBe('Opening the page');
    expect(ringOf(fixture)).toBe('tttttt');
    expect(textOf(fixture)).toContain('Looking for things to tap.');
  });

  it('names the page, and says how long this kind of run takes', () => {
    const text = (selector: string | null) =>
      textOf(render(run('RUNNING', null, 5, { url: 'https://www.example.com/shop/', selector })));
    expect(text(null)).toContain('example.com/shop');
    expect(text(null)).toContain('2 to 6 minutes');
    expect(text('#menu')).toContain('of about a minute');

    const oldPhone = { ...run('RUNNING', null, 5, { url: 'https://example.com/' }), throttling: 'old-phone-wifi' };
    expect(textOf(render(oldPhone))).toContain('5 to 12 minutes');
  });

  it('shows elapsed time counted from when the worker started', () => {
    expect(textOf(render(run('RUNNING', measuring(1))))).toMatch(/0:0[5-9] of about/);
  });

  it('falls back to the queued time when nothing has started yet', () => {
    expect(textOf(render(run('QUEUED')))).toMatch(/0:1[0-4] in the queue/);
  });
});
