import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Role } from './models';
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
