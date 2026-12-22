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
  { path: '**', redirectTo: '' },
];
