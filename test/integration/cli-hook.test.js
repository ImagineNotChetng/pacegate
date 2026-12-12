import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { startApp, adminClient, apiRequestLog, postOtlp, tmp, runCli } from '../helpers.js';
import { runEnroll } from '../../src/cli/enroll.js';
import { runUninstall } from '../../src/cli/uninstall.js';
import { render, fallback, toolVerdict } from '../../src/cli/hook.js';

const REPO_BIN = join(import.meta.dirname, '..', '..', 'bin', 'pacegate.js');
let app, admin, t, managed, bin, home, userId, token, cfgPath;
const original = {
  permissions: { deny: ['WebFetch'] },
  hooks: { Stop: [{ hooks: [{ type: 'command', command: '/opt/acme/stop.sh' }] }] },
  statusLine: { type: 'command', command: 'echo ACME' },
};

before(async () => {
  app = await startApp();
  admin = await adminClient(app);
  t = tmp();
  managed = join(t.dir, 'managed');
  home = join(t.dir, 'home');
  mkdirSync(managed, { recursive: true }); mkdirSync(home, { recursive: true });
  writeFileSync(join(managed, 'managed-settings.json'), JSON.stringify(original));
  const u = await admin.post('/api/users', { name: 'Hooky' });
  userId = u.json.id;
  const code = await admin.post(`/api/users/${userId}/enroll-codes`);
  await runEnroll([app.url, code.json.code, '--yes', '--managed-dir', managed], { log: () => {} });
  bin = join(managed, 'pacegate', 'app', 'bin', 'pacegate.js');
  cfgPath = join(managed, 'pacegate', 'config.json');
  token = JSON.parse(readFileSync(cfgPath, 'utf8')).device_token;
});
after(async () => { await app.close(); t.cleanup(); });

const hook = (kind, input = {}, extra = {}) => runCli(bin, ['hook', kind], { input: JSON.stringify({ session_id: 'sess-A', ...input }), env: { HOME: home }, ...extra });
const setCfg = (patch) => { const c = JSON.parse(readFileSync(cfgPath, 'utf8')); writeFileSync(cfgPath, JSON.stringify({ ...c, ...patch })); };
const clearCache = () => { const p = join(home, process.platform === 'darwin' ? 'Library/Caches/pacegate' : '.cache/pacegate', 'state.json'); if (existsSync(p)) writeFileSync(p, '{}'); };

test('enroll wrote a self-contained runtime and merged managed settings', () => {
  const ms = JSON.parse(readFileSync(join(managed, 'managed-settings.json'), 'utf8'));
  assert.deepEqual(ms.permissions, original.permissions);
  assert.equal(ms.hooks.Stop[0].hooks[0].command, '/opt/acme/stop.sh');
  assert.ok(ms.hooks.UserPromptSubmit[0].hooks[0].command.startsWith(`"${process.execPath}" "${bin}"`));
  assert.equal(ms.env.OTEL_EXPORTER_OTLP_ENDPOINT, app.url);
  assert.equal(ms.env.OTEL_EXPORTER_OTLP_HEADERS, `Authorization=Bearer ${token}`);
  assert.equal(ms.allowManagedHooksOnly, undefined);
  assert.ok(existsSync(bin));
  assert.ok(!existsSync(join(managed, 'pacegate', 'app', 'src', 'server')), 'server code is not copied');
  assert.equal(statSync(cfgPath).mode & 0o777, 0o644);
  assert.ok(existsSync(join(managed, 'pacegate', 'backup')));
});

