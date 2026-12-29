import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // The same for everyone, so these are rendered once, at build time. The form on the first
  // one asks the API for its choices later, in the browser.
  { path: '', renderMode: RenderMode.Prerender },
  { path: 'inp', renderMode: RenderMode.Prerender },
  { path: 'fix-inp', renderMode: RenderMode.Prerender },
  { path: 'privacy', renderMode: RenderMode.Prerender },
  // Reports are rendered on the server so a shared link shows the measurement
  // immediately, without waiting for JavaScript.
  { path: 'runs/:id', renderMode: RenderMode.Server },
  // Whose runs to list only the visitor's browser can say.
  { path: 'runs', renderMode: RenderMode.Client },
  // Said with the right status, or a search engine would keep the address.
  { path: '**', renderMode: RenderMode.Server, status: 404 },
];
