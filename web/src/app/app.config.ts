import { provideHttpClient, withFetch } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientHydration } from '@angular/platform-browser';
import {
  provideRouter,
  TitleStrategy,
  withComponentInputBinding,
  withInMemoryScrolling,
} from '@angular/router';
import { routes } from './app.routes';
import { PageHead } from './head/page-head';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // withComponentInputBinding lets a route param arrive as a component input signal.
    provideRouter(
      routes,
      withComponentInputBinding(),
      // A new page starts at its top, or at the part its link names.
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
    ),
    { provide: TitleStrategy, useExisting: PageHead },
    provideClientHydration(),
    // withFetch so server-side rendering uses fetch rather than XHR.
    provideHttpClient(withFetch()),
  ],
};