test('hook prompt: allow (silent), warn (systemMessage), block (decision)', async () => {
  let r = await hook('prompt', { prompt: 'hi' });
  assert.equal(r.code, 0); assert.equal(r.stdout, '');
  const b = await admin.post('/api/budgets', { scope: 'user', subject_id: userId, metric: 'usd', period: 'day', limit: 10 });
  await postOtlp(app, token, '/v1/logs', apiRequestLog({ cost: 9 }));
  r = await hook('prompt');
  assert.match(JSON.parse(r.stdout).systemMessage, /90% of your \$10\.00\/day/);
  await postOtlp(app, token, '/v1/logs', apiRequestLog({ cost: 2 }));
  r = await hook('prompt');
  const out = JSON.parse(r.stdout);
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /Daily budget reached/);
  // tool: fresh cache for this session -> deny without network
  r = await hook('tool', { tool_name: 'Bash' });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
  await admin.del(`/api/budgets/${b.json.id}`);
  clearCache();
  r = await hook('tool', { tool_name: 'Bash' });
  assert.equal(r.stdout, '');
});

test('hook model-switch denies disallowed models; session-start shows the notice once', async () => {
  await admin.patch(`/api/users/${userId}`, { allowed_models: ['sonnet'] });
  let r = await hook('model-switch', { from_model: 'claude-sonnet-4-6', to_model: 'claude-opus-4-7' });
  const o = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(o.hookEventName, 'PreModelSwitch'); assert.equal(o.permissionDecision, 'deny');
  r = await hook('model-switch', { to_model: 'claude-sonnet-4-6' });
  assert.equal(r.stdout, '');
  await admin.patch(`/api/users/${userId}`, { allowed_models: null });
  clearCache();
  r = await hook('session-start', { source: 'startup' });
  assert.match(JSON.parse(r.stdout).systemMessage, /monitors Claude Code usage metadata/);
  r = await hook('session-start', { source: 'startup' });
  assert.equal(r.stdout, '', 'notice only once');
});

test('server unreachable: fail open by default, closed in strict; bounded latency', async () => {
  const goodUrl = JSON.parse(readFileSync(cfgPath, 'utf8')).server_url;
  const dead = createServer(); await new Promise((r) => dead.listen(0, '127.0.0.1', r));
  const deadUrl = `http://127.0.0.1:${dead.address().port}`; dead.close();
  try {
    clearCache();
    setCfg({ server_url: deadUrl });
    let r = await hook('prompt');
    assert.equal(r.stdout, '', 'open: allow');
    setCfg({ strict: true });
    r = await hook('prompt');
    assert.equal(JSON.parse(r.stdout).decision, 'block');
    assert.match(JSON.parse(r.stdout).reason, /strict mode/);
    // non-routable address: total time stays near the 1.5 s budget (v1 took 5 s)
    setCfg({ server_url: 'http://10.255.255.1:81', strict: false });
    r = await hook('prompt');
    assert.equal(r.stdout, '');
    assert.ok(r.ms < 2600, `took ${r.ms} ms`);
    // HTML 502 from a proxy -> fail mode, not a blank block
    const bad = createServer((req, res) => { res.writeHead(502, { 'Content-Type': 'text/html' }); res.end('<h1>Bad gateway</h1>'); });
    await new Promise((res) => bad.listen(0, '127.0.0.1', res));
    setCfg({ server_url: `http://127.0.0.1:${bad.address().port}` });
    r = await hook('prompt');
    assert.equal(r.stdout, '');
    setCfg({ strict: true });
    r = await hook('prompt');
    assert.equal(JSON.parse(r.stdout).decision, 'block');
    bad.close();
  } finally { setCfg({ server_url: goodUrl, strict: false }); clearCache(); }
});

test('revoked device: open mode allows silently, strict blocks with a clear reason', async () => {
  const u = await admin.post('/api/users', { name: 'Revoked' });
  const code = await admin.post(`/api/users/${u.json.id}/enroll-codes`);
  const t2 = tmp(); const m2 = join(t2.dir, 'm');
  try {
    await runEnroll([app.url, code.json.code, '--yes', '--managed-dir', m2], { log: () => {} });
    const b2 = join(m2, 'pacegate', 'app', 'bin', 'pacegate.js');
    const dev = (await admin.get(`/api/devices?user_id=${u.json.id}`)).json.items[0];
    await admin.del(`/api/devices/${dev.id}`);
    let r = await runCli(b2, ['hook', 'prompt'], { input: '{}', env: { HOME: home } });
    assert.equal(r.stdout, '');
    const c2 = join(m2, 'pacegate', 'config.json');
    writeFileSync(c2, JSON.stringify({ ...JSON.parse(readFileSync(c2, 'utf8')), strict: true }));
    r = await runCli(b2, ['hook', 'prompt'], { input: '{}', env: { HOME: home } });
    const o = JSON.parse(r.stdout);
    assert.equal(o.decision, 'block');
    assert.match(o.reason, /revoked/);
  } finally { t2.cleanup(); clearCache(); }
});

