import { isPlatformBrowser } from '@angular/common';
import { DOCUMENT, inject, Injectable, PLATFORM_ID } from '@angular/core';
import { type ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/** GoatCounter's number for a browser that a program is driving. It leaves those out. */
const DRIVEN_BY_A_PROGRAM = '153';

/**
 * Counts visits with GoatCounter, by sending the few values it documents rather than running its
 * script. No cookies, and nothing at all unless the server names a counter in index.html.
 *
 * It sends the kind of page and never the address: whoever has a report's address can open it.
 */
@Injectable({ providedIn: 'root' })
export class VisitCounter {
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly inBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private referrer = '';
  private last = '';

  /** Counts this page and every one after it. */
  start(): void {
    if (!this.inBrowser) return;

    // Only a site that sent the visitor here, never one of our own pages: that can be a report.
    const { referrer, location } = this.document;
    this.referrer = referrer.startsWith(`${location.origin}/`) ? '' : referrer;

    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      // Later, because the title follows the navigation, and showing the page comes first.
      .subscribe(() => setTimeout(() => this.countPage()));
  }

  /** Counts something a visitor did. The name must not start with a slash. */
  event(name: string): void {
    this.send({ p: name, e: 'true' });
  }

  private countPage(): void {
    const page = kindOf(this.router.routerState.snapshot.root);
    // Jumping to another part of the same page is not another visit to it.
    if (page === this.last) return;
    this.last = page;
    this.send({ p: page, t: this.document.title, r: this.referrer });
    this.referrer = '';
  }

  private send(values: Record<string, string>): void {
    const counter = this.document.querySelector<HTMLMetaElement>('meta[name=visit-counter]')?.content;
    if (!counter?.startsWith('https://')) return;

    const { navigator, screen } = this.document.defaultView!;
    const query = new URLSearchParams({
      ...values,
      s: String(screen.width),
      b: navigator.webdriver ? DRIVEN_BY_A_PROGRAM : '0',
      // Keeps two visits from looking like one repeated request.
      rnd: Math.random().toString(36).slice(2, 7),
    });
    // Goes out in the background, also while the page is being left. Losing one is fine.
    navigator.sendBeacon?.(`${counter}?${query}`);
  }
}

/** The route's own pattern, such as /runs/:id. */
function kindOf(route: ActivatedRouteSnapshot): string {
  const path = route.routeConfig?.path;
  if (route.firstChild) return kindOf(route.firstChild);
  return path === '**' ? '/not-found' : `/${path ?? ''}`;
}
