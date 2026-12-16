// Dynamic security probes (a scripted, targeted substitute for an OWASP ZAP scan) against a RUNNING
// API that uses the disposable test database. Non-destructive: it signs in, reads, and sends
// refused or harmless requests.
//
//   node api-probe.mjs http://localhost:5310 > results.json
//
// Accounts: synthetic ones from performance/data/generate-synthetic-data.sql. The password comes
// from QA_PASSWORD (the starting password of the test database); it is never written to the results.

const BASE = process.argv[2] ?? 'http://localhost:5310';
const PASSWORD = process.env.QA_PASSWORD;
if (!PASSWORD) {
  console.error('Set QA_PASSWORD to the test database starting password.');
  process.exit(2);
}
const MANAGER = 'perf.user1@perf.test';
// The engineer is chosen at run time: someone with an open task of their own.
let ENGINEER = 'perf.user100@perf.test';
const CLIENT = { 'X-IST-Client': 'qa-probe', 'Content-Type': 'application/json' };

const results = [];
function record(id, category, name, passed, evidence, severityIfFailed = 'medium') {
  results.push({ id, category, name, result: passed ? 'pass' : 'fail', severityIfFailed, evidence });
}

async function call(method, path, { body, headers = {}, cookie, raw } = {}) {
  const started = performance.now();
  const response = await fetch(BASE + path, {
    method,
    headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    redirect: 'manual',
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: response.status, headers: response.headers, text, json, ms: performance.now() - started };
}

async function signIn(email, password = PASSWORD) {
  const response = await call('POST', '/api/session', { headers: CLIENT, body: { email, password } });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  return { ...response, cookie };
}

const noLeak = (text) => !/(StackTrace|at IstAgilePortal|Microsoft\.EntityFrameworkCore|SqlException|Exception:)/i.test(text);

// ------------------------------------------------------------------ headers & configuration
{
  const r = await call('GET', '/api/health');
  const h = (name) => r.headers.get(name);
  record('HDR-01', 'headers', 'X-Content-Type-Options: nosniff', h('x-content-type-options') === 'nosniff', h('x-content-type-options'));
  record('HDR-02', 'headers', 'X-Frame-Options: DENY', h('x-frame-options') === 'DENY', h('x-frame-options'));
  record('HDR-03', 'headers', 'Cache-Control: no-store on API answers', h('cache-control') === 'no-store', h('cache-control'));
  record('HDR-04', 'headers', 'Content-Security-Policy on API answers', (h('content-security-policy') ?? '').includes("default-src 'none'"), h('content-security-policy'));
  record('HDR-05', 'headers', 'Referrer-Policy: no-referrer', h('referrer-policy') === 'no-referrer', h('referrer-policy'));
  record('HDR-06', 'headers', 'No Server banner (server software not disclosed)', !h('server'), `Server: ${h('server')}`, 'low');
  record('HDR-07', 'headers', 'No X-Powered-By header', !h('x-powered-by'), `X-Powered-By: ${h('x-powered-by')}`, 'low');
  const err = await call('GET', '/api/data');
  record('HDR-08', 'headers', 'Security headers also on error answers', err.headers.get('x-content-type-options') === 'nosniff' && err.headers.get('cache-control') === 'no-store', `${err.status} ${err.headers.get('x-content-type-options')} ${err.headers.get('cache-control')}`);
}

// ------------------------------------------------------------------ CORS
{
  const pre = await call('OPTIONS', '/api/session', {
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-ist-client,content-type' },
  });
  record('CORS-01', 'cors', 'Preflight from another origin is not allowed', !pre.headers.get('access-control-allow-origin'), `status ${pre.status}, ACAO=${pre.headers.get('access-control-allow-origin')}`, 'high');
  const get = await call('GET', '/api/health', { headers: { Origin: 'https://evil.example' } });
  record('CORS-02', 'cors', 'No Access-Control-Allow-Origin for another origin', !get.headers.get('access-control-allow-origin'), `ACAO=${get.headers.get('access-control-allow-origin')}`, 'high');
}

// ------------------------------------------------------------------ authentication
{
  const anon = await call('GET', '/api/data');
  record('AUTH-01', 'authentication', 'Protected data refused without a session (401, no data)', anon.status === 401 && anon.json?.code === 'sign-in-required' && !anon.text.includes('tasks'), `${anon.status} ${anon.text.slice(0, 80)}`, 'critical');

  const noHeader = await call('POST', '/api/session', { headers: { 'Content-Type': 'application/json' }, body: { email: MANAGER, password: PASSWORD } });
  record('CSRF-01', 'csrf', 'A change without the X-IST-Client header is refused', noHeader.status === 403 && noHeader.json?.code === 'not-allowed', `${noHeader.status} ${noHeader.json?.code}`, 'high');

  const formPost = await call('POST', '/api/session', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, raw: 'email=a&password=b' });
  record('CSRF-02', 'csrf', 'A plain HTML form post (no custom header) is refused', formPost.status === 403, `${formPost.status} ${formPost.json?.code}`, 'high');

  const empty = await call('POST', '/api/session', { headers: CLIENT, body: { email: '', password: '' } });
  record('AUTH-02', 'authentication', 'Empty credentials refused', empty.status === 400 && empty.json?.code === 'invalid-credentials', `${empty.status} ${empty.json?.code}`);

  const types = await call('POST', '/api/session', { headers: CLIENT, body: { email: 12, password: ['x'] } });
  record('AUTH-03', 'input', 'Wrong JSON types give a plain bad-request, no details', types.status === 400 && types.json?.code === 'bad-request' && noLeak(types.text), `${types.status} ${types.text.slice(0, 80)}`);

  const malformed = await call('POST', '/api/session', { headers: CLIENT, raw: '{"email": "a@b.c", "password": ' });
  record('AUTH-04', 'input', 'Malformed JSON gives a plain bad-request, no details', malformed.status === 400 && noLeak(malformed.text), `${malformed.status} ${malformed.text.slice(0, 80)}`);

  const sqli = await call('POST', '/api/session', { headers: CLIENT, body: { email: "' OR 1=1 --", password: "' OR '1'='1" } });
  record('SQLI-01', 'injection', 'SQL injection in the sign-in form is just a wrong email', sqli.status === 400 && sqli.json?.code === 'invalid-credentials', `${sqli.status} ${sqli.json?.code}`, 'high');

  const huge = await call('POST', '/api/session', { headers: CLIENT, body: { email: 'a'.repeat(300) + '@x.y', password: 'p'.repeat(5000) } });
  record('AUTH-05', 'input', 'Over-long email and password refused before hashing', huge.status === 400 && huge.ms < 200, `${huge.status} ${huge.json?.code} in ${huge.ms.toFixed(0)} ms`);

  // Enumeration: unknown and known emails give the same answer, in similar time.
  const unknown = [], known = [];
  for (let i = 0; i < 3; i++) unknown.push(await call('POST', '/api/session', { headers: CLIENT, body: { email: `nobody${i}.${Date.now()}@perf.test`, password: 'Wrong-pass1' } }));
  for (let i = 0; i < 3; i++) known.push(await call('POST', '/api/session', { headers: CLIENT, body: { email: `perf.user${150 + i}@perf.test`, password: 'Wrong-pass1' } }));
  const avg = (list) => list.reduce((s, r) => s + r.ms, 0) / list.length;
  const sameCode = [...unknown, ...known].every((r) => r.status === 400 && r.json?.code === 'invalid-credentials');
  const ratio = avg(known) / avg(unknown);
  record('AUTH-06', 'authentication', 'No account enumeration: same code and similar timing for unknown and known emails', sameCode && ratio > 0.6 && ratio < 1.6,
    `same code: ${sameCode}; mean ms unknown ${avg(unknown).toFixed(0)}, known ${avg(known).toFixed(0)}`);

  // Lockout: five wrong passwords lock the email, even for the right password afterwards.
  const target = 'perf.user160@perf.test';
  for (let i = 0; i < 5; i++) await call('POST', '/api/session', { headers: CLIENT, body: { email: target, password: 'Wrong-pass1' } });
  const locked = await call('POST', '/api/session', { headers: CLIENT, body: { email: target, password: PASSWORD } });
  record('AUTH-07', 'authentication', 'Five wrong passwords lock the account (right password refused)', locked.status === 429 || locked.json?.code === 'too-many-attempts', `${locked.status} ${locked.json?.code}`, 'high');

  // Session: cookie flags, tampering, logout.
  const ok = await signIn(MANAGER);
  const setCookie = ok.headers.get('set-cookie') ?? '';
  record('SESS-01', 'session', 'Session cookie is HttpOnly and SameSite=Strict', /httponly/i.test(setCookie) && /samesite=strict/i.test(setCookie), setCookie.replace(/=[^;]+/, '=<redacted>'), 'high');
  record('SESS-02', 'session', 'Session cookie has Secure (production config)', /secure/i.test(setCookie), 'This run overrides Sessions:SecureCookie=false to test over http; appsettings.json sets true.', 'informational');
  const tampered = ok.cookie.slice(0, -2) + (ok.cookie.endsWith('AA') ? 'BB' : 'AA');
  const t = await call('GET', '/api/data', { cookie: tampered });
  record('SESS-03', 'session', 'A tampered session token is refused', t.status === 401, `${t.status}`, 'critical');
  const forged = await call('GET', '/api/data', { cookie: 'ist_session=' + 'A'.repeat(43) });
  record('SESS-04', 'session', 'A made-up session token is refused', forged.status === 401, `${forged.status}`, 'critical');
  const out = await call('DELETE', '/api/session', { headers: CLIENT, cookie: ok.cookie });
  const reuse = await call('GET', '/api/data', { cookie: ok.cookie });
  record('SESS-05', 'session', 'Signing out invalidates the token on the server', out.status === 204 && reuse.status === 401, `sign-out ${out.status}, reuse ${reuse.status}`, 'high');
}

