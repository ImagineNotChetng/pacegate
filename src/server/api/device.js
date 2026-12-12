// Device-facing API: enrollment, hook decisions, self-view, OTLP receiver.
import { HttpError, readBody } from '../http.js';
import { parse } from '../../shared/schema.js';
import { normalizeCode, sha256, randomToken, RateLimiter } from '../auth.js';
import { decide, UsageCtx, loadUser, evaluateUser } from '../policy.js';
import { ingestLogs, ingestMetrics } from '../otlp.js';
import { microsToUsd } from '../../shared/money.js';
import { publicUrl } from './users.js';

const OTLP_LIMIT = 5 * 1024 * 1024;

export default function register(r, ctx) {
  const { db, live, alerts } = ctx;
  const enrollLimiter = new RateLimiter(10, 15 * 60_000);
  const lastBlockActivity = new Map();

  r.post('/api/v1/enroll', (req, res, { body }) => {
    const wait = enrollLimiter.blocked(req.ip);
    if (wait) throw new HttpError(429, 'rate_limited', 'Too many enrollment attempts', { retryAfter: wait });
    const s = (max) => ({ type: 'string', nullable: true, maxLen: max });
    const v = parse({
      code: { type: 'string', required: true, maxLen: 80 },
      device: { type: 'object', default: {} },
    }, body);
    const d = parse({ hostname: s(200), platform: s(40), os_user: s(100), claude_version: s(40), pacegate_version: s(40), strict: { type: 'bool', default: false } }, v.device || {});
    const hash = sha256(normalizeCode(v.code));
    const code = db.get('SELECT * FROM enroll_codes WHERE code_hash = ?', hash);
    if (!code || code.used_at || Date.parse(code.expires_at) < Date.now()) {
      enrollLimiter.hit(req.ip);
      throw new HttpError(400, 'invalid_code', 'This enrollment code is unknown, already used, or expired. Ask your admin for a new one.');
    }
    const token = 'pgd_' + randomToken(32);
    const settings = db.settings();
    const now = new Date().toISOString();
    const deviceId = db.tx(() => {
      const r2 = db.run(`INSERT INTO devices(user_id, token_hash, hostname, platform, os_user, claude_version, pacegate_version, strict, fail_mode, created_at, last_seen_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`, code.user_id, sha256(token), d.hostname, d.platform, d.os_user, d.claude_version, d.pacegate_version,
      d.strict ? 1 : 0, d.strict ? 'closed' : settings.fail_mode, now, now);
      const id = Number(r2.lastInsertRowid);
      const used = db.run('UPDATE enroll_codes SET used_at = ?, device_id = ? WHERE id = ? AND used_at IS NULL', now, id, code.id);
      if (used.changes !== 1) throw new HttpError(400, 'invalid_code', 'This enrollment code was already used.');
      return id;
    });
    const user = loadUser(db, code.user_id);
    alerts.activity('enroll', user, `${user.name} enrolled ${d.hostname || 'a device'}${d.strict ? ' (strict)' : ''}`, { device_id: deviceId });
    live.broadcast('user', { user_id: user.id });
    res.statusCode = 201;
    return {
      device_id: deviceId, device_token: token, user: { id: user.id, name: user.name }, org_name: settings.org_name,
      fail_mode: d.strict ? 'closed' : settings.fail_mode, notice: settings.notice, server_url: publicUrl(ctx, req),
    };
  }, { auth: 'none', status: 201, bodyLimit: 16 * 1024 });

  r.post('/api/v1/decide', (req, res, { device, body }) => {
    const v = parse({
      event: { type: 'string', required: true, enum: ['prompt', 'tool', 'model_switch', 'session_start'] },
      session_id: { type: 'string', nullable: true, maxLen: 100 },
      model: { type: 'string', nullable: true, maxLen: 120 },
      to_model: { type: 'string', nullable: true, maxLen: 120 },
      tool_name: { type: 'string', nullable: true, maxLen: 100 },
      project: { type: 'string', nullable: true, maxLen: 200 },
    }, body);
    const now = new Date();
    const out = decide(db, device, v, now);
    const nowIso = now.toISOString();
    db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', nowIso, device.device_id);
    db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', nowIso, device.user_id);
    // Remember the session's model (SessionStart / model switch) so later prompt checks know it.
    const sessModel = v.event === 'model_switch' ? (out.response.decision === 'block' ? null : v.to_model) : v.model;
    if (v.session_id && (sessModel || (v.project && db.settings().collect_project))) {
      const project = db.settings().collect_project ? v.project : null;
      db.run(`INSERT INTO sessions(id, user_id, device_id, last_model, project, first_at, last_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET last_model = COALESCE(excluded.last_model, sessions.last_model), project = COALESCE(excluded.project, sessions.project)
        WHERE sessions.user_id = excluded.user_id`, v.session_id, device.user_id, device.device_id, sessModel || null, project, now.getTime(), now.getTime());
    }
    if (out.activity) {
      if (out.activity.type === 'block') {
        const b = out.response.budgets.find((x) => x.state === 'block');
        if (b && alerts.once(`block:${b.id}:${device.user_id}:${b.window_start}`)) {
          alerts.activity('block', out.user, `${out.user.name}: ${out.activity.message}`, out.activity.details, b);
        }
      } else {
        const key = `${device.user_id}:${out.activity.type}:${out.model}`;
        if ((lastBlockActivity.get(key) || 0) < Date.now() - 10 * 60_000) {
          lastBlockActivity.set(key, Date.now());
          if (lastBlockActivity.size > 5000) lastBlockActivity.clear();
          alerts.activity(out.activity.type, out.user, `${out.user.name}: ${out.activity.message}`, out.activity.details);
        }
      }
    }
    return out.response;
  }, { auth: 'device', bodyLimit: 64 * 1024 });

  r.get('/api/v1/me', (req, res, { device }) => {
    const out = decide(db, device, { event: 'tool' });
    const s = db.settings();
    const dev = db.get('SELECT last_telemetry_at, created_at FROM devices WHERE id = ?', device.device_id);
    db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', new Date().toISOString(), device.device_id);
    // Self-view: decision reflects what the next prompt would get (minus model rules, which depend on the session).
    const st = out.response.budgets.some((b) => b.state === 'block') || out.user.status === 'paused' ? 'block'
      : out.response.budgets.some((b) => b.state === 'warn') ? 'warn' : 'allow';
    return {
      ...out.response, decision: st, reason: out.response.tool_reason,
      pause_message: out.user.pause_message,
      user: { id: out.user.id, name: out.user.name, team: out.user.team_name ?? null },
      org_name: s.org_name, timezone: s.timezone, usage: out.usage,
      device: { id: device.device_id, created_at: dev.created_at, last_telemetry_at: dev.last_telemetry_at },
    };
  }, { auth: 'device' });

  const otlpJson = async (req) => {
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('protobuf')) throw new HttpError(415, 'unsupported_media_type', 'Pacegate accepts OTLP/HTTP JSON only. Set OTEL_EXPORTER_OTLP_PROTOCOL=http/json.');
    const buf = await readBody(req, OTLP_LIMIT);
    try { return JSON.parse(buf.toString('utf8') || '{}'); } catch { throw new HttpError(400, 'bad_request', 'Malformed OTLP JSON'); }
  };

  r.post('/v1/logs', async (req, res, { device }) => {
    const payload = await otlpJson(req);
    const out = ingestLogs(db, device, payload);
    if (out.requests.length) {
      for (const row of out.requests) {
        live.broadcast('request', {
          ts: new Date(row.ts).toISOString(), user_id: row.user_id, user_name: device.user_name, session_id: row.session_id, model: row.model,
          usd: microsToUsd(row.usd_micros), tokens: row.input_tokens + row.output_tokens + row.cache_read_tokens + row.cache_creation_tokens,
          input_tokens: row.input_tokens, output_tokens: row.output_tokens,
        });
      }
      const user = loadUser(db, device.user_id);
      try {
        alerts.budgetCrossings(user, evaluateUser(new UsageCtx(db), user));
        for (const sid of out.sessions) alerts.runaway(user, sid);
      } catch (e) { ctx.log('alert evaluation failed', e.message); }
    }
    return { partialSuccess: {} };
  }, { auth: 'device', rawBody: true });

  r.post('/v1/metrics', async (req, res, { device }) => {
    ingestMetrics(db, device, await otlpJson(req));
    return { partialSuccess: {} };
  }, { auth: 'device', rawBody: true });

  r.post('/v1/traces', () => ({ partialSuccess: {} }), { auth: 'device', rawBody: true });
}
