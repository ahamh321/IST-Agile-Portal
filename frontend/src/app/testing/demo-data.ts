import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MOCK_LATENCY_MS, MockPortalApi } from '../core/data/mock-portal-api';
import { PortalApi } from '../core/data/portal-api';
import { createSeedData } from '../core/data/seed-data';
import { DEMO_DATA } from '../core/demo-mode';
import { Session } from '../core/session';
import { TaskStore } from '../core/task-store';
import { DEFAULT_WORK_SCHEDULE } from '../core/time-tracking';

export function provideDemoData(): (Provider | EnvironmentProviders)[] {
  return [
    provideRouter([]),
    { provide: PortalApi, useClass: MockPortalApi },
    { provide: MOCK_LATENCY_MS, useValue: 0 },
    { provide: DEMO_DATA, useValue: createSeedData },
  ];
}

export function providePublishedBuild(): (Provider | EnvironmentProviders)[] {
  return [
    provideRouter([]),
    { provide: PortalApi, useClass: MockPortalApi },
    { provide: MOCK_LATENCY_MS, useValue: 0 },
    { provide: DEMO_DATA, useValue: null },
  ];
}

export async function loadFreshDemoData(): Promise<void> {
  localStorage.clear();
  await TestBed.inject(TaskStore).resetDemoData();
}

export function signInAs(userId: string): void {
  const session = TestBed.inject(Session);
  const data = createSeedData();
  const user = data.users.find((candidate) => candidate.id === userId) ?? {
    id: userId,
    name: userId,
    email: `${userId}@ist.example`,
    role: 'engineer',
    active: true,
    mustChangePassword: false,
    phone: null,
    jobTitle: null,
    bio: null,
    avatar: null,
  };
  session.signIn(user, testToken(userId));
}

/**
 * A real session token for `userId`, opened on the spec's mock API (no password needed). Specs
 * without an API (they only read the Session) get a stand-in token.
 */
function testToken(userId: string): string {
  // The instance the spec uses: some provide PortalApi, the API specs MockPortalApi itself.
  const api =
    (TestBed.inject(PortalApi, null) as MockPortalApi | null) ??
    TestBed.inject(MockPortalApi, null);
  return api?.openSessionForTesting(userId) ?? `test-token-${userId}`;
}

export async function signInAndLoad(userId: string): Promise<TaskStore> {
  const store = TestBed.inject(TaskStore);
  await store.load();
  const user = store.users().find((candidate) => candidate.id === userId);
  if (!user) throw new Error(`Unknown user ${userId}`);
  TestBed.inject(Session).signIn(user, testToken(userId));
  await store.load();
  return store;
}

export function findButton(root: HTMLElement, text: string): HTMLButtonElement {
  const buttons = [...root.querySelectorAll('button')];
  const exact = buttons.find((button) => normalize(button.textContent) === normalize(text));
  if (exact) return exact;
  const partial = buttons.find((button) => normalize(button.textContent).includes(normalize(text)));
  if (!partial) throw new Error(`Button "${text}" not found.`);
  return partial;
}

function normalize(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 10:00 on the next working day (Sunday to Thursday, see DEFAULT_WORK_SCHEDULE), in
 * milliseconds. Countdowns only run in working hours, so specs that measure time fake the clock
 * to this, and pass whenever they run.
 */
export function nextWorkingMorning(): number {
  const day = new Date();
  day.setHours(10, 0, 0, 0);
  do day.setDate(day.getDate() + 1);
  while (!DEFAULT_WORK_SCHEDULE.days.includes(day.getDay()));
  return day.getTime();
}
