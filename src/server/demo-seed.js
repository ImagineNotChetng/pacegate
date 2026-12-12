// `pacegate demo-seed`: fill an EMPTY database with fictional demo data (README and dashboard screenshots, trying
// the dashboard). Everything goes through the real code paths: admin API calls over HTTP on a private loopback
// port, real device enrollment, real usage records priced by the server. Past days are ingested in-process with
// ingestUsage(now = that time), because the HTTP API always stamps usage with the receive time (anti-backdating).
// The last hour of usage and all policy events (warn, block, model denied, pause) go through the live HTTP API.
import { join } from 'node:path';
import { createApp } from './app.js';
import { ingestUsage } from './usage.js';
import { dataDirFrom, flagValue } from './index.js';
import { randomToken } from './auth.js';
import { estimateCost } from '../shared/pricing.js';
import { windowRange, zonedToUtc, zonedParts } from '../shared/windows.js';

const TZ = 'Europe/Berlin';
const DAYS = 34;
const M = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
  // Not in the price table on purpose: shows how unknown models are flagged and priced at the highest known rate.
  unknown: 'claude-sonnet-5-6',
};
const PROJECTS = ['api-gateway', 'mobile-app', 'billing-service', 'design-system', 'infra', 'search'];

// name, team, personal model rule, models used (weights), usual USD per workday, today's target
// (today: a fraction of a named budget, so the demo lands people in ok / warn / block states).
const PEOPLE = [
  { name: 'Aisha Rahman', team: 'Platform', mix: { opus: 2, sonnet: 5, haiku: 1 }, daily: 9, today: { usd: 14.5 }, devices: 2 },
  { name: 'Marco Bellini', team: 'Platform', mix: { sonnet: 6, haiku: 2 }, daily: 6, today: { usd: 4.2 }, strict: true },
  { name: 'Priya Natarajan', team: 'Mobile', mix: { sonnet: 6, haiku: 1 }, daily: 8, today: { usd: 12.6 } }, // personal $12/day: blocked
  { name: 'Jonas Weber', team: 'Platform', mix: { opus: 1, sonnet: 4, haiku: 2 }, daily: 5, today: { usd: 3.4 }, unknownToday: 3 },
  { name: 'Lena Hoffmann', team: 'Mobile', mix: { sonnet: 3, haiku: 3 }, daily: 3.5, today: { usd: 2.1 } },
  { name: 'Tomás Ortega', team: 'Platform', models: ['opus', 'sonnet'], mix: { opus: 4, sonnet: 3 }, daily: 9, today: { usd: 11.6 } }, // personal $14/day, warn at 70%
  { name: 'Mei Chen', team: 'Interns', mix: { haiku: 5, sonnet: 1 }, daily: 1.1, today: { tokens: 2_650_000 } }, // interns 3M tokens/day: warn
  { name: 'Samuel Okafor', team: 'Mobile', mix: { sonnet: 4, haiku: 3 }, daily: 4, today: { usd: 1.3 }, devices: 2, pause: 'Paused while we review the Q4 budget. Back on Monday.' },
  { name: 'Hana Kobayashi', team: null, mix: {}, daily: 0, today: null }, // added, code generated, not enrolled yet
];

