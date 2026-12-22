import { InjectionToken } from '@angular/core';

/**
 * Where the API lives. In the browser it is the same origin, so requests go to `/api/...`
 * and are handled by the dev-server proxy or by nginx in production. During server-side
 * rendering there is no origin, so the server config overrides this with the API's
 * address on the Compose network.
 */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => '',
});
