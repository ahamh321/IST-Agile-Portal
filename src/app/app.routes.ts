import { Routes } from '@angular/router';
import { authGuard, canEditTaskGuard, roleGuard } from './core/auth-guards';
import { TranslationKey } from './core/i18n/translations-en';
import { MANAGING_ROLES } from './core/task-workflow';

/** The browser tab title is a translation key, filled in by TranslatedTitleStrategy. */
const titled = (titleKey: TranslationKey) => ({ titleKey });

export const routes: Routes = [
  {
    path: 'login',
    data: titled('titles.signIn'),
    loadComponent: () => import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'tasks' },
      {
        path: 'admin',
        data: titled('titles.dashboard'),
        canActivate: [roleGuard(...MANAGING_ROLES)],
        loadComponent: () => import('./features/admin/dashboard-page').then((m) => m.DashboardPage),
      },
      {
        path: 'master-data',
        canActivate: [roleGuard(...MANAGING_ROLES)],
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'people' },
          {
            path: ':section',
            data: titled('titles.masterData'),
            loadComponent: () =>
              import('./features/master-data/master-data-page').then((m) => m.MasterDataPage),
          },
        ],
      },
      {
        path: 'tracking',
        data: titled('titles.tracking'),
        canActivate: [roleGuard(...MANAGING_ROLES, 'engineer')],
        loadComponent: () =>
          import('./features/tracking/tracking-page').then((m) => m.TrackingPage),
      },
      {
        path: 'projects',
        data: titled('titles.projects'),
        canActivate: [roleGuard(...MANAGING_ROLES)],
        loadComponent: () =>
          import('./features/projects/projects-page').then((m) => m.ProjectsPage),
      },
      {
        path: 'tasks',
        data: titled('titles.tasks'),
        loadComponent: () => import('./features/tasks/tasks-page').then((m) => m.TasksPage),
      },
      {
        path: 'tasks/new',
        data: titled('titles.newTask'),
        canActivate: [roleGuard('tech-support', ...MANAGING_ROLES)],
        loadComponent: () => import('./features/tasks/task-form-page').then((m) => m.TaskFormPage),
      },
      {
        path: 'tasks/:id',
        data: titled('titles.task'),
        loadComponent: () =>
          import('./features/tasks/task-details-page').then((m) => m.TaskDetailsPage),
      },
      {
        path: 'tasks/:id/edit',
        data: titled('titles.editTask'),
        canActivate: [canEditTaskGuard],
        loadComponent: () => import('./features/tasks/task-form-page').then((m) => m.TaskFormPage),
      },
    ],
  },
  { path: '**', redirectTo: 'tasks' },
];
