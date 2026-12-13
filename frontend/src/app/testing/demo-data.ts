import { EnvironmentProviders, Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MOCK_LATENCY_MS, MockPortalApi } from '../core/data/mock-portal-api';
import { PortalApi } from '../core/data/portal-api';
import { createSeedData } from '../core/data/seed-data';
import { DEMO_DATA } from '../core/demo-mode';
import { Session } from '../core/session';
import { defaultRolePermissions, permissionsOf } from '../core/permissions';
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
    secondaryEmail: null,
    joinedOn: null,
    permissions: permissionsOf('engineer', defaultRolePermissions()),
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

/** The people boxes of an assignee picker (`<app-assignee-picker id="…">`), in order. */
export function personBoxes(root: HTMLElement, pickerId: string): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>(`#${pickerId} input[data-person]`)];
}

/** The ids of the people a picker offers. */
export function offeredPeople(root: HTMLElement, pickerId: string): string[] {
  return personBoxes(root, pickerId).map((box) => box.dataset['person'] ?? '');
}

/** The ids of the people ticked in a picker. */
export function pickedPeople(root: HTMLElement, pickerId: string): string[] {
  return personBoxes(root, pickerId)
    .filter((box) => box.checked)
    .map((box) => box.dataset['person'] ?? '');
}

/** Ticks (or unticks) one person in a picker. */
export function tickPerson(root: HTMLElement, pickerId: string, userId: string, on = true): void {
  const box = personBoxes(root, pickerId).find((item) => item.dataset['person'] === userId);
  if (!box) throw new Error(`${userId} isn't offered in #${pickerId}.`);
  box.checked = on;
  box.dispatchEvent(new Event('change'));
}

/** A picker's groups: their headings and the people in each. */
export function pickerGroups(
  root: HTMLElement,
  pickerId: string,
): { label: string; people: string[] }[] {
  const picker = root.querySelector(`#${pickerId}`);
  const groups = [...(picker?.querySelectorAll('[role="group"] > div') ?? [])];
  return groups.map((group) => ({
    label: normalize(group.querySelector('.section-label')?.textContent),
    people: [...group.querySelectorAll<HTMLInputElement>('input[data-person]')].map(
      (box) => box.dataset['person'] ?? '',
    ),
  }));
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

/** A main client's required contact details, for specs that add or edit one. */
export const CLIENT_DETAILS = {
  email: 'it@client.example',
  phone: '+20 2 2345 6789',
  address: '1 Nile St., Cairo',
  contactName: 'Mona Adel',
  contactPhone: '+20 100 000 0000',
  contactEmail: 'mona.adel@client.example',
  joinedOn: null,
} as const;

/** What a new project needs besides its name, for specs that add one. */
export const PROJECT_DETAILS = {
  description: 'A test project.',
  startDate: '2026-01-01',
} as const;
