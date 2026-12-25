import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./pages/submit/submit-page').then((m) => m.SubmitPage),
    title: 'INP Lab — measure an interaction',
  },
  {
    path: 'runs',
    pathMatch: 'full',
    loadComponent: () => import('./pages/runs/runs-page').then((m) => m.RunsPage),
    title: 'INP Lab — recent runs',
  },
  {
    path: 'runs/:id',
    loadComponent: () => import('./pages/run/run-page').then((m) => m.RunPage),
    title: 'INP Lab — report',
  },
  {
    path: 'inp',
    loadComponent: () => import('./pages/inp/inp-page').then((m) => m.InpPage),
    title: 'INP Lab — what INP is and how to improve it',
  },
  { path: '**', redirectTo: '' },
];
