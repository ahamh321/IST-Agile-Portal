import { Routes } from '@angular/router';
import {
  authGuard,
  canEditTaskGuard,
  passwordChosenGuard,
  permissionGuard,
  taskCreatorGuard,
} from './core/auth-guards';
import { TranslationKey } from './core/i18n/translations-en';
import { unsavedChangesGuard } from './core/unsaved-changes';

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
    // Someone with a temporary password chooses their own before anything else.
    canActivateChild: [passwordChosenGuard],
    loadComponent: () => import('./layout/shell/shell').then((m) => m.Shell),
    children: [
      {
        path: 'account',
        data: titled('titles.profile'),
        loadComponent: () => import('./features/account/profile-page').then((m) => m.ProfilePage),
      },
      {
        path: 'account/password',
        data: titled('titles.changePassword'),
        loadComponent: () =>
          import('./features/account/change-password-page').then((m) => m.ChangePasswordPage),
      },
      {
        path: 'sprints',
        canActivate: [permissionGuard('sprints.view')],
        data: titled('titles.sprints'),
        loadComponent: () => import('./features/sprints/sprints-page').then((m) => m.SprintsPage),
      },
      { path: '', pathMatch: 'full', redirectTo: 'tasks' },
      {
        path: 'admin',
        data: titled('titles.dashboard'),
        canActivate: [permissionGuard('dashboard.view')],
        loadComponent: () => import('./features/admin/dashboard-page').then((m) => m.DashboardPage),
      },
      {
        path: 'calendar',
        canActivate: [permissionGuard('calendar.view')],
        data: titled('titles.calendar'),
        loadComponent: () =>
          import('./features/calendar/calendar-page').then((m) => m.CalendarPage),
      },
      {
        path: 'master-data',
        canActivate: [permissionGuard('masterData.manage')],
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
        canActivate: [permissionGuard('tracking.view')],
        loadComponent: () =>
          import('./features/tracking/tracking-page').then((m) => m.TrackingPage),
      },
      {
        path: 'projects',
        data: titled('titles.projects'),
        canActivate: [permissionGuard('projects.view')],
        loadComponent: () =>
          import('./features/projects/projects-page').then((m) => m.ProjectsPage),
      },
      {
        path: 'projects/:id',
        data: titled('titles.projectDetails'),
        loadComponent: () =>
          import('./features/projects/project-details-page').then((m) => m.ProjectDetailsPage),
      },
      // Everything about a person, main client or product. Anyone signed in may open them: the
      // tasks they list are only the ones the viewer can see.
      {
        path: 'people/:id',
        data: titled('titles.person'),
        loadComponent: () => import('./features/people/person-page').then((m) => m.PersonPage),
      },
      {
        path: 'clients/:id',
        data: titled('titles.client'),
        loadComponent: () => import('./features/clients/client-page').then((m) => m.ClientPage),
      },
      {
        path: 'products/:id',
        data: titled('titles.product'),
        loadComponent: () => import('./features/products/product-page').then((m) => m.ProductPage),
      },
      {
        path: 'sops',
        canActivate: [permissionGuard('sops.view')],
        data: titled('titles.sops'),
        loadComponent: () => import('./features/sops/sops-page').then((m) => m.SopsPage),
      },
      {
        path: 'requirements',
        canActivate: [permissionGuard('requirements.view')],
        data: titled('titles.requirements'),
        loadComponent: () =>
          import('./features/requirements/requirements-page').then((m) => m.RequirementsPage),
      },
      {
        path: 'daily-updates',
        data: titled('titles.dailyUpdates'),
        loadComponent: () =>
          import('./features/daily-updates/daily-updates-page').then((m) => m.DailyUpdatesPage),
      },
      {
        path: 'tasks',
        data: titled('titles.tasks'),
        loadComponent: () => import('./features/tasks/tasks-page').then((m) => m.TasksPage),
      },
      {
        path: 'tasks/new',
        data: titled('titles.newTask'),
        canActivate: [taskCreatorGuard],
        canDeactivate: [unsavedChangesGuard],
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
        canDeactivate: [unsavedChangesGuard],
        loadComponent: () => import('./features/tasks/task-form-page').then((m) => m.TaskFormPage),
      },
    ],
  },
  { path: '**', redirectTo: 'tasks' },
];