// ------------------------------------------------------------------ authorization & IDOR
{
  const manager = await signIn(MANAGER);
  {
    const everything = await call('GET', '/api/data', { cookie: manager.cookie });
    const open = everything.json.tasks.find((t) => t.status === 'assigned' && t.assigneeIds.length === 1);
    ENGINEER = everything.json.users.find((u) => u.id === open.assigneeIds[0]).email;
  }
  const engineer = await signIn(ENGINEER);
  const mine = await call('GET', '/api/data', { cookie: engineer.cookie });
  const all = await call('GET', '/api/data', { cookie: manager.cookie });
  const mineTasks = new Set(mine.json.tasks.map((t) => t.id));
  const hidden = all.json.tasks.find((t) => !mineTasks.has(t.id));
  record('IDOR-00', 'authorization', 'An engineer gets fewer tasks than a Manager (data scope)', mine.json.tasks.length < all.json.tasks.length,
    `engineer ${mine.json.tasks.length} tasks, ${mine.json.projects.length} projects, ${mine.json.users.length} people; manager ${all.json.tasks.length}/${all.json.projects.length}/${all.json.users.length}`, 'high');

  const comment = await call('POST', `/api/tasks/${hidden.id}/comments`, { headers: CLIENT, cookie: engineer.cookie, body: { text: 'probe' } });
  record('IDOR-01', 'authorization', "Commenting on another project's task by changing the id is refused", comment.status === 404, `${comment.status} ${comment.json?.code}`, 'high');
  const attach = await call('GET', `/api/tasks/${hidden.id}/attachments/does-not-matter`, { cookie: engineer.cookie });
  record('IDOR-02', 'authorization', "Downloading a file of another project's task is refused", attach.status === 404, `${attach.status} ${attach.json?.code}`, 'high');
  const otherProject = all.json.projects.find((p) => !mine.json.projects.some((m) => m.id === p.id));
  const editProject = await call('PUT', `/api/projects/${otherProject.id}`, { headers: CLIENT, cookie: engineer.cookie, body: { name: 'x' } });
  record('IDOR-03', 'authorization', "Editing another team's project is refused", editProject.status === 403 || editProject.status === 404, `${editProject.status} ${editProject.json?.code}`, 'high');
  const me = mine.json.users.find((u) => u.email === ENGINEER);
  const selfRole = await call('PUT', `/api/users/${me.id}`, { headers: CLIENT, cookie: engineer.cookie, body: { name: me.name, email: me.email, role: 'admin', active: true } });
  record('PRIV-01', 'authorization', 'Changing their own role through the API is refused', selfRole.status === 403 || selfRole.status === 404, `${selfRole.status} ${selfRole.json?.code}`, 'critical');
  const selfGrant = await call('PUT', `/api/users/${me.id}/access`, { headers: CLIENT, cookie: engineer.cookie, body: { permission: 'tasks.manage', state: 'allow', reason: null } });
  record('PRIV-02', 'authorization', 'Granting themselves a permission is refused', selfGrant.status === 403, `${selfGrant.status} ${selfGrant.json?.code}`, 'critical');
  const otherGrant = await call('PUT', `/api/users/perf-u-101/access`, { headers: CLIENT, cookie: engineer.cookie, body: { permission: 'tasks.manage', state: 'allow', reason: null } });
  record('PRIV-03', 'authorization', "Changing someone else's permissions is refused", otherGrant.status === 403, `${otherGrant.status} ${otherGrant.json?.code}`, 'critical');
  const matrix = await call('PUT', '/api/role-permissions', { headers: CLIENT, cookie: engineer.cookie, body: { engineer: ['tasks.manage'] } });
  record('PRIV-04', 'authorization', 'Changing the role-permission matrix is refused', matrix.status === 403, `${matrix.status} ${matrix.json?.code}`, 'critical');
  const profileMass = await call('PUT', '/api/account/profile', { headers: CLIENT, cookie: engineer.cookie, body: { name: me.name, role: 'admin', email: 'x@evil.example', isActive: true, permissions: ['rbac.manage'] } });
  const after = await call('GET', '/api/session', { cookie: engineer.cookie });
  record('MASS-01', 'mass-assignment', 'Extra fields on the profile update (role, email, permissions) are ignored', after.json?.user?.role === me.role && after.json?.user?.email === ENGINEER && !after.json.user.permissions.includes('rbac.manage'),
    `profile ${profileMass.status}; role ${after.json?.user?.role}, email unchanged ${after.json?.user?.email === ENGINEER}`, 'critical');
  const reset = await call('POST', '/api/demo/reset', { headers: CLIENT, cookie: engineer.cookie, body: {} });
  record('DBG-01', 'configuration', 'Demo reset is refused outside the local copy (before reading its body)', reset.status === 403 && reset.json?.code === 'not-allowed', `${reset.status} ${reset.json?.code}`, 'low');
  const switchUser = await call('POST', '/api/demo/switch-user', { headers: CLIENT, body: { userId: 'u-admin' } });
  record('DBG-02', 'configuration', 'Switch user (no password) is refused outside the local copy', switchUser.status === 403, `${switchUser.status} ${switchUser.json?.code}`, 'critical');
  const accounts = await call('GET', '/api/demo/accounts', { cookie: engineer.cookie });
  record('DBG-03', 'configuration', 'The demo account list is refused outside the local copy', accounts.status === 403, `${accounts.status} ${accounts.json?.code}`, 'high');
  for (const path of ['/swagger', '/swagger/index.html', '/appsettings.json', '/api/../appsettings.json', '/IstAgilePortal.Api.dll', '/web.config']) {
    const r = await call('GET', path);
    record(`DBG-PATH ${path}`, 'configuration', `Nothing served at ${path}`, r.status === 404 && !r.text.includes('ConnectionStrings'), `${r.status}`, 'high');
  }

  // Stored XSS: the API stores text as typed and returns it as JSON data (the UI escapes it).
  const own = mine.json.tasks.find((t) => t.assigneeIds.includes(me.id) && t.status !== 'done' && t.status !== 'rejected');
  if (own) {
    const payload = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const posted = await call('POST', `/api/tasks/${own.id}/comments`, { headers: CLIENT, cookie: engineer.cookie, body: { text: payload } });
    record('XSS-01', 'injection', 'Script in a comment is stored as text and returned as JSON (application/json), never HTML',
      posted.status === 200 && (posted.headers.get('content-type') ?? '').startsWith('application/json'),
      `${posted.status} ${posted.headers.get('content-type')}; rendering is escaped by Angular and renderMarkdown() (covered by markdown.spec.ts)`);
    const sqlText = "x'); DROP TABLE dbo.Tasks; --";
    const sql2 = await call('POST', `/api/tasks/${own.id}/comments`, { headers: CLIENT, cookie: engineer.cookie, body: { text: sqlText } });
    const still = await call('GET', '/api/data', { cookie: manager.cookie });
    record('SQLI-02', 'injection', 'SQL in free text is stored as text (parameterized queries)', sql2.status === 200 && still.json.tasks.length === all.json.tasks.length, `${sql2.status}; tasks still ${still.json.tasks.length}`, 'high');
  } else {
    record('XSS-01', 'injection', 'Stored XSS probe', false, 'skipped: no open task assigned to the probe engineer', 'informational');
  }

  // Files: wrong content for the type, path traversal names, executables, oversize.
  if (own) {
    const exe = Buffer.from('MZ\x90\x00 this is not a pdf').toString('base64');
    const spoof = await call('POST', `/api/tasks/${own.id}/attachments`, { headers: CLIENT, cookie: engineer.cookie, body: { name: 'invoice.pdf', type: 'application/pdf', dataUrl: `data:application/pdf;base64,${exe}` } });
    record('FILE-01', 'files', 'An executable labelled as PDF is refused (signature check)', spoof.status >= 400, `${spoof.status} ${spoof.json?.code}`, 'high');
    const exeType = await call('POST', `/api/tasks/${own.id}/attachments`, { headers: CLIENT, cookie: engineer.cookie, body: { name: 'tool.exe', type: 'application/x-msdownload', dataUrl: `data:application/x-msdownload;base64,${exe}` } });
    record('FILE-02', 'files', 'Executable types are refused', exeType.status >= 400, `${exeType.status} ${exeType.json?.code}`, 'high');
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString('base64');
    const trav = await call('POST', `/api/tasks/${own.id}/attachments`, { headers: CLIENT, cookie: engineer.cookie, body: { name: '..\\..\\windows\\evil.png.exe', type: 'image/png', dataUrl: `data:image/png;base64,${png}` } });
    const stored = trav.json?.task?.attachments?.at(-1)?.name ?? trav.json?.name ?? '';
    record('FILE-03', 'files', 'A path traversal / double extension name is cleaned', trav.status === 200 && !stored.includes('\\') && !stored.includes('/') && stored.endsWith('.png'), `${trav.status} stored name "${stored}"`, 'medium');
    const big = 'A'.repeat(3 * 1024 * 1024);
    const over = await call('POST', `/api/tasks/${own.id}/attachments`, { headers: CLIENT, cookie: engineer.cookie, body: { name: 'big.png', type: 'image/png', dataUrl: `data:image/png;base64,${big}` } });
    record('FILE-04', 'files', 'A 3 MB body is refused (request size limit)', over.status === 413 || over.status === 400, `${over.status} ${over.json?.code}`, 'medium');
  }

  // Methods.
  const patch = await call('PATCH', '/api/data', { headers: CLIENT, cookie: manager.cookie });
  record('METH-01', 'api', 'Unsupported methods are refused', patch.status === 405 || patch.status === 404, `${patch.status}`, 'low');
  const trace = await call('TRACE', '/api/health').catch((e) => ({ status: 'client-refused', text: String(e) }));
  record('METH-02', 'api', 'TRACE is not echoed', trace.status !== 200, `${trace.status}`, 'low');
}

// ------------------------------------------------------------------ rate limiting (last: it uses up this
// client's sign-in allowance for a minute, so nothing may sign in after it)
{
  // Rate limiting per client: many sign-ins for different emails from one address.
  const burst = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    call('POST', '/api/session', { headers: CLIENT, body: { email: `spray${i}.${Date.now()}@perf.test`, password: 'Spray-pass1' } })));
  const limited = burst.filter((r) => r.status === 429).length;
  record('RATE-01', 'rate-limiting', 'Sign-in is rate limited per client (password spraying, CPU cost of PBKDF2)', limited > 0,
    `${limited}/30 answered 429; slowest ${Math.max(...burst.map((r) => r.ms)).toFixed(0)} ms`);
}

const summary = results.reduce((s, r) => ((s[r.result] = (s[r.result] ?? 0) + 1), s), {});
console.log(JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), summary, results }, null, 2));
