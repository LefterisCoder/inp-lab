import { DOCUMENT, inject, InjectionToken } from '@angular/core';

/**
 * Stands for the site's address in HTML made at build time, when nobody knows it yet.
 * server.ts puts the real one in its place.
 */
export const SITE_ORIGIN_MARKER = 'https://site-origin.invalid';

/** Where this site lives, such as https://inplab.example, without a slash at the end. */
export const SITE_ORIGIN = new InjectionToken<string>('SITE_ORIGIN', {
  providedIn: 'root',
  factory: () => inject(DOCUMENT).location.origin,
});
