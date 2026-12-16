// Real-browser measurements (no throttling) that Lighthouse doesn't give:
//  1. time from opening /tasks to the task rows being on screen, the DOM size and the JS heap;
//  2. a memory-leak check: navigate around the app N times, force garbage collection, compare the heap.
//
//   QA_PASSWORD=... node frontend-measure.mjs http://localhost:4300 perf.user1@perf.test 20 > result.json
import { chromium } from 'playwright-core';

const [, , site = 'http://localhost:4300', email = 'perf.user1@perf.test', rounds = '20'] = process.argv;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1350, height: 940 } })).newPage();
const cdp = await page.context().newCDPSession(page);
await cdp.send('Performance.enable');

async function heapMb() {
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  return +(usedSize / 1048576).toFixed(1);
}
const nodes = () => page.evaluate(() => document.getElementsByTagName('*').length);

const result = { site, account: email.replace(/@.*/, '@…'), at: new Date().toISOString() };

// Sign in through the form.
let t = Date.now();
await page.goto(`${site}/login`);
await page.locator('#login-email').fill(email);
await page.locator('#login-password').fill(process.env.QA_PASSWORD);
await page.getByRole('button', { name: 'Sign in', exact: true }).click();
await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 120_000 });
await page.locator('main').waitFor();
result.signInToFirstPageMs = Date.now() - t;
result.firstPage = new URL(page.url()).pathname;

// The task list, opened by a full reload (the store loads /api/data, then the list renders).
t = Date.now();
await page.goto(`${site}/tasks`);
// The first row, or the empty-list message when the default tab has no tasks.
await page.locator('tbody tr, main p').first().waitFor({ timeout: 180_000 });
result.tasksFirstRowMs = Date.now() - t;
await page.waitForLoadState('networkidle');
result.tasksSettledMs = Date.now() - t;
result.tasksRows = await page.locator('tbody tr').count();
result.tasksDomNodes = await nodes();
result.heapAfterTasksMb = await heapMb();

// Switching to "show done tasks" style re-render: the sort button (re-sorts every task).
const sortButton = page.getByRole('button', { name: /first|A to Z|Z to A/ }).first();
if (await sortButton.count()) {
  t = Date.now();
  await sortButton.click();
  await page.waitForTimeout(50);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  result.reverseSortMs = Date.now() - t;
}

// Memory: navigate between the main pages through the app's own links (no reloads).
const links = ['/tasks', '/admin', '/projects', '/calendar', '/tasks'];
async function goInApp(path) {
  await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }, path);
  await page.waitForTimeout(400);
}
result.heapBeforeLoopMb = await heapMb();
result.nodesBeforeLoop = await nodes();
t = Date.now();
for (let i = 0; i < +rounds; i++) for (const path of links) await goInApp(path);
result.loopMs = Date.now() - t;
result.loopNavigations = +rounds * links.length;
result.heapAfterLoopMb = await heapMb();
result.nodesAfterLoop = await nodes();
result.heapGrowthMb = +(result.heapAfterLoopMb - result.heapBeforeLoopMb).toFixed(1);

const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
result.jsEventListeners = metrics.JSEventListeners;
result.documents = metrics.Documents;

await browser.close();
console.log(JSON.stringify(result, null, 2));
