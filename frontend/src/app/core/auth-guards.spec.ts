import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  Router,
  RouterStateSnapshot,
  UrlTree,
  convertToParamMap,
} from '@angular/router';
import { loadFreshDemoData, provideDemoData, signInAndLoad } from '../testing/demo-data';
import {
  CHANGE_PASSWORD_URL,
  authGuard,
  canEditTaskGuard,
  homeUrl,
  passwordChosenGuard,
  permissionGuard,
  taskCreatorGuard,
} from './auth-guards';
import { defaultRolePermissions, permissionsOf } from './permissions';
import { Session } from './session';

const route = (id?: string) =>
  ({ paramMap: convertToParamMap(id ? { id } : {}) }) as ActivatedRouteSnapshot;
const state = (url: string) => ({ url }) as RouterStateSnapshot;

/** Where a guard result sends the visitor: true to let them in, else the redirect URL. */
function outcome(result: unknown): true | string {
  if (result === true) return true;
  expect(result).toBeInstanceOf(UrlTree);
  return TestBed.inject(Router).serializeUrl(result as UrlTree);
}

const run = (guard: () => unknown) => outcome(TestBed.runInInjectionContext(guard));

describe('auth guards', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: provideDemoData() });
    await loadFreshDemoData();
  });

  it('homeUrl starts Managers and the Admin on the dashboard, others on tasks', () => {
    const as = (role: string) => ({
      active: true,
      permissions: permissionsOf(role, defaultRolePermissions()),
    });
    expect(homeUrl(as('manager'))).toBe('/admin');
    expect(homeUrl(as('admin'))).toBe('/admin');
    expect(homeUrl(as('engineer'))).toBe('/tasks');
    expect(homeUrl(as('tech-support'))).toBe('/tasks');
    // A role the Admin added with the dashboard starts there too.
    expect(homeUrl({ active: true, permissions: ['dashboard.view'] })).toBe('/admin');
  });

  it('authGuard sends visitors who are signed out to the sign-in page', async () => {
    expect(run(() => authGuard(route(), state('/tasks')))).toBe('/login');
    await signInAndLoad('u-karim');
    expect(run(() => authGuard(route(), state('/tasks')))).toBe(true);
  });

  it('taskCreatorGuard lets in only people who create tasks', async () => {
    const guard = taskCreatorGuard;
    expect(run(() => guard(route(), state('/tasks/new')))).toBe('/tasks'); // signed out
    await signInAndLoad('u-karim');
    expect(run(() => guard(route(), state('/tasks/new')))).toBe('/tasks');
    await signInAndLoad('u-blal');
    expect(run(() => guard(route(), state('/tasks/new')))).toBe(true);
  });

  it("permissionGuard follows the role's permissions", async () => {
    const dashboard = permissionGuard('dashboard.view');
    const tracking = permissionGuard('tracking.view');

    await signInAndLoad('u-karim'); // engineer
    expect(run(() => dashboard(route(), state('/admin')))).toBe('/tasks');
    expect(run(() => tracking(route(), state('/tracking')))).toBe(true);

    await signInAndLoad('u-islam'); // manager
    expect(run(() => dashboard(route(), state('/admin')))).toBe(true);
  });

  it('canEditTaskGuard lets in only people who may edit that task', async () => {
    const store = await signInAndLoad('u-islam');
    const task = store.tasks().find((candidate) => candidate.status === 'pending-approval')!;
    expect(run(() => canEditTaskGuard(route(task.id), state(`/tasks/${task.id}/edit`)))).toBe(true);

    // A done task is read-only: back to its page.
    const done = store.tasks().find((candidate) => candidate.status === 'done')!;
    expect(run(() => canEditTaskGuard(route(done.id), state(`/tasks/${done.id}/edit`)))).toBe(
      `/tasks/${done.id}`,
    );

    // A task that doesn't exist: back to the list.
    expect(run(() => canEditTaskGuard(route('IST-9999'), state('/tasks/IST-9999/edit')))).toBe(
      '/tasks',
    );
  });

  it('canEditTaskGuard keeps engineers out of editing', async () => {
    const store = await signInAndLoad('u-karim');
    const task = store.tasks().find((candidate) => candidate.assigneeIds.includes('u-karim'))!;
    expect(run(() => canEditTaskGuard(route(task.id), state(`/tasks/${task.id}/edit`)))).toBe(
      `/tasks/${task.id}`,
    );
  });

  it('passwordChosenGuard sends people on a temporary password to choose their own', async () => {
    const store = await signInAndLoad('u-karim');
    expect(run(() => passwordChosenGuard(route(), state('/tasks')))).toBe(true);

    const karim = store.users().find((user) => user.id === 'u-karim')!;
    TestBed.inject(Session).signIn({ ...karim, mustChangePassword: true }, 'token-1');
    expect(run(() => passwordChosenGuard(route(), state('/tasks')))).toBe(CHANGE_PASSWORD_URL);
    expect(run(() => passwordChosenGuard(route(), state(CHANGE_PASSWORD_URL)))).toBe(true);
  });
});
