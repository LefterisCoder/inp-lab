import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_URL } from './api-base-url';
import type { Run } from './api.types';
import { RunStream } from './run-stream';

/** Stands in for the browser's EventSource so events can be dispatched by hand. */
class FakeEventSource {
  static last: FakeEventSource | undefined;

  readonly listeners = new Map<string, ((event: Event) => void)[]>();
  closed = false;

  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, data?: unknown): void {
    const event = data === undefined ? new Event(type) : ({ data: JSON.stringify(data) } as MessageEvent);
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event as Event);
    }
  }
}

function run(status: Run['status']): Run {
  return {
    id: 'run-1',
    scenario: 'slow-menu',
    url: null,
    selector: null,
    throttling: 'mobile-slow-4g',
    repeats: 3,
    status,
    report: null,
    error: null,
    createdAt: '2026-12-22T20:00:00Z',
    startedAt: null,
    finishedAt: null,
    progress: null,
  };
}

function streamIn(platform: 'browser' | 'server'): RunStream {
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: platform },
      { provide: API_BASE_URL, useValue: '' },
    ],
  });
  return TestBed.inject(RunStream);
}

afterEach(() => {
  FakeEventSource.last = undefined;
  TestBed.resetTestingModule();
});

describe('RunStream', () => {
  it('does not open a connection during server-side rendering', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const stop = streamIn('server').connect('run-1', () => undefined);

    // A server render must finish rather than wait on a socket.
    expect(FakeEventSource.last).toBeUndefined();
    expect(stop).toBeTypeOf('function');
    vi.unstubAllGlobals();
  });

  it('reports each status snapshot it receives', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const seen: Run[] = [];
    streamIn('browser').connect('run-1', (snapshot) => seen.push(snapshot));

    FakeEventSource.last?.emit('status', run('QUEUED'));
    FakeEventSource.last?.emit('status', run('RUNNING'));

    expect(seen.map((snapshot) => snapshot.status)).toEqual(['QUEUED', 'RUNNING']);
    expect(FakeEventSource.last?.url).toBe('/api/runs/run-1/events');
    vi.unstubAllGlobals();
  });

  it('closes itself once the run is terminal, so it does not reconnect to a finished run', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    streamIn('browser').connect('run-1', () => undefined);

    FakeEventSource.last?.emit('status', run('COMPLETED'));

    expect(FakeEventSource.last?.closed).toBe(true);
    vi.unstubAllGlobals();
  });

  it('asks the page to re-read the run when the socket drops', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const dropped = vi.fn();
    streamIn('browser').connect('run-1', () => undefined, dropped);

    FakeEventSource.last?.emit('error');

    expect(dropped).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('survives a malformed frame rather than tearing the page down', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const seen: Run[] = [];
    streamIn('browser').connect('run-1', (snapshot) => seen.push(snapshot));

    for (const listener of FakeEventSource.last?.listeners.get('status') ?? []) {
      listener({ data: 'not json' } as MessageEvent as Event);
    }

    expect(seen).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('stops the stream when the teardown is called', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const stop = streamIn('browser').connect('run-1', () => undefined);

    stop();

    expect(FakeEventSource.last?.closed).toBe(true);
    vi.unstubAllGlobals();
  });
});
