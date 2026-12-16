// Concurrency test: parallel requests that race on the same person or the same task, against an API running on
// the synthetic database ISTAgilePortal_Perf. It checks that the database's own rules hold (one task in progress
// per person, no lost entries) and that a lost race is a clean 4xx (stale-data, not-allowed), never a 500.
//
//   QA_PASSWORD=... node concurrency-test.mjs --base http://localhost:5310 --out result.json
//
// It reads and checks the data with sqlcmd (Windows authentication), on ISTAgilePortal_Perf only.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const BASE = args.base ?? 'http://localhost:5310';
const PASSWORD = process.env.QA_PASSWORD;
const DB = 'ISTAgilePortal_Perf';
if (!PASSWORD) throw new Error('Set QA_PASSWORD');

function sql(query) {
  const out = execFileSync('sqlcmd', ['-S', '.\\SQLEXPRESS', '-E', '-C', '-d', DB, '-h', '-1', '-W', '-s', '|', '-Q', `SET NOCOUNT ON; ${query}`], { encoding: 'utf8' });
  return out.trim().split(/\r?\n/).filter(Boolean).map((l) => l.split('|'));
}

async function signIn(email) {
  const r = await fetch(BASE + '/api/session', { method: 'POST', headers: { 'X-IST-Client': 'qa', 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  if (!r.ok) throw new Error(`sign-in ${email}: ${r.status}`);
  const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  return (method, path, body) =>
    fetch(BASE + path, { method, headers: { Cookie: cookie, 'X-IST-Client': 'qa', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      .then(async (res) => ({ status: res.status, code: res.ok ? null : (await res.json().catch(() => ({}))).code }));
}

const tally = (results) => results.reduce((t, r) => ((t[`${r.status}${r.code ? ' ' + r.code : ''}`] = (t[`${r.status}${r.code ? ' ' + r.code : ''}`] ?? 0) + 1), t), {});
const inProgress = (userId) => +sql(`SELECT COUNT(*) FROM TaskAssignees a JOIN Tasks t ON t.Id = a.TaskId WHERE a.UserId = '${userId}' AND a.ConfirmedAt IS NOT NULL AND t.Status = 'in-progress' AND t.DeletedAt IS NULL`)[0][0];
const report = { base: BASE, at: new Date().toISOString(), scenarios: [] };

// A. One engineer confirms several assigned tasks at the same moment. Only one may end up In Progress.
{
  const [[userId, email]] = sql(`SELECT TOP 1 u.Id, u.Email FROM Users u JOIN TaskAssignees a ON a.UserId = u.Id JOIN Tasks t ON t.Id = a.TaskId
    WHERE t.Status = 'assigned' AND t.DeletedAt IS NULL AND u.IsActive = 1 AND u.Id LIKE 'perf-u-%'
      AND NOT EXISTS (SELECT 1 FROM TaskAssignees b JOIN Tasks s ON s.Id = b.TaskId WHERE b.UserId = u.Id AND s.Status = 'in-progress')
    GROUP BY u.Id, u.Email HAVING COUNT(*) >= 5 ORDER BY u.Id`);
  const ids = sql(`SELECT TOP 5 t.Id FROM Tasks t JOIN TaskAssignees a ON a.TaskId = t.Id WHERE a.UserId = '${userId}' AND t.Status = 'assigned' AND t.DeletedAt IS NULL ORDER BY t.Number`).map((r) => r[0]);
  const call = await signIn(email);
  const results = await Promise.all(ids.map((id) => call('POST', `/api/tasks/${id}/confirm`)));
  const statuses = sql(`SELECT Status, COUNT(*) FROM Tasks WHERE Id IN (${ids.map((i) => `'${i}'`).join(',')}) GROUP BY Status`);
  const n = inProgress(userId);
  report.scenarios.push({
    name: 'A. 5 simultaneous confirmations by one engineer', answers: tally(results), taskStatuses: Object.fromEntries(statuses),
    inProgressForPerson: n, pass: n <= 1 && results.every((r) => r.status < 500),
  });
}

// B. A Manager resumes several of one engineer's on-hold tasks at once (each start puts the others on hold).
{
  const [[userId]] = sql(`SELECT TOP 1 a.UserId FROM TaskAssignees a JOIN Tasks t ON t.Id = a.TaskId
    WHERE t.Status = 'on-hold' AND a.ConfirmedAt IS NOT NULL AND t.DeletedAt IS NULL AND a.UserId LIKE 'perf-u-%'
    GROUP BY a.UserId HAVING COUNT(*) >= 4 ORDER BY a.UserId`);
  const ids = sql(`SELECT TOP 4 t.Id FROM Tasks t JOIN TaskAssignees a ON a.TaskId = t.Id WHERE a.UserId = '${userId}' AND t.Status = 'on-hold' AND a.ConfirmedAt IS NOT NULL AND t.DeletedAt IS NULL ORDER BY t.Number`).map((r) => r[0]);
  const call = await signIn('perf.user1@perf.test');
  const results = await Promise.all(ids.map((id) => call('POST', `/api/tasks/${id}/resume`)));
  const n = inProgress(userId);
  report.scenarios.push({
    name: 'B. A Manager resumes 4 on-hold tasks of one engineer at once', answers: tally(results), inProgressForPerson: n,
    pass: n <= 1 && results.every((r) => r.status < 500),
  });
}

// C. 25 comments on the same task at the same moment: none lost.
{
  const [[taskId]] = sql(`SELECT TOP 1 Id FROM Tasks WHERE Status = 'assigned' AND DeletedAt IS NULL ORDER BY Number DESC`);
  const before = +sql(`SELECT COUNT(*) FROM TaskActivities WHERE TaskId = '${taskId}' AND Type = 'comment'`)[0][0];
  const call = await signIn('perf.user1@perf.test');
  const results = await Promise.all(Array.from({ length: 25 }, (_, i) => call('POST', `/api/tasks/${taskId}/comments`, { text: `concurrency ${i}`, mentionIds: [] })));
  const after = +sql(`SELECT COUNT(*) FROM TaskActivities WHERE TaskId = '${taskId}' AND Type = 'comment'`)[0][0];
  const ok = results.filter((r) => r.status === 200).length;
  report.scenarios.push({
    name: 'C. 25 simultaneous comments on one task', answers: tally(results), added: after - before,
    pass: after - before === ok && results.every((r) => r.status < 500),
  });
}

// D. Two Managers edit the same task at the same moment (10 edits each with different titles).
{
  const [[taskId]] = sql(`SELECT TOP 1 Id FROM Tasks WHERE Status = 'pending-approval' AND DeletedAt IS NULL ORDER BY Number DESC`);
  const [[projectId, type, priority, description]] = sql(`SELECT ProjectId, TypeId, PriorityId, Description FROM Tasks WHERE Id = '${taskId}'`);
  const a = await signIn('perf.user1@perf.test');
  const b = await signIn('perf.user2@perf.test');
  const body = (title) => ({ title, description, projectId, type, priority });
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b)('PUT', `/api/tasks/${taskId}`, body(`Concurrent edit ${i}`))));
  const [[title]] = sql(`SELECT Title FROM Tasks WHERE Id = '${taskId}'`);
  report.scenarios.push({
    name: 'D. 20 simultaneous edits of one task by two Managers', answers: tally(results), finalTitle: title,
    pass: results.every((r) => r.status < 500) && /^Concurrent edit \d+$/.test(title),
  });
}

// Deadlocks recorded by SQL Server's system_health session during the run (needs VIEW SERVER STATE).
try {
  const [[deadlocks]] = sql(`SELECT COUNT(*) FROM sys.fn_xe_file_target_read_file('system_health*.xel', NULL, NULL, NULL)
    WHERE object_name = 'xml_deadlock_report' AND timestamp_utc > '${report.at.slice(0, 19)}'`);
  report.deadlocksDuringRun = +deadlocks;
} catch (e) {
  report.deadlocksDuringRun = 'not readable: ' + e.message.split('\n')[0];
}

report.pass = report.scenarios.every((s) => s.pass);
if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
