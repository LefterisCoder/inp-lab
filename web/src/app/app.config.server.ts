import { mergeApplicationConfig, ApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { API_BASE_URL } from './api/api-base-url';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { SITE_ORIGIN, SITE_ORIGIN_MARKER } from './head/site-origin';

/**
 * During server-side rendering there is no page origin to resolve `/api/...` against, so
 * the renderer talks to the API directly over the Compose network.
 */
const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    {
      provide: API_BASE_URL,
      useValue: process.env['API_ORIGIN'] ?? 'http://api:8080',
    },
    { provide: SITE_ORIGIN, useValue: SITE_ORIGIN_MARKER },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
