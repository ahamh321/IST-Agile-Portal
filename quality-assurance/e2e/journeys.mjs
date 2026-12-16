// End-to-end journeys in a real browser (Playwright driving the installed Chrome), on the
// production build served by serve-build.mjs against the disposable test API.
//
//   QA_PASSWORD=... node journeys.mjs http://localhost:4300 > journeys.json
//
// Each step is recorded on its own (pass/fail, time, error) and a screenshot is saved when one
// fails, so a broken step doesn't hide the rest. Everything it creates is named "E2E <time>".
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const site = process.argv[2] ?? 'http://localhost:4300';
const PASSWORD = process.env.QA_PASSWORD;
const NEW_PASSWORD = `E2e-${Date.now().toString(36)}9`;
const ADMIN = 'admin@ist.example';
const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
const person = { name: `E2E Engineer ${stamp}`, email: `e2e.${stamp}@perf.test`, phone: '+20 100 555 0000' };
const projectName = `E2EProject${stamp}`;
const taskTitle = `E2E printer report ${stamp}`;
const shots = 'results/screenshots';
mkdirSync(shots, { recursive: true });

const steps = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function step(name, page, run) {
  const started = performance.now();
  try {
    await run();
    steps.push({ step: name, result: 'pass', ms: Math.round(performance.now() - started) });
  } catch (error) {
    const file = `${shots}/${steps.length + 1}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`;
    await page?.screenshot({ path: file, fullPage: true }).catch(() => {});
    steps.push({ step: name, result: 'fail', ms: Math.round(performance.now() - started), error: String(error.message ?? error).split('\n')[0], screenshot: file });
  }
}
const dialog = (page) => page.locator('dialog[open]');

async function signIn(page, email, password) {
  await page.goto(`${site}/login`);
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function api(page, path) {
  const response = await page.request.get(`${site}${path}`);
  if (!response.ok()) throw new Error(`${path}: ${response.status()}`);
  return response.json();
}

// ------------------------------------------------------------------ the Admin
const adminContext = await browser.newContext({ viewport: { width: 1350, height: 900 } });
const admin = await adminContext.newPage();
const consoleErrors = [];
admin.on('pageerror', (e) => consoleErrors.push(String(e)));

await step('Wrong password shows an error and stays on the sign-in page', admin, async () => {
  await signIn(admin, ADMIN, 'Wrong-password-1');
  await admin.getByRole('alert').first().waitFor({ timeout: 5000 });
  if (!admin.url().includes('/login')) throw new Error(`left the sign-in page: ${admin.url()}`);
});

await step('The Admin signs in and lands on the dashboard', admin, async () => {
  await signIn(admin, ADMIN, PASSWORD);
  await admin.waitForURL(/\/admin/, { timeout: 15000 });
  await admin.getByRole('heading', { level: 1 }).first().waitFor();
});

await step('The dashboard shows the task counts', admin, async () => {
  await admin.getByText('Awaiting approval').first().waitFor({ timeout: 10000 });
});

let personId = null;
await step('Master data: add a person (engineer)', admin, async () => {
  await admin.goto(`${site}/master-data/people`);
  await admin.getByRole('button', { name: 'Add person' }).first().click();
  const form = dialog(admin);
  await form.locator('#person-name').fill(person.name);
  await form.locator('#person-email').fill(person.email);
  await form.locator('#person-phone').fill(person.phone);
  await form.locator('#person-role').selectOption('engineer');
  await form.getByRole('button', { name: 'Add person', exact: true }).click();
  await form.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  const data = await api(admin, '/api/data');
  personId = data.users.find((u) => u.email === person.email)?.id;
  if (!personId) throw new Error('the person was not saved');
});

await step('Individual permission: allow "Plan sprints" for the new person', admin, async () => {
  await admin.goto(`${site}/people/${personId}`);
  const group = admin.getByRole('group', { name: 'Individual setting for Plan sprints' });
  await group.getByRole('button', { name: 'Allow' }).click();
  await admin.waitForTimeout(800);
  const access = await api(admin, `/api/users/${personId}/access`);
  if (!access.user.permissions.includes('sprints.manage')) throw new Error('the override did not apply');
});

let projectId = null;
await step('Master data: add a project', admin, async () => {
  await admin.goto(`${site}/master-data/projects`);
  await admin.getByRole('button', { name: 'Add project' }).first().click();
  const form = dialog(admin);
  await form.locator('#project-name').fill(projectName);
  await form.locator('#project-description').fill('Created by the end-to-end journey.');
  await form.locator('#project-start').fill(new Date().toISOString().slice(0, 10));
  await form.getByRole('button', { name: 'Add project', exact: true }).click();
  await form.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  projectId = (await api(admin, '/api/data')).projects.find((p) => p.name === projectName)?.id;
  if (!projectId) throw new Error('the project was not saved');
});

await step('Add the new person to the project team', admin, async () => {
  await admin.goto(`${site}/master-data/projects?edit=${projectId}`);
  const form = dialog(admin);
  await form.getByLabel(person.name).check();
  await form.getByRole('button', { name: /^Save/ }).click();
  await form.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  const project = (await api(admin, '/api/data')).projects.find((p) => p.id === projectId);
  if (!project.memberIds.includes(personId)) throw new Error('not on the team');
});

let taskId = null;
await step('Create a task and assign it to the new person', admin, async () => {
  await admin.goto(`${site}/tasks/new`);
  await admin.locator('#task-project').selectOption({ label: projectName });
  await admin.locator('#task-type').selectOption({ label: 'Bug' });
  await admin.locator('#task-title').fill(taskTitle);
  await admin.locator('#task-description').fill('The weekly report prints an empty page.');
  await admin.getByLabel(person.name).check();
  await admin.getByRole('button', { name: 'Create & assign' }).click();
  await admin.waitForURL(/\/tasks\/IST-\d+/, { timeout: 15000 });
  taskId = admin.url().match(/IST-\d+/)[0];
});

// ------------------------------------------------------------------ the new engineer
const engineerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const engineer = await engineerContext.newPage();
engineer.on('pageerror', (e) => consoleErrors.push(String(e)));

await step('A new person must choose a password first', engineer, async () => {
  await signIn(engineer, person.email, PASSWORD);
  await engineer.waitForURL(/\/account\/password/, { timeout: 15000 });
  await engineer.locator('#password-current').fill(PASSWORD);
  await engineer.locator('#password-new').fill(NEW_PASSWORD);
  await engineer.locator('#password-confirm').fill(NEW_PASSWORD);
  await engineer.getByRole('button', { name: 'Change password' }).click();
  await engineer.waitForURL((url) => !url.pathname.includes('/account/password'), { timeout: 15000 });
});

await step('The engineer confirms the task (In Progress)', engineer, async () => {
  await engineer.goto(`${site}/tasks/${taskId}`);
  await engineer.getByRole('button', { name: 'Confirm & start working' }).first().click();
  await engineer.getByText('In Progress').first().waitFor({ timeout: 10000 });
});

await step('The engineer comments', engineer, async () => {
  await engineer.locator('#new-comment').fill('Found it: the report template lost its data source.');
  await engineer.getByRole('button', { name: 'Post comment' }).click();
  await engineer.getByText('Found it: the report template').first().waitFor({ timeout: 10000 });
});

await step('The engineer attaches a file', engineer, async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  await engineer.locator('input[type=file]').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer: png });
  await engineer.getByText('screenshot.png').first().waitFor({ timeout: 10000 });
});

