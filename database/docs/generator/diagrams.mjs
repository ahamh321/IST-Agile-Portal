// Builds the Mermaid diagrams from the live database's structure (meta.json) and renders each
// to a PNG with headless Chrome. Usage: node diagrams.mjs <docgen dir>
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = process.argv[2];
const meta = JSON.parse(readFileSync(join(DIR, 'meta.json'), 'utf8').replace(/^\uFEFF/, ''));
export const AREAS = JSON.parse(readFileSync(join(DIR, 'areas.json'), 'utf8'));

const columnsOf = (table) => meta.columns.filter((c) => c.tableName === table);
const fks = meta.foreignKeys;
const fkCols = new Set(fks.map((f) => `${f.childTable}.${f.childColumn}`));
const uniqueCols = new Set(
  meta.indexes.filter((i) => i.isUnique && !i.isPk && !i.filter && !i.cols.includes(',')).map((i) => `${i.tableName}.${i.cols}`),
);
const typeOf = (c) => {
  if (['varchar', 'nvarchar', 'varbinary', 'char', 'binary'].includes(c.type)) {
    const len = c.maxLength === -1 ? 'max' : c.type.startsWith('n') ? c.maxLength / 2 : c.maxLength;
    return `${c.type}(${len})`;
  }
  if (['datetime2', 'time'].includes(c.type)) return `${c.type}(${c.scale})`;
  return c.type;
};
const pkOf = (table) => columnsOf(table).filter((c) => c.isPk);
const oneToOne = (f) => {
  const pk = pkOf(f.childTable);
  return pk.length === 1 && pk[0].col === f.childColumn;
};
const rel = (f) => {
  const parent = f.nullable ? '|o' : '||';
  const child = oneToOne(f) ? 'o|' : 'o{';
  return `  ${f.parentTable} ${parent}--${child} ${f.childTable} : "${f.childColumn}"`;
};

function entity(table, full) {
  const cols = full ? columnsOf(table) : pkOf(table);
  const lines = cols.map((c) => {
    const keys = [c.isPk ? 'PK' : null, fkCols.has(`${table}.${c.col}`) ? 'FK' : null, !c.isPk && uniqueCols.has(`${table}.${c.col}`) ? 'UK' : null].filter(Boolean);
    const note = c.nullable ? '"null"' : '';
    return `    ${typeOf(c)} ${c.col} ${keys.join(', ')} ${note}`.trimEnd();
  });
  return `  ${table} {\n${lines.join('\n')}\n  }`;
}

/** An area: its tables in full, the tables they point to (key only), and the relations between them. */
function areaDiagram(area) {
  const own = new Set(area.tables);
  const related = fks.filter((f) => own.has(f.childTable) || (own.has(f.parentTable) && (area.inbound ?? []).includes(f.childTable)));
  const others = new Set(related.flatMap((f) => [f.childTable, f.parentTable]).filter((t) => !own.has(t)));
  return ['erDiagram', ...area.tables.map((t) => entity(t, true)), ...[...others].sort().map((t) => entity(t, false)), ...related.map(rel)].join('\n');
}

/** The business relations: links to people (who created, who has it...) are in the area diagrams. */
export const PEOPLE_TABLES = ['Users', 'Roles'];
function overview() {
  const core = fks.filter((f) => !PEOPLE_TABLES.includes(f.parentTable));
  const tables = [...new Set(core.flatMap((f) => [f.childTable, f.parentTable]))].sort();
  const lines = tables.map((t) => `  ${t} {\n    ${typeOf(pkOf(t)[0])} ${pkOf(t)[0].col} PK\n  }`);
  return ['erDiagram', '  direction LR', ...lines, ...core.map(rel)].join('\n');
}

const STATES = `stateDiagram-v2
  direction LR
  [*] --> PendingApproval : Tech Support creates
  [*] --> Assigned : a Manager creates (skips approval)
  PendingApproval --> Assigned : a Manager approves and assigns
  PendingApproval --> Rejected : a Manager rejects (reason)
  Assigned --> InProgress : the assignee confirms
  Assigned --> OnHold : confirmed while another task is in progress
  InProgress --> OnHold : a Manager puts it on hold
  OnHold --> InProgress : a Manager resumes it
  InProgress --> Done : the assignee marks it done
  Rejected --> [*]
  Done --> [*]
  PendingApproval : Pending Approval
  InProgress : In Progress
  OnHold : On Hold`;

