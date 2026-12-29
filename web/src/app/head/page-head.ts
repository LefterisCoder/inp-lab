import { DOCUMENT, inject, Injectable } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { type ActivatedRouteSnapshot, type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { SITE_ORIGIN } from './site-origin';

/** What a route can say about itself in its `data`. */
export interface PageData {
  /** The sentence or two a search result shows below the title. */
  description?: string;
  /** Listed in the sitemap: a page worth finding through a search engine. */
  findable?: boolean;
}

/**
 * Keeps the title, the description and what a shared link shows in step with the page. Only a
 * page with a description gets a preferred address: a report belongs to whoever has its link.
 */
@Injectable({ providedIn: 'root' })
export class PageHead extends TitleStrategy {
  private readonly document = inject(DOCUMENT);
  private readonly meta = inject(Meta);
  private readonly origin = inject(SITE_ORIGIN);

  override updateTitle(state: RouterStateSnapshot): void {
    const title = `${this.buildTitle(state) ?? 'Slow taps, explained'} | INP Lab`;
    const { description } = innermost(state.root).data as PageData;
    const address = description && this.origin + state.url.split(/[?#]/)[0];

    this.document.title = title;
    this.meta.updateTag({ property: 'og:title', content: title });
    this.setOrRemove('name', 'description', description);
    this.setOrRemove('property', 'og:description', description);
    this.setOrRemove('property', 'og:url', address);

    let canonical = this.document.head.querySelector('link[rel=canonical]');
    if (!address) {
      canonical?.remove();
      return;
    }
    if (!canonical) {
      canonical = this.document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      // Not append(): the server's document does not have it.
      this.document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', address);
  }

  private setOrRemove(attribute: 'name' | 'property', name: string, content?: string): void {
    if (content) this.meta.updateTag({ [attribute]: name, content });
    else this.meta.removeTag(`${attribute}="${name}"`);
  }
}

function innermost(route: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  return route.firstChild ? innermost(route.firstChild) : route;
}