await step('The engineer marks the task done', engineer, async () => {
  await engineer.getByRole('button', { name: 'Mark as done' }).first().click();
  await dialog(engineer).getByRole('button', { name: 'Mark as done' }).click();
  // Wait for the saved status (the word "Done" also appears elsewhere on the page, e.g. in filters).
  let status = null;
  for (let tries = 0; tries < 40 && status !== 'done'; tries++) {
    status = (await api(engineer, '/api/data')).tasks.find((t) => t.id === taskId)?.status;
    if (status !== 'done') await engineer.waitForTimeout(250);
  }
  if (status !== 'done') throw new Error(`status ${status}`);
});

await step('Access restriction: the engineer cannot open Master data (UI)', engineer, async () => {
  await engineer.goto(`${site}/master-data/people`);
  await engineer.waitForTimeout(1500);
  if (engineer.url().includes('/master-data')) throw new Error('Master data opened');
});

await step('Access restriction: the API refuses the engineer a Master data change', engineer, async () => {
  const response = await engineer.request.post(`${site}/api/products`, { headers: { 'X-IST-Client': 'e2e' }, data: { name: 'Hack' } });
  if (response.status() !== 403) throw new Error(`status ${response.status()}`);
});

await step('Access restriction: the engineer sees only their own data', engineer, async () => {
  const mine = await api(engineer, '/api/data');
  const all = await api(admin, '/api/data');
  if (!(mine.tasks.length < all.tasks.length && mine.projects.length < all.projects.length)) {
    throw new Error(`engineer ${mine.tasks.length}/${mine.projects.length} vs admin ${all.tasks.length}/${all.projects.length}`);
  }
});

await step('The Admin sees the task done on the dashboard data', admin, async () => {
  await admin.goto(`${site}/tasks/${taskId}`);
  await admin.getByText('Done').first().waitFor({ timeout: 10000 });
});

await step('Signing out ends the session', engineer, async () => {
  await engineer.getByRole('button', { name: new RegExp(person.name) }).first().click();
  await engineer.getByRole('menuitem', { name: 'Sign out' }).or(engineer.getByRole('button', { name: 'Sign out' })).first().click();
  await engineer.waitForURL(/\/login/, { timeout: 10000 });
  const response = await engineer.request.get(`${site}/api/data`);
  if (response.status() !== 401) throw new Error(`still signed in: ${response.status()}`);
});

await browser.close();
const summary = { passed: steps.filter((s) => s.result === 'pass').length, failed: steps.filter((s) => s.result === 'fail').length };
console.log(JSON.stringify({ site, ranAt: new Date().toISOString(), summary, pageErrors: consoleErrors, steps }, null, 2));