test('not enrolled / garbage stdin / unknown hook: never interferes', async () => {
  const r = await runCli(REPO_BIN, ['hook', 'prompt'], { input: 'not json', env: { HOME: home } });
  assert.equal(r.code, 0);
  if (!existsSync('/Library/Application Support/ClaudeCode/pacegate/config.json') && !existsSync('/etc/claude-code/pacegate/config.json')) assert.equal(r.stdout, '');
  const r2 = await runCli(bin, ['hook', 'bogus'], { input: '{}', env: { HOME: home } });
  assert.equal(r2.code, 0); assert.equal(r2.stdout, '');
});

test('statusline wraps the previous status line; status shows self-view', async () => {
  await postOtlp(app, token, '/v1/logs', apiRequestLog({ cost: 0.5 }));
  await hook('prompt');
  const s = await runCli(bin, ['statusline'], { input: '{"session_id":"sess-A"}', env: { HOME: home } });
  assert.match(s.stdout, /^ACME \| .*today/);
  const st = await runCli(bin, ['status'], { env: { HOME: home } });
  assert.equal(st.code, 0);
  assert.match(st.stdout, /Pacegate · Acme · Hooky/);
  assert.match(st.stdout, /What your organization sees/);
  assert.match(st.stdout, /Not collected: prompts/);
});

