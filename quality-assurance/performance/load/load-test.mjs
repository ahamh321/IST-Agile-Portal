// Load, stress, spike and soak tests (a dependency-free substitute for k6, which isn't installed).
// Runs against the disposable test API (ISTAgilePortal_Perf), never the real database.
//
//   QA_PASSWORD=... node load-test.mjs --base http://localhost:5310 --stages "10:60,50:60" --think 1000 --out result.json
//
// --stages  "users:seconds,..." each stage holds that many virtual users for that long; users are
//           added or stopped at stage boundaries (spike = "10:30,250:60,10:60").
// --think   pause between a user's actions, in ms (randomised ±50%).
// --mix     share of Managers (they load all the company's data); the rest are engineers and Tech Support.
//
// Each virtual user signs in once with a synthetic account, then repeats a realistic session:
// load everything (opening the portal / dashboard / task list), check the session, read a task's
// timeline through the data, and now and then comment on one of their tasks or mark their
// notifications read. Every request's latency is recorded per endpoint.

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []),
);
const BASE = args.base ?? 'http://localhost:5310';
const STAGES = (args.stages ?? '10:60').split(',').map((s) => s.split(':').map(Number));
const THINK = Number(args.think ?? 1000);
const MANAGER_SHARE = Number(args.mix ?? 0.05);
const TIMEOUT_MS = Number(args.timeout ?? 30000);
const PASSWORD = process.env.QA_PASSWORD;
if (!PASSWORD) throw new Error('Set QA_PASSWORD (the test database starting password).');
const H = { 'X-IST-Client': 'qa-load', 'Content-Type': 'application/json' };

// Synthetic accounts (generate-synthetic-data.sql): 1-10 Managers, 11-40 Tech Support, 41-200 engineers.
const managers = Array.from({ length: 10 }, (_, i) => `perf.user${i + 1}@perf.test`);
const others = Array.from({ length: 190 }, (_, i) => `perf.user${i + 11}@perf.test`);

const samples = []; // { name, ms, ok, status, at }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const think = () => sleep(THINK * (0.5 + Math.random()));

async function request(name, method, path, { body, cookie, parse = true } = {}) {
  const started = performance.now();
  let status = 0;
  let json = null;
  try {
    const response = await fetch(BASE + path, {
      method,
      headers: { ...(method === 'GET' ? {} : H), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    const text = await response.text();
    // Parsing a Manager's whole portal (many MB) on every load would make this client the
    // bottleneck on the same machine: only when the user needs something from it.
    if (parse && text && (response.headers.get('content-type') ?? '').includes('json')) json = JSON.parse(text);
    return { status, json, headers: response.headers };
  } catch (error) {
    status = error.name === 'TimeoutError' ? 'timeout' : 'network';
    return { status, json: null, headers: new Headers() };
  } finally {
    samples.push({ name, ms: performance.now() - started, ok: typeof status === 'number' && status < 400, status, at: Date.now() });
  }
}

let nextAccount = 0;
async function virtualUser(signal) {
  const n = nextAccount++;
  const email = Math.random() < MANAGER_SHARE ? managers[n % managers.length] : others[n % others.length];
  const login = await request('POST /api/session (sign in)', 'POST', '/api/session', { body: { email, password: PASSWORD } });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  if (!cookie) return;
  const me = login.json?.user?.id;
  let myTask = null;
  while (!signal.stopped) {
    const data = await request('GET /api/data (load portal)', 'GET', '/api/data', { cookie, parse: myTask === null });
    if (data.json?.tasks) {
      myTask = data.json.tasks.find((t) => t.assigneeIds.includes(me) && ['assigned', 'on-hold'].includes(t.status)) ?? myTask;
    }
    await think();
    if (signal.stopped) break;
    await request('GET /api/session', 'GET', '/api/session', { cookie });
    await think();
    if (signal.stopped) break;
    const roll = Math.random();
    if (roll < 0.2 && myTask) {
      await request('POST /api/tasks/{id}/comments', 'POST', `/api/tasks/${myTask.id}/comments`, { cookie, body: { text: 'Load test note.' } });
    } else if (roll < 0.35) {
      await request('POST /api/notifications/read', 'POST', '/api/notifications/read', { cookie, body: { ids: [], all: true } });
    }
    await think();
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function stats(list, seconds) {
  const ms = list.map((s) => s.ms).sort((a, b) => a - b);
  const round = (v) => (v === null ? null : Math.round(v));
  return {
    requests: list.length,
    errors: list.filter((s) => !s.ok).length,
    errorRate: list.length ? +(list.filter((s) => !s.ok).length / list.length * 100).toFixed(2) : 0,
    rps: +(list.length / seconds).toFixed(2),
    avg: round(ms.reduce((a, b) => a + b, 0) / (ms.length || 1)),
    p50: round(percentile(ms, 50)), p90: round(percentile(ms, 90)), p95: round(percentile(ms, 95)), p99: round(percentile(ms, 99)),
    max: round(ms.at(-1) ?? null),
    statuses: list.reduce((acc, s) => ((acc[s.status] = (acc[s.status] ?? 0) + 1), acc), {}),
  };
}

const running = [];
const report = { base: BASE, think: THINK, managerShare: MANAGER_SHARE, startedAt: new Date().toISOString(), stages: [] };
for (const [users, seconds] of STAGES) {
  while (running.length < users) {
    const signal = { stopped: false };
    running.push({ signal, done: virtualUser(signal) });
  }
  while (running.length > users) running.pop().signal.stopped = true;
  const from = Date.now();
  process.stderr.write(`stage: ${users} users for ${seconds}s\n`);
  await sleep(seconds * 1000);
  const inStage = samples.filter((s) => s.at >= from);
  const byName = {};
  for (const s of inStage) (byName[s.name] ??= []).push(s);
  report.stages.push({
    users, seconds, startedAt: new Date(from).toISOString(),
    overall: stats(inStage.filter((s) => !s.name.includes('sign in')), seconds),
    endpoints: Object.fromEntries(Object.entries(byName).map(([name, list]) => [name, stats(list, seconds)])),
  });
  process.stderr.write(`  ${JSON.stringify(report.stages.at(-1).overall)}\n`);
}
for (const user of running) user.signal.stopped = true;
await Promise.race([Promise.all(running.map((u) => u.done)), sleep(TIMEOUT_MS)]);
report.finishedAt = new Date().toISOString();
const json = JSON.stringify(report, null, 2);
if (args.out) (await import('node:fs')).writeFileSync(args.out, json);
console.log(json);
process.exit(0);
