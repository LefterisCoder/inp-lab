import { Routes } from '@angular/router';
import type { PageData } from './head/page-head';

/** PageHead adds the name of the site to every title. */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./pages/submit/submit-page').then((m) => m.SubmitPage),
    title: 'INP test: find the slowest tap on your page',
    data: {
      description:
        'Free test for pages with a bad INP. We tap your page in a slowed-down phone browser, find the slowest element and show the code that makes it slow.',
      findable: true,
    } satisfies PageData,
  },
  {
    path: 'runs',
    pathMatch: 'full',
    loadComponent: () => import('./pages/runs/runs-page').then((m) => m.RunsPage),
    title: 'Recent runs',
  },
  {
    path: 'runs/:id',
    loadComponent: () => import('./pages/run/run-page').then((m) => m.RunPage),
    title: 'Test report',
  },
  {
    path: 'inp',
    loadComponent: () => import('./pages/inp/inp-page').then((m) => m.InpPage),
    title: 'What is INP? Interaction to Next Paint explained',
    data: {
      description:
        'What Interaction to Next Paint (INP) measures, what a good score is, how to find yours and what to do about it. In plain words, with pictures.',
      findable: true,
    } satisfies PageData,
  },
  {
    path: 'fix-inp',
    loadComponent: () => import('./pages/fix/fix-page').then((m) => m.FixPage),
    title: 'How to fix a bad INP, step by step',
    data: {
      description:
        'Fix a poor INP score in five steps: find the slow tap, see which part takes long, and apply the right fix. With code for menus, search boxes, long lists and third-party scripts.',
      findable: true,
    } satisfies PageData,
  },
  {
    path: 'privacy',
    loadComponent: () => import('./pages/privacy/privacy-page').then((m) => m.PrivacyPage),
    title: 'Privacy',
    data: { description: 'What INP Lab stores about you and the pages you test, and for how long.' } satisfies PageData,
  },
  {
    path: '**',
    loadComponent: () => import('./pages/not-found/not-found-page').then((m) => m.NotFoundPage),
    title: 'Page not found',
  },
];
