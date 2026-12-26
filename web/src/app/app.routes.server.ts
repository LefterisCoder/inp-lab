import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // Reports are rendered on the server so a shared link shows the measurement
  // immediately, without waiting for JavaScript.
  { path: 'runs/:id', renderMode: RenderMode.Server },
  // Whose runs to list only the visitor's browser can say.
  { path: 'runs', renderMode: RenderMode.Client },
  // Nothing on it depends on the request, so it is rendered once, at build time.
  { path: 'inp', renderMode: RenderMode.Prerender },
  // The form has nothing to render ahead of time and needs a live catalog, so it is
  // rendered in the browser. Prerendering it would need an API at build time.
  { path: '**', renderMode: RenderMode.Client },
];
