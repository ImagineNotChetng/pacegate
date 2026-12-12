import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../src/server/app.js';

export const FIXTURES = join(import.meta.dirname, 'fixtures');
export const fixture = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));

export function tmp(prefix = 'pacegate-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function startApp(opts = {}) {
  const app = await createApp({ dbFile: ':memory:', distDir: join(tmpdir(), 'pacegate-no-dist'), log: () => {}, ...opts });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  app.url = `http://127.0.0.1:${app.server.address().port}`;
  return app;
}

/** Tiny client with a cookie jar. */
export function client(app) {
  let cookie = null;
  const c = async (method, path, body, { headers = {}, raw = false, csrf = true } = {}) => {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    if (csrf && method !== 'GET') h['X-Pacegate'] = '1';
    let payload;
    if (body !== undefined) { payload = typeof body === 'string' ? body : JSON.stringify(body); h['Content-Type'] ??= 'application/json'; }
    const res = await fetch(app.url + path, { method, headers: h, body: payload, redirect: 'manual' });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? null : sc.split(';')[0];
    if (raw) return res;
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  c.get = (p, o) => c('GET', p, undefined, o);
  c.post = (p, b, o) => c('POST', p, b ?? {}, o);
  c.patch = (p, b, o) => c('PATCH', p, b, o);
  c.del = (p, o) => c('DELETE', p, undefined, o);
  c.cookie = () => cookie;
  return c;
}

export async function adminClient(app, tz = 'UTC') {
  const c = client(app);
  const r = await c.post('/api/setup', { setup_token: app.setupToken, username: 'admin', password: 'correct-horse-1', org_name: 'Acme', timezone: tz, licensed_confirm: true });
  if (r.status !== 201) throw new Error(`setup failed ${r.status} ${r.text}`);
  return c;
}

/** create user (+ optional budget) and enroll a device through the API; returns { userId, token } */
export async function enrolledUser(app, admin, { name = 'Dana', budget, team_id } = {}) {
  const u = await admin.post('/api/users', { name, team_id });
  if (budget) await admin.post('/api/budgets', { scope: 'user', subject_id: u.json.id, ...budget });
  const code = await admin.post(`/api/users/${u.json.id}/enroll-codes`);
  const e = await fetch(`${app.url}/api/v1/enroll`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.json.code, device: { hostname: 'test-host', platform: 'linux' } }) });
  const j = await e.json();
  return { userId: u.json.id, token: j.device_token, deviceId: j.device_id, code: code.json.code };
}

export function apiRequestLog({ cost = 1.5, model = 'claude-sonnet-4-6', session = 'sess-1', requestId = `req-${Math.random()}`, input = 1000, output = 100 } = {}) {
  return {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
      scopeLogs: [{ scope: { name: 'com.anthropic.claude_code.events' }, logRecords: [{
        timeUnixNano: String(Date.now() * 1e6),
        body: { stringValue: 'claude_code.api_request' },
        attributes: [
          { key: 'session.id', value: { stringValue: session } },
          { key: 'event.name', value: { stringValue: 'api_request' } },
          { key: 'model', value: { stringValue: model } },
          { key: 'cost_usd', value: { doubleValue: cost } },
          { key: 'cost_usd_micros', value: { intValue: String(Math.round(cost * 1e6)) } },
          { key: 'input_tokens', value: { intValue: String(input) } },
          { key: 'output_tokens', value: { intValue: output } },
          { key: 'cache_read_tokens', value: { intValue: 0 } },
          { key: 'cache_creation_tokens', value: { intValue: 0 } },
          { key: 'request_id', value: { stringValue: requestId } },
          { key: 'prompt', value: { stringValue: 'SECRET PROMPT TEXT' } },
        ],
      }] }],
    }],
  };
}

export async function postOtlp(app, token, path, payload, headers = {}) {
  const r = await fetch(app.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }, body: typeof payload === 'string' ? payload : JSON.stringify(payload) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

/** Run a CLI command as a child process. */
export function runCli(bin, args, { input = '', env = {}, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const c = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    c.stdout.on('data', (d) => { stdout += d; });
    c.stderr.on('data', (d) => { stderr += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), timeout);
    c.on('close', (code) => { clearTimeout(t); resolve({ code, stdout, stderr, ms: Date.now() - t0 }); });
    c.stdin.end(input);
  });
}