const SESSION = `sequenceDiagram
  autonumber
  participant B as Browser
  participant A as API
  participant D as SQL Server
  B->>A: POST /api/session (email, password, X-IST-Client)
  A->>D: LoginAttempts: is the email locked?
  A->>D: Users: find by email
  A->>A: PBKDF2-SHA256 check (decoy hash if no such email)
  alt wrong password or unknown email
    A->>D: LoginAttempts: one more failure (5 = locked 5 min)
    A-->>B: 400 invalid-credentials
  else right password
    A->>D: UserSessions: insert SHA-256 of a random 256-bit token
    A-->>B: 200 user + Set-Cookie ist_session (HttpOnly, Secure, SameSite=Strict)
  end
  B->>A: GET /api/data (cookie)
  A->>D: UserSessions: hash matches, not expired, not idle 8 h, user active
  A-->>B: 200 what this user may see`;

const diagrams = [
  { id: 'overview', title: 'All tables and relations', source: overview(), width: 1600, direction: 'LR' },
  ...AREAS.map((a) => ({ id: a.id, title: a.title, source: areaDiagram(a), width: a.width ?? 1800 })),
  { id: 'task-states', title: 'Task statuses', source: STATES, width: 1500 },
  { id: 'sign-in', title: 'Signing in', source: SESSION, width: 1300 },
];

// ------------------------------------------------------------------ render with headless Chrome
const out = join(DIR, 'img');
mkdirSync(out, { recursive: true });
for (const d of diagrams) writeFileSync(join(out, `${d.id}.mmd`), d.source);
const html = `<!doctype html><html><head><meta charset="utf-8"><script src="${pathToFileURL(join(DIR, 'node_modules/mermaid/dist/mermaid.min.js'))}"></script>
<style>body{margin:0;background:#fff;font-family:Segoe UI,Arial} #c{display:inline-block;padding:24px}</style></head><body><div id="c"></div></body></html>`;
writeFileSync(join(out, 'render.html'), html);

const PROFILE = join(DIR, 'chrome-profile');
const PORT = 9700 + Math.floor(Math.random() * 100);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--allow-file-access-from-files', 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 200 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { await sleep(150); } }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
let next = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const id = ++next; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => { const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails).slice(0, 600)); return res.result?.result?.value; };

await send('Page.enable');
const results = [];
for (const d of diagrams) {
  await send('Emulation.setDeviceMetricsOverride', { width: d.width, height: 1000, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(join(out, 'render.html')).href });
  for (let i = 0; i < 100 && !(await evaluate('!!window.mermaid')); i++) await sleep(100);
  const size = await evaluate(`(async () => {
    mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict', maxTextSize: 200000, maxEdges: 1000,
      er: { useMaxWidth: false, layoutDirection: ${JSON.stringify(d.direction ?? 'TB')}, minEntityWidth: 90, fontSize: 13 }, state: { useMaxWidth: false }, sequence: { useMaxWidth: false } });
    const { svg } = await mermaid.render('d', ${JSON.stringify(d.source)});
    document.getElementById('c').innerHTML = svg;
    const box = document.getElementById('c').getBoundingClientRect();
    return { width: Math.ceil(box.width), height: Math.ceil(box.height) };
  })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: Math.max(size.width, 200), height: size.height, deviceScaleFactor: 2, mobile: false });
  await sleep(200);
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 } });
  writeFileSync(join(out, `${d.id}.png`), Buffer.from(shot.result.data, 'base64'));
  results.push({ id: d.id, title: d.title, width: size.width, height: size.height });
}
writeFileSync(join(out, 'diagrams.json'), JSON.stringify(results, null, 1));
console.log(results.map((r) => `${r.id} ${r.width}x${r.height}`).join('\n'));
ws.close(); chrome.kill(); await sleep(800);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
process.exit(0);
