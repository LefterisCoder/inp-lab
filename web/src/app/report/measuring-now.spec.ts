import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Run, RunProgress, RunStatus } from '../api/api.types';
import { MeasuringNow } from './measuring-now';

function run(status: RunStatus, progress: RunProgress | null = null, repeats = 5): Run {
  return {
    id: 'run-1',
    scenario: 'slow-menu',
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

beforeEach(() => {
  TestBed.configureTestingModule({ imports: [MeasuringNow] });
});

describe('MeasuringNow', () => {
  it('says it is waiting while the run is queued', () => {
    const text = textOf(render(run('QUEUED')));
    expect(text).toContain('Waiting for a worker');
    expect(text).toContain('one measurement at a time');
  });

  it('explains what is happening once a worker picks it up', () => {
    const text = textOf(render(run('RUNNING', { completed: 0, total: 6, warmups: 1 })));
    expect(text).toContain('Measuring now');
    expect(text).toContain('replaying the interaction 5 times');
  });

  it('shows no per-pass positions until the worker reports progress', () => {
    const fixture = render(run('RUNNING'));
    // Inventing a position would be worse than admitting we do not know one yet.
    expect(fixture.nativeElement.querySelectorAll('.passes li')).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.indeterminate')).not.toBeNull();
    expect(textOf(fixture)).toContain('Replaying the interaction');
  });

  it('lists the warm-up and every repeat once progress arrives', () => {
    const fixture = render(run('RUNNING', { completed: 0, total: 6, warmups: 1 }));
    const labels = [...fixture.nativeElement.querySelectorAll('.pass-label span:first-child')].map(
      (node) => (node as HTMLElement).textContent,
    );
    expect(labels).toEqual(['Warm-up', 'Repeat 1', 'Repeat 2', 'Repeat 3', 'Repeat 4', 'Repeat 5']);
  });

  it('marks finished passes done, the current one running, and the rest waiting', () => {
    const fixture = render(run('RUNNING', { completed: 3, total: 6, warmups: 1 }));
    const states = [...fixture.nativeElement.querySelectorAll('.pass-state')].map(
      (node) => (node as HTMLElement).textContent,
    );
    // The warm-up is finished but deliberately thrown away, so it is not "Done".
    expect(states).toEqual(['Discarded', 'Done', 'Done', 'Running', 'Waiting', 'Waiting']);
  });

  it('counts the status line in measured repeats, not raw passes', () => {
    // completed = 3 means the warm-up plus two repeats are done, so repeat 3 is running.
    expect(textOf(render(run('RUNNING', { completed: 3, total: 6, warmups: 1 })))).toContain(
      'Repeat 3 of 5',
    );
  });

  it('calls the first pass a warm-up rather than a repeat', () => {
    expect(textOf(render(run('RUNNING', { completed: 0, total: 6, warmups: 1 })))).toContain(
      'Warm-up run',
    );
  });

  it('says it is collecting the report once every pass is done', () => {
    expect(textOf(render(run('RUNNING', { completed: 6, total: 6, warmups: 1 })))).toContain(
      'Collecting the report',
    );
  });

  it('shows elapsed time counted from when the worker started', () => {
    expect(textOf(render(run('RUNNING', { completed: 1, total: 6, warmups: 1 })))).toMatch(
      /0:0[5-9] elapsed/,
    );
  });

  it('falls back to the queued time when nothing has started yet', () => {
    expect(textOf(render(run('QUEUED')))).toMatch(/0:1[0-4] elapsed/);
  });

  it('handles a run configured with no warm-up at all', () => {
    const fixture = render(run('RUNNING', { completed: 0, total: 3, warmups: 0 }, 3));
    const labels = [...fixture.nativeElement.querySelectorAll('.pass-label span:first-child')].map(
      (node) => (node as HTMLElement).textContent,
    );
    expect(labels).toEqual(['Repeat 1', 'Repeat 2', 'Repeat 3']);
    expect(textOf(fixture)).toContain('Repeat 1 of 3');
  });
});
