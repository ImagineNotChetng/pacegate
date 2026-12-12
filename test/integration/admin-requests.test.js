// Dashboard API requests (12 Dec 2026): admin budget labels, activity type filter, warn events from decide,
// static caching, admin password reset, demo seed.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, client, adminClient, enrolledUser, usageRecord, postUsage, tmp, runCli } from '../helpers.js';
import { createApp } from '../../src/server/app.js';
import { resetAdminPassword } from '../../src/server/admin-cli.js';
import { seed } from '../../src/server/demo-seed.js';

const BIN = join(import.meta.dirname, '..', '..', 'bin', 'pacegate.js');
let app, admin;
before(async () => { app = await startApp(); admin = await adminClient(app); });
after(async () => { await app.close(); });

const decide = async (token, body) => {
  const r = await fetch(`${app.url}/api/v1/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};

test('budget labels: "Personal" on admin endpoints and alerts, "Your budget" for the developer', async () => {
  const d = await enrolledUser(app, admin, { name: 'Labels', budget: { metric: 'usd', period: 'day', limit: 10 } });
  await postUsage(app, d.token, usageRecord({ cost: 11 }));
  const u = await admin.get(`/api/users/${d.userId}`);
  assert.equal(u.json.budgets[0].label, 'Personal · $10.00/day');
  assert.ok((await admin.get('/api/users')).json.items.find((x) => x.id === d.userId).budgets[0].label.startsWith('Personal'));
  const ov = await admin.get('/api/overview');
  assert.equal(ov.json.near_limit.find((x) => x.user_id === d.userId).budget.label, 'Personal · $10.00/day');
  const r = await decide(d.token, { event: 'prompt' });
  assert.equal(r.json.budgets[0].label, 'Your budget · $10.00/day');
  assert.match(r.json.reason, /\(Your budget · \$10\.00\/day\)/);
  const acts = (await admin.get(`/api/activity?user_id=${d.userId}`)).json.items;
  assert.ok(acts.length && acts.every((a) => !/Your budget/.test(a.message)), acts.map((a) => a.message).join(' | '));
});

test('activity ?types= filter', async () => {
  const d = await enrolledUser(app, admin, { name: 'Typed', budget: { metric: 'usd', period: 'day', limit: 1 } });
  await postUsage(app, d.token, usageRecord({ cost: 2 }));
  const all = (await admin.get(`/api/activity?user_id=${d.userId}`)).json.items.map((a) => a.type);
  assert.ok(all.includes('enroll') && all.includes('block'), all.join());
  const only = (await admin.get(`/api/activity?user_id=${d.userId}&types=block,warn`)).json.items.map((a) => a.type);
  assert.deepEqual([...new Set(only)].sort(), ['block']);
  assert.equal((await admin.get('/api/activity?types=block,nope')).status, 400);
  assert.equal((await admin.get('/api/activity?types=,')).status, 400);
});

test('decide records a warn row once per budget window when a warning starts without new usage', async () => {
  const d = await enrolledUser(app, admin, { name: 'Warned', budget: { metric: 'usd', period: 'day', limit: 100 } });
  await postUsage(app, d.token, usageRecord({ cost: 5 }));
  const warns = async () => (await admin.get(`/api/activity?user_id=${d.userId}&types=warn`)).json.items;
  assert.equal((await warns()).length, 0);
  // The admin lowers the limit: usage alone did not cross it, the next prompt does.
  const b = (await admin.get('/api/budgets')).json.items.find((x) => x.subject_id === d.userId);
  await admin.patch(`/api/budgets/${b.id}`, { limit: 6 });
  for (let i = 0; i < 3; i++) assert.equal((await decide(d.token, { event: 'prompt' })).json.decision, 'warn');
  await postUsage(app, d.token, usageRecord({ cost: 0.1 })); // ingest-time crossing uses the same key: no second row
  const w = await warns();
  assert.equal(w.length, 1, 'one warn row, not one per prompt');
  assert.match(w[0].message, /^Warned is at 8\d% of Personal · \$6\.00\/day \(\$5\.\d\d \/ \$6\.00 estimated\)$/);
  // status reads (GET /api/v1/me) never write activity
  await fetch(`${app.url}/api/v1/me`, { headers: { Authorization: `Bearer ${d.token}` } });
  assert.equal((await warns()).length, 1);
});

test('static dashboard: index.html revalidates (ETag, 304) and a rebuilt dist is served without a restart', async () => {
  const t = tmp();
  const dist = join(t.dir, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><script src="./assets/a-1.js"></script>');
  writeFileSync(join(dist, 'assets', 'a-1.js'), 'console.log(1)');
  const s = await startApp({ distDir: dist });
  try {
    let r = await fetch(`${s.url}/users/7`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    const etag = r.headers.get('etag');
    assert.ok(etag);
    assert.match(await r.text(), /a-1\.js/);
    r = await fetch(`${s.url}/`, { headers: { 'If-None-Match': etag } });
    assert.equal(r.status, 304);
    r = await fetch(`${s.url}/assets/a-1.js`);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    r = await fetch(`${s.url}/assets/a-1.js`, { headers: { 'If-None-Match': r.headers.get('etag') } });
    assert.equal(r.status, 304);
    // rebuild while running
    writeFileSync(join(dist, 'index.html'), '<!doctype html><script src="./assets/a-2.js"></script><!-- longer -->');
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dist, 'index.html'), later, later);
    r = await fetch(`${s.url}/`, { headers: { 'If-None-Match': etag } });
    assert.equal(r.status, 200);
    assert.notEqual(r.headers.get('etag'), etag);
    assert.match(await r.text(), /a-2\.js/);
    assert.equal((await fetch(`${s.url}/assets/missing-9.js`)).status, 404);
  } finally {
    await s.close();
    t.cleanup();
  }
});

test('admin password reset (server host): new password works, old fails, sessions end, audited', async () => {
  const c2 = client(app);
  await admin.post('/api/admins', { username: 'forgetful', password: 'first-password-1' });
  assert.equal((await c2.post('/api/auth/login', { username: 'forgetful', password: 'first-password-1' })).status, 200);
  assert.equal((await c2.get('/api/auth/me')).status, 200);
  const r = await resetAdminPassword(app.db, 'forgetful', { actor: 'test@host' });
  assert.ok(r.password.length >= 20);
  assert.equal((await c2.get('/api/auth/me')).status, 401, 'sessions ended');
  const c3 = client(app);
  assert.equal((await c3.post('/api/auth/login', { username: 'forgetful', password: 'first-password-1' })).status, 401);
  assert.equal((await c3.post('/api/auth/login', { username: 'forgetful', password: r.password })).status, 200);
  const a = (await admin.get('/api/audit')).json.items.find((x) => x.action === 'admin.password_reset');
  assert.equal(a.admin_id, null);
  assert.equal(a.details.username, 'forgetful');
  assert.equal(a.details.via, 'cli');
  await assert.rejects(resetAdminPassword(app.db, 'nobody'), /No admin named "nobody"\. Admins: admin, forgetful/);
});

test('`pacegate admin reset-password` CLI against a data directory', async () => {
  const t = tmp();
  try {
    const a = await createApp({ dbFile: join(t.dir, 'pacegate.db'), adminPassword: 'original-pass-1', log: () => {} });
    await a.close();
    let r = await runCli(BIN, ['admin', 'reset-password', 'admin', '--data', t.dir]);
    assert.equal(r.code, 0, r.stderr);
    const pw = /^\s+(\S{20,})$/m.exec(r.stdout)?.[1];
    assert.ok(pw, r.stdout);
    const b = await startApp({ dbFile: join(t.dir, 'pacegate.db') });
    try {
      assert.equal((await client(b).post('/api/auth/login', { username: 'admin', password: pw })).status, 200);
    } finally { await b.close(); }
    r = await runCli(BIN, ['admin', 'reset-password', 'ghost', '--data', t.dir]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /No admin named "ghost"/);
    r = await runCli(BIN, ['admin', 'reset-password', 'admin', '--data', join(t.dir, 'missing')]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /No Pacegate database/);
    assert.equal((await runCli(BIN, ['admin'])).code, 2);
  } finally { t.cleanup(); }
});

test('demo seed: fictional data through the real paths, refused on a non-empty database', async () => {
  const a = await createApp({ dbFile: ':memory:', log: () => {} });
  try {
    const out = await seed(a, { password: 'demo-password-123' });
    assert.ok(out.requests > 1000);
    const c = client({ url: `http://127.0.0.1:${a.server.address().port}` });
    assert.equal((await c.post('/api/auth/login', { username: 'admin', password: 'demo-password-123' })).status, 200);
    const users = (await c.get('/api/users')).json.items;
    const state = Object.fromEntries(users.map((u) => [u.name, u.state]));
    assert.equal(state['Priya Natarajan'], 'block');
    assert.equal(state['Tomás Ortega'], 'warn');
    assert.equal(state['Samuel Okafor'], 'paused');
    const types = new Set((await c.get('/api/activity?limit=100')).json.items.map((x) => x.type));
    for (const t of ['enroll', 'block', 'warn', 'model_denied', 'pause']) assert.ok(types.has(t), t);
    const src = a.db.all('SELECT DISTINCT query_source AS q FROM requests').map((x) => x.q).sort();
    assert.deepEqual(src, ['compact', 'main', 'subagent']);
    assert.ok(a.db.get("SELECT COUNT(*) AS n FROM requests WHERE price_source = 'unknown'").n > 0);
    assert.ok(a.db.get('SELECT MIN(ts) AS t FROM requests').t < Date.now() - 20 * 86400_000, 'history is backdated');
    await assert.rejects(seed(a, { password: 'demo-password-123' }), /only runs on an empty database/);
  } finally { await a.close(); }
});
