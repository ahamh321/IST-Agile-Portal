import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';
import { Role } from './models';
import { Permission } from './permissions';
import { Session } from './session';
import { TaskStore } from './task-store';
import { MANAGING_ROLES, canEdit } from './task-workflow';

/** Where each role starts after signing in: Managers and the Admin on the dashboard, others on tasks. */
export function homeUrl(role: Role): string {
  return MANAGING_ROLES.includes(role) ? '/admin' : '/tasks';
}

/** Sends visitors who haven't signed in to the sign-in page. */
export const authGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(Session).currentUser() ? true : router.createUrlTree(['/login']);
};

/** Only lets the given roles in; everyone else goes back to the tasks list. */
export function roleGuard(...roles: Role[]): CanActivateFn {
  return () => {
    const router = inject(Router);
    const user = inject(Session).currentUser();
    return user && roles.includes(user.role) ? true : router.createUrlTree(['/tasks']);
  };
}

/** The edit page is only for people allowed to edit that task right now. */
export const canEditTaskGuard: CanActivateFn = (route) => {
  const router = inject(Router);
  const user = inject(Session).currentUser();
  const id = route.paramMap.get('id');
  const task = id ? inject(TaskStore).task(id) : undefined;
  if (task && user && canEdit(task, user)) return true;
  return router.createUrlTree(task ? ['/tasks', task.id] : ['/tasks']);
};

/**
 * Only lets in people whose role has `permission` (see permissions.ts); everyone else goes to
 * the tasks list. The store is loaded before the first page, so the matrix is known here.
 */
export function permissionGuard(permission: Permission): CanActivateFn {
  return () => {
    const router = inject(Router);
    return inject(TaskStore).can(permission) ? true : router.createUrlTree(['/tasks']);
  };
}

/** Where people with a temporary password choose their own. */
export const CHANGE_PASSWORD_URL = '/account/password';

/**
 * Someone still on a temporary password (a new account, or after an Admin's reset) is sent to
 * choose their own before they can use anything else.
 */
export const passwordChosenGuard: CanActivateChildFn = (_route, state) => {
  const user = inject(Session).currentUser();
  if (!user?.mustChangePassword || state.url === CHANGE_PASSWORD_URL) return true;
  return inject(Router).createUrlTree([CHANGE_PASSWORD_URL]);
};
