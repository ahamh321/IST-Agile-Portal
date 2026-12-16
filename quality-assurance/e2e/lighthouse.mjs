// Lighthouse (performance, accessibility, best practices) on the production build served by
// serve-build.mjs, with the Chrome already installed (no browser download).
//
// Signed-in pages: Playwright connects to the same Chrome and signs in through the real sign-in form,
// so the HttpOnly cookie and the app's localStorage are exactly what a person would have. Lighthouse
// then runs with disableStorageReset so it keeps them. Each result records the final URL: a page that
// ends on /login was NOT measured signed in and is marked invalid.
//
//   QA_PASSWORD=... node lighthouse.mjs http://localhost:4300 perf.user1@perf.test > lighthouse.json
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { chromium } from 'playwright-core';

const [, , site = 'http://localhost:4300', email = 'perf.user1@perf.test'] = process.argv;
const chromePath = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = `D:/ISAP/qa-run/chrome-profile-${Date.now()}`;

const chrome = await launch({ chromePath, chromeFlags: ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`] });
const results = [];

async function signIn() {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${chrome.port}`);
  const context = browser.contexts()[0];
  const page = await context.newPage();
  await page.goto(`${site}/login`);
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(process.env.QA_PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60_000 });
  await page.close();
  await browser.close(); // disconnects Playwright only; Chrome keeps running with the session
}

async function measure(name, path, formFactor) {
  const flags = {
    port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices'],
    formFactor, throttlingMethod: 'simulate', disableStorageReset: true,
    screenEmulation: formFactor === 'desktop' ? { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false } : undefined,
  };
  const config = { extends: 'lighthouse:default', settings: formFactor === 'desktop'
    ? { formFactor, screenEmulation: flags.screenEmulation, throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1 } }
    : { formFactor } };
  const run = await lighthouse(`${site}${path}`, flags, config);
  const audits = run.lhr.audits;
  const finalUrl = run.lhr.finalDisplayedUrl;
  const result = {
    page: name, formFactor, finalUrl,
    valid: path === '/login' || !new URL(finalUrl).pathname.startsWith('/login'),
    scores: Object.fromEntries(Object.entries(run.lhr.categories).map(([k, v]) => [k, Math.round(v.score * 100)])),
    lcpMs: Math.round(audits['largest-contentful-paint'].numericValue),
    fcpMs: Math.round(audits['first-contentful-paint'].numericValue),
    cls: +audits['cumulative-layout-shift'].numericValue.toFixed(3),
    tbtMs: Math.round(audits['total-blocking-time'].numericValue),
    speedIndexMs: Math.round(audits['speed-index'].numericValue),
    transferKb: Math.round(audits['total-byte-weight'].numericValue / 1024),
    domSize: audits['dom-size']?.numericValue,
    bootupMs: Math.round(audits['bootup-time']?.numericValue ?? 0),
    mainThreadMs: Math.round(audits['mainthread-work-breakdown']?.numericValue ?? 0),
    accessibilityIssues: (run.lhr.categories.accessibility?.auditRefs ?? [])
      .filter((ref) => ref.weight > 0 && audits[ref.id]?.score !== null && audits[ref.id]?.score < 1)
      .map((ref) => ({ id: ref.id, title: audits[ref.id].title, error: audits[ref.id].errorMessage,
        items: (audits[ref.id].details?.items ?? []).slice(0, 5).map((i) => i.node?.snippet ?? i.node?.selector ?? '') })),
  };
  results.push(result);
  process.stderr.write(`${name} ${formFactor}${result.valid ? '' : ' (INVALID: ended on /login)'}: ${JSON.stringify(result.scores)} LCP ${result.lcpMs} ms, DOM ${result.domSize}\n`);
}

try {
  // Signed out first (a fresh profile has no session).
  for (const formFactor of ['desktop', 'mobile']) await measure('login', '/login', formFactor);
  await signIn();
  for (const [name, path] of [['dashboard', '/admin'], ['tasks', '/tasks'], ['projects', '/projects']]) {
    for (const formFactor of ['desktop', 'mobile']) await measure(name, path, formFactor);
  }
} finally {
  await chrome.kill();
}
console.log(JSON.stringify(results, null, 2));
