import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, TitleStrategy } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../app.routes';
import { PageHead } from './page-head';
import { SITE_ORIGIN } from './site-origin';

let head: HTMLHeadElement;
const content = (selector: string) => head.querySelector(selector)?.getAttribute('content');
const canonical = () => head.querySelector('link[rel=canonical]')?.getAttribute('href');

async function open(address: string): Promise<void> {
  await TestBed.inject(Router).navigateByUrl(address);
}

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes.map(({ path, pathMatch, title, data }) => ({ path, pathMatch, title, data, children: [] }))),
      { provide: TitleStrategy, useExisting: PageHead },
      { provide: SITE_ORIGIN, useValue: 'https://inplab.example' },
    ],
  });
  head = TestBed.inject(DOCUMENT).head;
});

describe('PageHead', () => {
  it('describes a page, under one address whatever the link to it carried', async () => {
    await open('/inp?utm_source=somewhere#score');
    expect(document.title).toBe('What is INP? Interaction to Next Paint explained | INP Lab');
    expect(content('meta[name=description]')).toContain('Interaction to Next Paint');
    expect(content('meta[property="og:title"]')).toBe(document.title);
    expect(content('meta[property="og:url"]')).toBe('https://inplab.example/inp');
    expect(canonical()).toBe('https://inplab.example/inp');
  });

  it('follows from page to page without leaving a second set behind', async () => {
    await open('/inp');
    await open('/');
    expect(canonical()).toBe('https://inplab.example/');
    for (const tag of ['link[rel=canonical]', 'meta[name=description]', 'meta[property="og:title"]']) {
      expect(head.querySelectorAll(tag)).toHaveLength(1);
    }
  });

  it('never announces the address of a report', async () => {
    await open('/inp');
    await open('/runs/0b8f');
    expect(document.title).toBe('Test report | INP Lab');
    expect(canonical()).toBeUndefined();
    expect(content('meta[property="og:url"]')).toBeUndefined();
    expect(content('meta[name=description]')).toBeUndefined();
  });

  it('gives every page a title of its own, short enough to be shown whole', () => {
    const titles = routes.map((route) => route.title as string);
    expect(new Set(titles).size).toBe(routes.length);
    for (const title of titles) expect(title.length).toBeLessThanOrEqual(60);
  });
});