export async function runDemoSeed(argv = [], env = process.env) {
  const dataDir = dataDirFrom(argv, env);
  const app = await createApp({ dbFile: join(dataDir, 'pacegate.db'), log: () => {} });
  try {
    const out = await seed(app, { username: flagValue(argv, 'username') || 'admin', password: flagValue(argv, 'password') || null });
    console.log(`Demo data written to ${join(dataDir, 'pacegate.db')}: ${out.users} developers, ${out.requests} requests over ${DAYS + 1} days (all fictional).`);
    if (out.password) console.log(`Admin sign-in: ${out.username} / ${out.password}`);
    console.log(`Start the server with: pacegate server --data ${dataDir}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

/** Seed an app created with createApp(). Refuses unless there are no developers, teams, budgets or usage. */
export async function seed(app, { username = 'admin', password = null, now = Date.now(), seedValue = 7 } = {}) {
  const { db } = app;
  for (const t of ['users', 'teams', 'budgets', 'requests']) {
    if (db.get(`SELECT COUNT(*) AS n FROM ${t}`).n > 0) throw new Error(`demo-seed only runs on an empty database (found rows in "${t}"). Use a new --data directory.`);
  }
  await new Promise((r, j) => { app.server.once('error', j); app.server.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(method !== 'GET' ? { 'X-Pacegate': '1' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get('set-cookie');
    if (sc && !headers.Authorization) cookie = sc.split(';')[0];
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };

  // Admin: first-run setup when there is none, else sign in with the given password.
  let newPassword = null;
  if (app.setupToken && !db.get('SELECT 1 AS x FROM admins LIMIT 1')) {
    newPassword = password || `demo-${randomToken(9)}`;
    await call('POST', '/api/setup', { setup_token: app.setupToken, username, password: newPassword, org_name: 'Northwind Labs', timezone: TZ, licensed_confirm: true });
  } else {
    if (!password) throw new Error('An admin already exists: pass --username and --password of that admin.');
    await call('POST', '/api/auth/login', { username, password });
    await call('PATCH', '/api/settings', { org_name: 'Northwind Labs', timezone: TZ, licensed_confirm: true });
  }
  await call('PATCH', '/api/settings', {
    collect_project: true,
    server_url: 'https://pacegate.northwind.example',
    notice: 'Northwind Labs monitors Claude Code usage metadata (estimated cost, tokens, model) to manage team budgets. No prompt text or file contents are collected. Run `pacegate status` to see your own usage.',
  });

  let rnd = seedValue;
  const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
  const pick = (mix) => {
    const entries = Object.entries(mix); const total = entries.reduce((s, [, w]) => s + w, 0);
    let x = rand() * total;
    for (const [k, w] of entries) { x -= w; if (x <= 0) return k; }
    return entries[0][0];
  };

  const T = {};
  for (const [name, allowed] of [['Platform', null], ['Mobile', ['sonnet', 'haiku']], ['Interns', ['haiku', 'sonnet']]]) {
    T[name] = (await call('POST', '/api/teams', { name, allowed_models: allowed })).id;
  }
  const U = {};
  for (const p of PEOPLE) {
    const email = p.name.toLowerCase().split(' ')[0].normalize('NFD').replace(/[^a-z]/g, '') + '@northwind.example';
    U[p.name] = (await call('POST', '/api/users', { name: p.name, email, team_id: p.team ? T[p.team] : null, allowed_models: p.models || null })).id;
  }
  const budget = (b) => call('POST', '/api/budgets', { warn_pct: null, hard: true, per_member: true, ...b });
  await budget({ scope: 'org', subject_id: null, metric: 'usd', period: 'month', limit: 400, hard: false });
  await budget({ scope: 'team', subject_id: T.Platform, metric: 'usd', period: 'day', limit: 25 });
  await budget({ scope: 'team', subject_id: T.Mobile, per_member: false, metric: 'usd', period: 'week', limit: 300, warn_pct: 75 });
  await budget({ scope: 'team', subject_id: T.Interns, metric: 'tokens', period: 'day', limit: 3_000_000, warn_pct: 80 });
  await budget({ scope: 'user', subject_id: U['Priya Natarajan'], metric: 'usd', period: 'day', limit: 12 });
  await budget({ scope: 'user', subject_id: U['Tomás Ortega'], metric: 'usd', period: 'day', limit: 14, warn_pct: 70 });

  // Devices: real enrollment codes + the real device enrollment endpoint.
  const enrolledAt = now - DAYS * 86400_000 - 3 * 3600_000;
  const dev = {};
  for (const p of PEOPLE) {
    const code = await call('POST', `/api/users/${U[p.name]}/enroll-codes`, {});
    if (!p.daily) continue; // Hana: code generated, not used yet
    const first = p.name.split(' ')[0].toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
    dev[p.name] = [];
    for (let k = 0; k < (p.devices || 1); k++) {
      const c = k ? (await call('POST', `/api/users/${U[p.name]}/enroll-codes`, {})).code : code.code;
      const r = await call('POST', '/api/v1/enroll', {
        code: c,
        device: { hostname: k ? `${first}-linux-ws` : `${first}-mbp`, platform: k ? 'linux' : 'darwin', os_user: first, claude_version: '2.1.346', pacegate_version: '2.0.0', strict: !!p.strict },
      });
      dev[p.name].push({ device_id: r.device_id, user_id: U[p.name], token: r.device_token });
    }
  }
  // The demo spans 5 weeks: date the enrollments (and their feed rows) to the start instead of "just now".
  const enrolledIso = new Date(enrolledAt).toISOString();
  db.run('UPDATE devices SET created_at = ?, last_seen_at = ?', enrolledIso, enrolledIso);
  db.run('UPDATE enroll_codes SET created_at = ?, used_at = ? WHERE used_at IS NOT NULL', enrolledIso, enrolledIso);
  db.run("UPDATE activity SET ts = ? WHERE type = 'enroll'", enrolledAt);
  db.run('UPDATE users SET created_at = ?', new Date(enrolledAt - 86400_000).toISOString());

  // ---------- usage ----------
  let seq = 0;
  const record = (p, model, kind, sessionId, project, ts, scale = 1) => {
    const big = kind === 'compact';
    const t = {
      input_tokens: Math.round((big ? 60_000 + rand() * 90_000 : 400 + rand() * 5000) * scale),
      output_tokens: Math.round((big ? 2500 + rand() * 2500 : 180 + rand() * 2600) * scale),
      cache_read_tokens: big ? 0 : Math.round((25_000 + rand() * 150_000) * scale),
      cache_creation_tokens: big ? 0 : Math.round(rand() * 11_000 * scale),
      cache_creation_1h_tokens: 0, web_search_requests: rand() > 0.985 ? 1 : 0,
    };
    return { id: `msg_demo_${String(++seq).padStart(6, '0')}`, request_id: `req_demo_${seq}`, session_id: sessionId, sidechain: kind === 'subagent', kind,
      model, ts: new Date(ts).toISOString(), ...t, speed: null, inference_geo: null, project };
  };
  const cost = (r) => estimateCost(r.model, { input: r.input_tokens, output: r.output_tokens, cache_read: r.cache_read_tokens, cache_creation: r.cache_creation_tokens, web_search: r.web_search_requests }).micros / 1e6;
  const tokensOf = (r) => r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_creation_tokens;

  /** Records for one person and one stretch of time, until the target (USD or tokens) is reached. */
  function workDay(p, from, to, target, unknownCount = 0) {
    const out = [];
    let spent = 0; let s = 0;
    const span = Math.max(60_000, to - from);
    const sessions = 1 + Math.floor(rand() * 3);
    while (spent < (target.usd ?? target.tokens) * 0.985 && out.length < 4000) {
      const sid = `demo-${U[p.name]}-${from}-${s}`;
      const project = PROJECTS[(U[p.name] + s) % PROJECTS.length];
      const sessionStart = from + (span * Math.min(s, sessions - 1)) / sessions + rand() * 0.1 * span / sessions;
      const n = 8 + Math.floor(rand() * 30);
      for (let k = 0; k < n && spent < (target.usd ?? target.tokens) * 0.985; k++) {
        let ts = sessionStart + k * (40_000 + rand() * 150_000);
        if (ts > to) ts = to - rand() * 0.05 * span;
        const kind = rand() < 0.18 ? 'subagent' : (k > 20 && rand() < 0.04 ? 'compact' : 'main');
        const model = kind === 'subagent' && p.mix.haiku ? M.haiku : M[pick(p.mix)];
        // Scale the last record down so the day ends close to its target.
        let r = record(p, model, kind, sid, project, ts);
        const v = target.usd != null ? cost(r) : tokensOf(r);
        const left = (target.usd ?? target.tokens) - spent;
        if (v > left) r = record(p, model, kind, sid, project, ts, Math.max(0.05, left / v));
        spent += target.usd != null ? cost(r) : tokensOf(r);
        out.push(r);
      }
      s++;
    }
    for (let i = 0; i < unknownCount; i++) { // the latest replies of the day, so they show in "Latest requests"
      out.push(record(p, M.unknown, 'main', `demo-${U[p.name]}-${from}-u`, 'search', to - (unknownCount - i) * 45_000, 0.25));
    }
    return out;
  }

  const ingestAt = (p, recs) => {
    recs.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i]; const d = dev[p.name][Math.floor(Date.parse(r.ts) / 86400_000) % dev[p.name].length];
      ingestUsage(db, d, [r], Date.parse(r.ts));
    }
    return recs.length;
  };

  let total = 0;
  const todayStart = windowRange('day', new Date(now), TZ).start.getTime();
  // The last ~hour goes through the HTTP API in real time. Shortly after midnight everything is squeezed into the
  // minutes since midnight, so today's states (blocked, warned) still hold.
  const liveFrom = Math.max(todayStart + 30_000, now - 50 * 60_000);
  const todayFrom = Math.max(todayStart + 60_000, Math.min(now - 9 * 3600_000, liveFrom - 3600_000));
  const live = [];
  for (const p of PEOPLE) {
    if (!p.daily) continue;
    for (let d = DAYS; d >= 1; d--) {
      const day = new Date(now - d * 86400_000);
      const z = zonedParts(day, TZ);
      const weekend = z.weekday >= 6;
      if (weekend && rand() > 0.2) continue;
      if (!weekend && rand() < 0.08) continue; // a day off now and then
      const from = zonedToUtc(z.y, z.m, z.d, 8, 30, 0, TZ).getTime() + rand() * 3600_000;
      const to = zonedToUtc(z.y, z.m, z.d, 18, 0, 0, TZ).getTime() - rand() * 3600_000;
      const scale = (weekend ? 0.3 : 0.55 + rand() * 0.8);
      total += ingestAt(p, workDay(p, from, to, { usd: p.daily * scale }));
    }
    // Today: most of it earlier in the day, the rest live.
    const tgt = p.today;
    const liveShare = p.pause ? 0 : 0.12;
    const early = tgt.usd != null ? { usd: tgt.usd * (1 - liveShare) } : { tokens: tgt.tokens * (1 - liveShare) };
    if (p.pause) { // paused around midday: nothing after that
      total += ingestAt(p, workDay(p, todayFrom, Math.max(todayFrom + 1000, Math.min(now - 3 * 3600_000, todayFrom + 3 * 3600_000)), early));
    } else {
      total += ingestAt(p, workDay(p, todayFrom, liveFrom, early));
      const rest = tgt.usd != null ? { usd: tgt.usd * liveShare } : { tokens: tgt.tokens * liveShare };
      live.push([p, workDay(p, liveFrom, Math.max(liveFrom + 1000, now - 30_000), rest, p.unknownToday || 0)]);
    }
  }
  // Live part: the real endpoint (receive time = now), which also runs budget crossings and runaway checks.
  for (const [p, recs] of live) {
    recs.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    for (let i = 0; i < recs.length; i += 50) {
      await call('POST', '/api/v1/usage', { records: recs.slice(i, i + 50) }, { Authorization: `Bearer ${dev[p.name][0].token}` });
    }
    total += recs.length;
  }

  // ---------- policy events through the hook endpoint ----------
  const decide = (name, body) => call('POST', '/api/v1/decide', body, { Authorization: `Bearer ${dev[name][0].token}` });
  // No session ids here: a session row without requests would show up as an empty session.
  for (const p of PEOPLE) if (dev[p.name] && !p.pause) await decide(p.name, { event: 'prompt' });
  await decide('Mei Chen', { event: 'model_switch', to_model: M.opus });
  const samuel = PEOPLE.find((p) => p.pause);
  await call('POST', `/api/users/${U[samuel.name]}/pause`, { message: samuel.pause });
  await decide(samuel.name, { event: 'prompt' });

  // Webhooks last, so seeding itself never posts anywhere (example.com addresses only).
  await call('PATCH', '/api/settings', {
    alerts: {
      webhooks: [
        { url: 'https://hooks.example.com/services/T0DEMO/B0DEMO/northwind-eng', kind: 'slack', events: ['warn', 'block', 'pause', 'runaway'] },
        { url: 'https://ops.northwind.example/hooks/pacegate', kind: 'json', events: ['block', 'runaway'] },
      ],
      runaway_usd: 20, runaway_minutes: 30,
    },
  });
  await app.alerts.drain();
  return { users: PEOPLE.length, requests: total, username, password: newPassword };
}
