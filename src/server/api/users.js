// Users (developers), pause/resume, DSAR delete, enroll codes, devices.
import { HttpError } from '../http.js';
import { parse } from '../../shared/schema.js';
import { UsageCtx, loadUser, evaluateUser, parseList } from '../policy.js';
import { microsToUsd } from '../../shared/money.js';
import { newEnrollCode, normalizeCode, sha256 } from '../auth.js';
import { pacegateHooks } from '../../shared/managed-block.js';
import { MODELS } from './admin.js';
import { audit, intParam, notFound } from './util.js';

export function userOut(ctx, uctx, user) {
  const ev = evaluateUser(uctx, user);
  return {
    id: user.id, name: user.name, email: user.email, team_id: user.team_id, team_name: user.team_name ?? null,
    status: user.status, pause_message: user.pause_message, paused_at: user.paused_at,
    allowed_models: parseList(user.allowed_models), effective_models: ev.effective_models,
    created_at: user.created_at, last_seen_at: user.last_seen_at,
    devices: ctx.db.get('SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL', user.id).n,
    usage: uctx.usageFor({ userId: user.id }),
    budgets: ev.budgets, state: ev.state,
  };
}

export function deviceOut(d) {
  return {
    id: d.id, user_id: d.user_id, user_name: d.user_name ?? null, hostname: d.hostname, platform: d.platform, os_user: d.os_user,
    claude_version: d.claude_version, pacegate_version: d.pacegate_version, strict: !!d.strict, fail_mode: d.fail_mode,
    account_email: d.account_email ?? null, created_at: d.created_at, last_seen_at: d.last_seen_at,
    last_usage_at: d.last_usage_at, last_telemetry_at: d.last_usage_at, // last_telemetry_at: deprecated alias (12 Dec 2026)
    revoked_at: d.revoked_at,
  };
}

export function publicUrl(ctx, req) {
  const s = ctx.db.settings();
  if (s.server_url) return s.server_url;
  const proto = req.https ? 'https' : 'http';
  const host = (ctx.trustProxy && String(req.headers['x-forwarded-host'] || '').split(',')[0].trim()) || req.headers.host || 'localhost';
  return `${proto}://${host}`.replace(/[^\w.:/[\]-]/g, '');
}

const USER = {
  name: { type: 'string', required: true, min: 1, maxLen: 100 },
  email: { type: 'string', nullable: true, maxLen: 200, pattern: /^[^\s@]+@[^\s@]+$/ },
  team_id: { type: 'int', nullable: true, min: 1 },
  allowed_models: MODELS,
};

