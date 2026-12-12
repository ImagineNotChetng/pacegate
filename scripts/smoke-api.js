// API smoke test against a running server (used by CI on the Docker image). No CLI enroll: it drives the same HTTP
// calls the dashboard and the hooks make. Usage: node scripts/smoke-api.js <base-url> <admin-username> <admin-password>
import assert from 'node:assert/strict';

const [base = 'http://127.0.0.1:8787', username = 'admin', password = process.env.ADMIN_PASSWORD] = process.argv.slice(2);
let cookie = '';

async function call(method, path, body, { token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  else { if (cookie) headers.Cookie = cookie; if (method !== 'GET') headers['X-Pacegate'] = '1'; }
  const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const setCookie = r.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: r.status, json };
}
const ok = (r, status, what) => { assert.equal(r.status, status, `${what}: HTTP ${r.status} ${JSON.stringify(r.json)}`); return r.json; };

ok(await call('GET', '/api/users'), 401, 'admin API without a session');
ok(await call('POST', '/api/auth/login', { username, password }), 200, 'login');
const user = ok(await call('POST', '/api/users', { name: 'Smoke Test' }), 201, 'create developer');
const code = ok(await call('POST', `/api/users/${user.id}/enroll-codes`), 201, 'enroll code');
const dev = ok(await call('POST', '/api/v1/enroll', { code: code.code, device: { hostname: 'ci', platform: 'linux' } }), 201, 'enroll (API)');
ok(await call('POST', '/api/v1/enroll', { code: code.code }), 400, 'enroll code is single use');

let d = ok(await call('POST', '/api/v1/decide', { event: 'prompt', session_id: 'smoke-1' }, { token: dev.device_token }), 200, 'decide');
assert.equal(d.decision, 'allow');

// One reply's usage: 1M Haiku 4.5 input tokens = $1.00 estimated.
const rec = { id: 'msg_smoke_1', request_id: 'req_smoke_1', session_id: 'smoke-1', sidechain: false, model: 'claude-haiku-4-5', ts: new Date().toISOString(),
  input_tokens: 1_000_000, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, cache_creation_1h_tokens: 0, web_search_requests: 0 };
const u = ok(await call('POST', '/api/v1/usage', { records: [rec] }, { token: dev.device_token }), 200, 'usage');
assert.equal(u.accepted, 1);
assert.equal(ok(await call('POST', '/api/v1/usage', { records: [rec] }, { token: dev.device_token }), 200, 'usage repeat').duplicates, 1);

ok(await call('POST', '/api/budgets', { scope: 'user', subject_id: user.id, metric: 'usd', period: 'day', limit: 0.5 }), 201, 'budget');
d = ok(await call('POST', '/api/v1/decide', { event: 'prompt', session_id: 'smoke-1' }, { token: dev.device_token }), 200, 'decide over budget');
assert.equal(d.decision, 'block'); assert.match(d.reason, /budget reached/);

const me = ok(await call('GET', '/api/v1/me', undefined, { token: dev.device_token }), 200, 'me');
assert.equal(me.usage.day.requests, 1);
const ov = ok(await call('GET', '/api/overview'), 200, 'overview');
assert.ok(ov.estimated);

const rv = await call('DELETE', `/api/devices/${dev.device_id}`);
assert.ok(rv.status === 200 || rv.status === 204, `revoke: HTTP ${rv.status}`);
ok(await call('POST', '/api/v1/decide', { event: 'prompt' }, { token: dev.device_token }), 401, 'revoked token');
console.log('API smoke: ok');
