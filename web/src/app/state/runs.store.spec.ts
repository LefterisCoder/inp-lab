import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Run } from '../api/api.types';
import { RunStream } from '../api/run-stream';
import { reportWith } from '../report/report.fixtures';
import { RunsStore } from './runs.store';

const run = (overrides: Partial<Run> = {}): Run => ({
  id: 'run-1',
  scenario: 'slow-menu',
  url: null,
  selector: null,
  throttling: 'mobile-slow-4g',
  repeats: 3,
  status: 'RUNNING',
  report: null,
  error: null,
  createdAt: '2026-12-22T20:00:00Z',
  startedAt: null,
  finishedAt: null,
  progress: null,
  ...overrides,
});

const row = (id: string) => ({
  id,
  scenario: 'slow-menu',
  url: null,
  label: 'slow-menu',
  throttling: 'mobile-slow-4g',
  repeats: 3,
  status: 'RUNNING',
  medianLatencyMs: null,
  createdAt: '2026-12-22T20:00:00Z',
  finishedAt: null,
  mine: true,
});

/** Stands in for the live stream: remembers what is open and lets the test send snapshots. */
class FakeStream {
  readonly open = new Map<string, (run: Run) => void>();
  connect(id: string, onSnapshot: (run: Run) => void): () => void {
    this.open.set(id, onSnapshot);
    return () => this.open.delete(id);
  }
}

let store: RunsStore;
let http: HttpTestingController;
let stream: FakeStream;

const settle = () => TestBed.inject(ApplicationRef).whenStable();
const answer = async (path: string, body: unknown) => {
  TestBed.tick();
  http.expectOne((request) => request.url.endsWith(path)).flush(body as object);
  await settle();
};

beforeEach(() => {
  sessionStorage.clear();
  stream = new FakeStream();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: RunStream, useValue: stream },
    ],
  });
  http = TestBed.inject(HttpTestingController);
  store = TestBed.inject(RunsStore);
});

describe('RunsStore', () => {
  it('asks for nothing until a page wants something', () => {
    TestBed.tick();
    http.verify();
  });

  it('keeps the list in step with the run being watched', async () => {
    store.open('run-1');
    await answer('/api/runs/run-1', run());
    store.openRecent();
    await answer('/api/runs?limit=20', [row('run-1'), row('run-2')]);

    stream.open.get('run-1')?.(run({ status: 'COMPLETED', report: reportWith() }));
    await settle();

    expect(store.run.value()?.status).toBe('COMPLETED');
    expect(store.recent.value()?.map((each) => [each.status, each.medianLatencyMs])).toEqual([
      ['COMPLETED', 208],
      ['RUNNING', null],
    ]);
    // Nothing more will come, so the stream is let go.
    expect(stream.open.size).toBe(0);
  });

  it('keeps a run where it was when it is opened again', async () => {
    store.open('run-1');
    await answer('/api/runs/run-1', run());
    const progress = { phase: 'measuring', completed: 2, total: 6, warmups: 1 } as const;
    stream.open.get('run-1')?.(run({ progress }));

    store.open('run-1');
    TestBed.tick();
    http.verify();
    expect(store.run.value()?.progress).toEqual(progress);
  });

  it('lets go of the old stream when another run is opened', async () => {
    store.open('run-1');
    await answer('/api/runs/run-1', run());
    store.open('run-2');
    await answer('/api/runs/run-2', run({ id: 'run-2' }));
    expect([...stream.open.keys()]).toEqual(['run-2']);
  });

  it('shows the old list while it refreshes', async () => {
    store.openRecent();
    await answer('/api/runs?limit=20', [row('run-1')]);
    store.openRecent();
    TestBed.tick();
    expect(store.recent.value()).toHaveLength(1);
    await answer('/api/runs?limit=20', [row('run-2'), row('run-1')]);
    expect(store.recent.value()).toHaveLength(2);
  });

  it('keeps watching a test of one\'s own while another run is open', async () => {
    store.follow(run({ id: 'mine' }));
    store.open('run-2');
    await answer('/api/runs/run-2', run({ id: 'run-2' }));
    expect([...stream.open.keys()].sort()).toEqual(['mine', 'run-2']);

    stream.open.get('mine')?.(run({ id: 'mine', status: 'COMPLETED', report: reportWith() }));
    await settle();
    expect(store.mine()?.status).toBe('COMPLETED');
    expect(store.run.value()?.id).toBe('run-2');
    expect([...stream.open.keys()]).toEqual(['run-2']);
  });

  it('opens one stream, not two, for a test of one\'s own that is on screen', async () => {
    store.follow(run());
    store.open('run-1');
    await answer('/api/runs/run-1', run());
    expect([...stream.open.keys()]).toEqual(['run-1']);

    const progress = { phase: 'measuring', completed: 2, total: 6, warmups: 1 } as const;
    stream.open.get('run-1')?.(run({ progress }));
    await settle();
    expect(store.mine()?.progress).toEqual(progress);
  });

  it('shows a stop everywhere at once, and lets go of the stream', async () => {
    store.open('run-1');
    await answer('/api/runs/run-1', run({ mine: true }));
    store.openRecent();
    await answer('/api/runs?limit=20', [row('run-1')]);

    store.stop('run-1').subscribe();
    await answer('/api/runs/run-1/stop', run({ status: 'STOPPED', mine: true }));
    expect(store.run.value()?.status).toBe('STOPPED');
    expect(store.recent.value()?.[0]?.status).toBe('STOPPED');
    expect(stream.open.size).toBe(0);
  });

  it('remembers whose run it is through live updates, which do not say', async () => {
    store.open('run-1');
    await answer('/api/runs/run-1', run({ mine: true }));
    stream.open.get('run-1')?.(run({ mine: null }));
    expect(store.run.value()?.mine).toBe(true);
  });
});
