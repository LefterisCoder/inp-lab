import { provideHttpClient, withFetch } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientHydration } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // withComponentInputBinding lets a route param arrive as a component input signal.
    provideRouter(routes, withComponentInputBinding()),
    provideClientHydration(),
    // withFetch so server-side rendering uses fetch rather than XHR.
    provideHttpClient(withFetch()),
  ],
};
