// Times one account's sign-in and six GET /api/data calls (first and warm median), as used in the
// API and growth measurements. Run against the test API only.
//   QA_PASSWORD=... node single-request.mjs http://localhost:5310 perf.user1@perf.test
const [,, base, email] = process.argv;
const H = { 'X-IST-Client': 'qa', 'Content-Type': 'application/json' };
let t = performance.now();
const r = await fetch(base + '/api/session', { method: 'POST', headers: H, body: JSON.stringify({ email, password: process.env.QA_PASSWORD }) });
const login = performance.now() - t;
const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
const times = []; let bytes = 0, tasks = 0;
for (let i = 0; i < 6; i++) {
  t = performance.now();
  const d = await fetch(base + '/api/data', { headers: { Cookie: cookie } });
  const text = await d.text(); times.push(performance.now() - t); bytes = text.length; tasks = JSON.parse(text).tasks.length;
}
console.log(email, `login ${login.toFixed(0)} ms | /api/data: tasks ${tasks}, ${(bytes/1048576).toFixed(2)} MB, first ${times[0].toFixed(0)} ms, warm median ${times.slice(1).sort((a,b)=>a-b)[2].toFixed(0)} ms`);