test('enroll: needs admin rights, refuses another OTLP collector, --yes required when non-interactive', async () => {
  if (process.getuid && process.getuid() !== 0) {
    const r = await runCli(REPO_BIN, ['enroll', app.url, 'PG-XXXX', '--yes'], { env: { HOME: home } });
    assert.equal(r.code, 1); assert.match(r.stderr, /needs admin rights.*sudo/s);
  }
  const t3 = tmp();
  try {
    writeFileSync(join(t3.dir, 'managed-settings.json'), JSON.stringify({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.corp.example' } }));
    const code = await admin.post(`/api/users/${userId}/enroll-codes`);
    await assert.rejects(runEnroll([app.url, code.json.code, '--yes', '--managed-dir', t3.dir], { log: () => {} }), /already send Claude Code telemetry/);
    const r = await runCli(REPO_BIN, ['enroll', app.url, code.json.code, '--managed-dir', join(t3.dir, 'x')], { env: { HOME: home } });
    assert.match(r.stdout, /Cancelled/); assert.equal(r.code, 1);
    await runEnroll([app.url, code.json.code, '--yes', '--replace-telemetry', '--managed-dir', t3.dir], { log: () => {} });
    const ms = JSON.parse(readFileSync(join(t3.dir, 'managed-settings.json'), 'utf8'));
    assert.equal(ms.env.OTEL_EXPORTER_OTLP_ENDPOINT, app.url);
    await runUninstall(['--yes', '--managed-dir', t3.dir], { log: () => {} });
    assert.deepEqual(JSON.parse(readFileSync(join(t3.dir, 'managed-settings.json'), 'utf8')), { env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.corp.example' } });
  } finally { t3.cleanup(); }
});

test('doctor --json reports the install, server-managed shadowing, and hook latency', async () => {
  mkdirSync(join(home, '.claude'), { recursive: true });
  let r = await runCli(bin, ['doctor', '--json'], { env: { HOME: home } });
  let res = JSON.parse(r.stdout);
  const find = (re) => res.find((x) => re.test(x.title));
  assert.equal(find(/^Enrolled as Hooky/).level, 'ok');
  assert.equal(find(/^Managed hooks:/).level, 'ok');
  assert.equal(find(/^Telemetry endpoint/).level, 'ok');
  assert.match(find(/^Server /).title, /up/);
  assert.equal(find(/^Last telemetry received/).level, 'ok');
  assert.match(find(/^Hook round trip/).title, /exit 0/);
  writeFileSync(join(home, '.claude', 'remote-settings.json'), JSON.stringify({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.corp.example' }, companyAnnouncements: ['x'] }));
  r = await runCli(bin, ['doctor', '--json'], { env: { HOME: home } });
  res = JSON.parse(r.stdout);
  assert.equal(r.code, 1);
  assert.equal(find(/server-managed settings outrank/).level, 'fail');
  assert.equal(find(/send telemetry to https:\/\/otel\.corp\.example/).level, 'fail');
  writeFileSync(join(home, '.claude', 'remote-settings.json'), JSON.stringify({ managedSourcesBehavior: 'merge', companyAnnouncements: ['x'] }));
  r = await runCli(bin, ['doctor', '--json'], { env: { HOME: home } });
  res = JSON.parse(r.stdout);
  assert.equal(find(/managedSourcesBehavior "merge"/).level, 'ok');
  writeFileSync(join(home, '.claude', 'remote-settings.json'), '{}');
});

test('PATH shim is written once and never overwrites a foreign file', async () => {
  const { installShim, removeShim } = await import('../../src/cli/enroll.js');
  const t4 = tmp();
  try {
    const shim = join(t4.dir, 'bin', 'pacegate');
    assert.equal(installShim('/usr/bin/node', '/x/pacegate.js', shim), shim);
    assert.match(readFileSync(shim, 'utf8'), /exec "\/usr\/bin\/node" "\/x\/pacegate.js" "\$@"/);
    assert.equal(statSync(shim).mode & 0o777, 0o755);
    removeShim(shim);
    assert.ok(!existsSync(shim));
    writeFileSync(shim, '#!/bin/sh\necho someone else');
    assert.equal(installShim('/usr/bin/node', '/x/pacegate.js', shim), null);
    removeShim(shim);
    assert.ok(existsSync(shim), 'foreign file kept');
  } finally { t4.cleanup(); }
});

test('uninstall restores the original managed settings and removes the runtime', async () => {
  await runUninstall(['--yes', '--managed-dir', managed], { log: () => {} });
  assert.deepEqual(JSON.parse(readFileSync(join(managed, 'managed-settings.json'), 'utf8')), original);
  assert.ok(!existsSync(join(managed, 'pacegate')));
});

test('hook output shapes (unit)', () => {
  assert.equal(render('prompt', 'allow', ''), null);
  assert.deepEqual(render('prompt', 'block', 'r'), { decision: 'block', reason: 'r' });
  assert.deepEqual(render('prompt', 'warn', 'w'), { systemMessage: 'w' });
  assert.equal(render('tool', 'warn', 'w'), null);
  assert.equal(render('model-switch', 'block', 'm').hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(toolVerdict({ tool_decision: 'block', tool_reason: 'x' }), { decision: 'block', reason: 'x' });
  assert.deepEqual(toolVerdict(null), { decision: 'allow', reason: '' });
  const now = Date.now();
  assert.equal(fallback('prompt', { fail_mode: 'open' }, {}, 'timeout', now).decision, 'allow');
  assert.equal(fallback('prompt', { strict: true }, {}, 'timeout', now).decision, 'block');
  assert.equal(fallback('prompt', { strict: true }, { decision: { decision: 'allow' }, fetched_at: now - 1000 }, 'timeout', now).decision, 'allow', 'grace after a recent allow');
  assert.equal(fallback('prompt', {}, { decision: { decision: 'block', reason: 'over' }, fetched_at: now - 1000 }, 'timeout', now).decision, 'block', 'recent block sticks');
  assert.equal(fallback('session-start', { strict: true }, {}, 'timeout', now).decision, 'allow');
});
