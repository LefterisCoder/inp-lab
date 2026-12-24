import { ComponentFixture, TestBed } from '@angular/core/testing';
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

/** Which step shows the spinner, by name; null when none does. */
function activeStepName(fixture: ComponentFixture<MeasuringNow>): string | null {
  const items = [...fixture.nativeElement.querySelectorAll('.steps li')] as HTMLElement[];
  const active = items.find((li) => li.querySelector('.spinner') !== null);
  return active?.querySelector('.name')?.textContent?.trim() ?? null;
}

function doneStepNames(fixture: ComponentFixture<MeasuringNow>): string[] {
  return ([...fixture.nativeElement.querySelectorAll('.steps li')] as HTMLElement[])
    .filter((li) => li.querySelector('path[stroke-linejoin]') !== null)
    .map((li) => li.querySelector('.name')?.textContent?.trim() ?? '');
}

beforeEach(() => {
  TestBed.configureTestingModule({ imports: [MeasuringNow] });
});

describe('MeasuringNow checklist', () => {
  it('lists every stage of a run', () => {
    const names = ([...render(run('QUEUED')).nativeElement.querySelectorAll('.name')] as HTMLElement[])
      .map((node) => node.textContent?.trim());
    expect(names).toEqual([
      'Open Chromium',
      'Warm-up run',
      'Replay the interaction',
      'Build the report',
    ]);
  });

  it('starts nothing while the run is still queued', () => {
    const fixture = render(run('QUEUED'));
    expect(activeStepName(fixture)).toBeNull();
    expect(doneStepNames(fixture)).toEqual([]);
    expect(textOf(fixture)).toContain('Waiting for a worker');
  });

  it('shows the first step while the worker has not reported progress yet', () => {
    const fixture = render(run('RUNNING'));
    expect(activeStepName(fixture)).toBe('Open Chromium');
    expect(doneStepNames(fixture)).toEqual([]);
    // No repeat is claimed finished when we have not been told about any.
    expect(textOf(fixture)).toContain('progress appears at the first repeat');
  });

  it('moves to the warm-up once it begins', () => {
    const fixture = render(run('RUNNING', { phase: 'measuring', completed: 0, total: 6, warmups: 1 }));
    expect(activeStepName(fixture)).toBe('Warm-up run');
    expect(doneStepNames(fixture)).toEqual(['Open Chromium']);
  });

  it('moves to the replay step and counts measured repeats, not passes', () => {
    // completed = 3 means the warm-up plus two repeats are done.
    const fixture = render(run('RUNNING', { phase: 'measuring', completed: 3, total: 6, warmups: 1 }));
    expect(activeStepName(fixture)).toBe('Replay the interaction');
    expect(doneStepNames(fixture)).toEqual(['Open Chromium', 'Warm-up run']);
    expect(textOf(fixture)).toContain('Repeat 3 of 5');
  });

  it('fills one tick per finished repeat and marks the one in flight', () => {
    const fixture = render(run('RUNNING', { phase: 'measuring', completed: 3, total: 6, warmups: 1 }));
    const ticks = [...fixture.nativeElement.querySelectorAll('.tick')] as HTMLElement[];
    expect(ticks).toHaveLength(5);
    expect(ticks.filter((t) => t.classList.contains('done'))).toHaveLength(2);
    expect(ticks.filter((t) => t.classList.contains('active'))).toHaveLength(1);
    expect(ticks[2]?.classList.contains('active')).toBe(true);
  });

  it('reaches the report step once every pass is done', () => {
    const fixture = render(run('RUNNING', { phase: 'measuring', completed: 6, total: 6, warmups: 1 }));
    expect(activeStepName(fixture)).toBe('Build the report');
    expect(textOf(fixture)).toContain('5 of 5 done');
    expect([...fixture.nativeElement.querySelectorAll('.tick.done')]).toHaveLength(5);
  });

  it('announces the current step to screen readers', () => {
    const status = render(run('RUNNING', { phase: 'measuring', completed: 3, total: 6, warmups: 1 })).nativeElement
      .querySelector('[role="status"]') as HTMLElement;
    expect(status.textContent?.trim()).toBe('Repeat 3 of 5');
    expect(status.classList.contains('sr-only')).toBe(true);
  });

  it('handles a run configured without a warm-up', () => {
    const fixture = render(run('RUNNING', { phase: 'measuring', completed: 1, total: 3, warmups: 0 }, 3));
    expect(activeStepName(fixture)).toBe('Replay the interaction');
    expect(textOf(fixture)).toContain('Repeat 2 of 3');
    expect([...fixture.nativeElement.querySelectorAll('.tick')]).toHaveLength(3);
  });

  it('adds a scan step when the run has to find the element itself', () => {
    const fixture = render(
      run('RUNNING', { phase: 'scanning', completed: 1, total: 4, warmups: 0 }, 5, {
        url: 'https://example.com/',
        selector: null,
      }),
    );
    const names = ([...fixture.nativeElement.querySelectorAll('.name')] as HTMLElement[]).map(
      (node) => node.textContent?.trim(),
    );
    expect(names).toEqual([
      'Open Chromium',
      'Scan the page',
      'Warm-up run',
      'Replay the interaction',
      'Build the report',
    ]);
    expect(activeStepName(fixture)).toBe('Scan the page');
    expect(textOf(fixture)).toContain('Scanning the page: 1 of 4 elements');
  });

  it('has no scan step when an element was named', () => {
    const fixture = render(
      run('RUNNING', { phase: 'measuring', completed: 0, total: 6, warmups: 1 }, 5, {
        url: 'https://example.com/',
        selector: '#menu',
      }),
    );
    const names = ([...fixture.nativeElement.querySelectorAll('.name')] as HTMLElement[]).map(
      (node) => node.textContent?.trim(),
    );
    expect(names).not.toContain('Scan the page');
  });

  it('still counts repeats correctly once a scanned run starts measuring', () => {
    const fixture = render(
      run('RUNNING', { phase: 'measuring', completed: 3, total: 6, warmups: 1 }, 5, {
        url: 'https://example.com/',
        selector: null,
      }),
    );
    expect(activeStepName(fixture)).toBe('Replay the interaction');
    expect(textOf(fixture)).toContain('Repeat 3 of 5');
  });

  it('shows elapsed time counted from when the worker started', () => {
    expect(textOf(render(run('RUNNING', { phase: 'measuring', completed: 1, total: 6, warmups: 1 })))).toMatch(
      /0:0[5-9] elapsed/,
    );
  });

  it('falls back to the queued time when nothing has started yet', () => {
    expect(textOf(render(run('QUEUED')))).toMatch(/0:1[0-4] elapsed/);
  });
});
