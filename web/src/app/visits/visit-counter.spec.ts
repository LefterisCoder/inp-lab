import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisitCounter } from './visit-counter';

const COUNTER = 'https://someone.goatcounter.com/count';
const beacon = vi.fn((_url: string) => true);
let tag: HTMLMetaElement;

const sent = () => beacon.mock.calls.map(([url]) => new URL(url));
const pages = () => sent().map((url) => url.searchParams.get('p'));

async function open(address: string): Promise<void> {
  await TestBed.inject(Router).navigateByUrl(address);
  await new Promise((done) => setTimeout(done));
}

beforeEach(() => {
  beacon.mockClear();
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  tag = document.createElement('meta');
  tag.name = 'visit-counter';
  tag.content = COUNTER;
  document.head.append(tag);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: '', pathMatch: 'full', children: [] },
        { path: 'inp', children: [] },
        { path: 'runs/:id', children: [] },
        { path: '**', children: [] },
      ]),
    ],
  });
});

afterEach(() => {
  tag.remove();
  vi.restoreAllMocks();
});

describe('VisitCounter', () => {
  it('counts each page once, and says which site sent the visitor only the first time', async () => {
    vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://news.example/post');
    TestBed.inject(VisitCounter).start();
    await open('/');
    await open('/inp');
    await open('/inp#score');
    expect(pages()).toEqual(['/', '/inp']);
    expect(sent()[0]?.href.startsWith(`${COUNTER}?`)).toBe(true);
    expect(sent().map((url) => url.searchParams.get('r'))).toEqual(['https://news.example/post', '']);
  });

  it('never passes on the address of a report', async () => {
    vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${location.origin}/runs/secret-id`);
    TestBed.inject(VisitCounter).start();
    await open('/runs/secret-id');
    await open('/secret-typo');
    expect(pages()).toEqual(['/runs/:id', '/not-found']);
    expect(beacon.mock.calls.join()).not.toContain('secret');
  });

  it('counts what a visitor did as an event', () => {
    TestBed.inject(VisitCounter).event('test-started-page');
    expect(sent()[0]?.searchParams.get('p')).toBe('test-started-page');
    expect(sent()[0]?.searchParams.get('e')).toBe('true');
  });

  it('sends nothing when the server names no counter, or index.html was served as it is', async () => {
    TestBed.inject(VisitCounter).start();
    for (const none of ['', 'VISIT_COUNTER']) {
      tag.content = none;
      await open(none ? '/' : '/inp');
      TestBed.inject(VisitCounter).event('test-started-page');
    }
    expect(beacon).not.toHaveBeenCalled();
  });
});