export default function register(r, ctx) {
  const { db, live, alerts } = ctx;
  const one = (id) => { const u = loadUser(db, id); if (!u) throw notFound('User not found'); return u; };
  const checkTeam = (teamId) => { if (teamId != null && !db.get('SELECT 1 AS x FROM teams WHERE id = ?', teamId)) throw notFound('Team not found'); };

  r.get('/api/users', (req, res, { query }) => {
    const uctx = new UsageCtx(db);
    const where = []; const params = [];
    if (query.team_id) { where.push('u.team_id = ?'); params.push(Number(query.team_id)); }
    if (query.q) { where.push('(u.name LIKE ? OR u.email LIKE ?)'); params.push(`%${query.q}%`, `%${query.q}%`); }
    const rows = db.all(`SELECT u.*, t.name AS team_name, t.allowed_models AS team_models FROM users u LEFT JOIN teams t ON t.id = u.team_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.name COLLATE NOCASE`, ...params);
    return { items: rows.map((u) => userOut(ctx, uctx, u)) };
  });

  r.get('/api/users/:id', (req, res, { params }) => {
    const u = one(intParam(params.id));
    const uctx = new UsageCtx(db);
    const out = userOut(ctx, uctx, u);
    out.device_list = db.all('SELECT * FROM devices WHERE user_id = ? ORDER BY id DESC', u.id).map(deviceOut);
    out.by_model = db.all(`SELECT model, SUM(usd_micros) AS m, SUM(input_tokens+output_tokens+cache_read_tokens+cache_creation_tokens) AS tokens, COUNT(*) AS requests, SUM(price_source = 'unknown') AS unknown
      FROM requests WHERE user_id = ? AND ts >= ? GROUP BY model ORDER BY m DESC`, u.id, uctx.windows.month.start.getTime())
      .map((x) => ({ model: x.model, usd: microsToUsd(x.m), tokens: x.tokens, requests: x.requests, unknown_price: x.unknown > 0 }));
    return out;
  });

  r.post('/api/users', (req, res, { admin, body }) => {
    const v = parse(USER, body);
    checkTeam(v.team_id);
    const r2 = db.run('INSERT INTO users(name, email, team_id, allowed_models, created_at) VALUES (?,?,?,?,?)',
      v.name, v.email ?? null, v.team_id ?? null, v.allowed_models == null ? null : JSON.stringify(v.allowed_models), new Date().toISOString());
    const u = one(Number(r2.lastInsertRowid));
    audit(ctx, req, admin, 'user.create', u.id, { name: u.name });
    live.broadcast('user', { user_id: u.id });
    return userOut(ctx, new UsageCtx(db), u);
  }, { status: 201 });

  r.patch('/api/users/:id', (req, res, { admin, params, body }) => {
    const id = intParam(params.id);
    one(id);
    const v = parse(USER, body, { partial: true });
    if ('team_id' in v) checkTeam(v.team_id);
    db.tx(() => {
      if ('name' in v) db.run('UPDATE users SET name = ? WHERE id = ?', v.name, id);
      if ('email' in v) db.run('UPDATE users SET email = ? WHERE id = ?', v.email, id);
      if ('team_id' in v) db.run('UPDATE users SET team_id = ? WHERE id = ?', v.team_id, id);
      if ('allowed_models' in v) db.run('UPDATE users SET allowed_models = ? WHERE id = ?', v.allowed_models == null ? null : JSON.stringify(v.allowed_models), id);
    });
    audit(ctx, req, admin, 'user.update', id, v);
    live.broadcast('user', { user_id: id });
    return userOut(ctx, new UsageCtx(db), one(id));
  });

  r.post('/api/users/:id/pause', (req, res, { admin, params, body }) => {
    const id = intParam(params.id);
    const v = parse({ message: { type: 'string', nullable: true, maxLen: 500 } }, body);
    const u0 = one(id);
    db.run("UPDATE users SET status = 'paused', pause_message = ?, paused_at = ? WHERE id = ?", v.message || null, new Date().toISOString(), id);
    audit(ctx, req, admin, 'user.pause', id, { message: v.message || null });
    alerts.activity('pause', u0, `${u0.name} was paused by ${admin.username}`, { message: v.message || null });
    live.broadcast('user', { user_id: id });
    return userOut(ctx, new UsageCtx(db), one(id));
  });

  r.post('/api/users/:id/resume', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const u0 = one(id);
    db.run("UPDATE users SET status = 'active', pause_message = NULL, paused_at = NULL WHERE id = ?", id);
    audit(ctx, req, admin, 'user.resume', id);
    alerts.activity('resume', u0, `${u0.name} was resumed by ${admin.username}`);
    live.broadcast('user', { user_id: id });
    return userOut(ctx, new UsageCtx(db), one(id));
  });

  r.delete('/api/users/:id', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const u = one(id);
    db.tx(() => {
      db.run("DELETE FROM budgets WHERE scope = 'user' AND subject_id = ?", id);
      db.run('DELETE FROM users WHERE id = ?', id); // cascades: requests, sessions, devices, codes, metrics, activity
    });
    audit(ctx, req, admin, 'user.delete', u.name, { erased: true });
    live.broadcast('user', { user_id: id });
    return undefined;
  });

  // ---------- enroll codes ----------
  r.post('/api/users/:id/enroll-codes', (req, res, { admin, params }) => {
    const u = one(intParam(params.id));
    const code = newEnrollCode();
    const now = Date.now();
    const expires = new Date(now + 24 * 3600_000).toISOString();
    db.run('INSERT INTO enroll_codes(code_hash, user_id, created_by, created_at, expires_at) VALUES (?,?,?,?,?)',
      sha256(normalizeCode(code)), u.id, admin.id, new Date(now).toISOString(), expires);
    audit(ctx, req, admin, 'enroll_code.create', u.id, { user: u.name });
    const url = publicUrl(ctx, req);
    const cmd = `npx -y pacegate@2 enroll ${url} ${code}`;
    return {
      code, expires_at: expires,
      commands: { mac: `sudo ${cmd}`, linux: `sudo ${cmd}`, windows: `${cmd}   (run in an Administrator terminal)` },
      mdm: {
        note: 'MDM / scripted rollout: run the enroll command as root/Administrator from your MDM tool with --yes (non-interactive). It installs the Pacegate runtime and adds only these hook entries to managed settings (no env, no telemetry settings; a status line only with --statusline). <NODE> and <PACEGATE_BIN> become absolute paths on the machine. The device token is issued at enrollment and stored in the Pacegate config file, not in managed settings.',
        managed_settings_json: { hooks: pacegateHooks('<NODE>', '<PACEGATE_BIN>').hooks },
      },
    };
  }, { status: 201 });

  r.get('/api/enroll-codes', () => ({
    items: db.all(`SELECT c.id, c.user_id, u.name AS user_name, c.created_at, c.expires_at, c.used_at FROM enroll_codes c
      JOIN users u ON u.id = c.user_id ORDER BY c.id DESC LIMIT 200`),
  }));

  r.delete('/api/enroll-codes/:id', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const c = db.get('SELECT * FROM enroll_codes WHERE id = ?', id);
    if (!c) throw notFound('Code not found');
    db.run('DELETE FROM enroll_codes WHERE id = ?', id);
    audit(ctx, req, admin, 'enroll_code.delete', id);
    return undefined;
  });

  // ---------- devices ----------
  r.get('/api/devices', (req, res, { query }) => {
    const rows = query.user_id
      ? db.all('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id WHERE d.user_id = ? ORDER BY d.id DESC', Number(query.user_id))
      : db.all('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id ORDER BY d.id DESC');
    return { items: rows.map(deviceOut) };
  });

  r.delete('/api/devices/:id', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const d = db.get('SELECT d.*, u.name AS user_name FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?', id);
    if (!d) throw notFound('Device not found');
    if (d.revoked_at) throw new HttpError(409, 'conflict', 'Device already revoked');
    db.run('UPDATE devices SET revoked_at = ? WHERE id = ?', new Date().toISOString(), id);
    audit(ctx, req, admin, 'device.revoke', id, { user: d.user_name, hostname: d.hostname });
    alerts.activity('revoke', { id: d.user_id, name: d.user_name }, `Device ${d.hostname || id} of ${d.user_name} was revoked`);
    live.broadcast('user', { user_id: d.user_id });
    return undefined;
  });
}
