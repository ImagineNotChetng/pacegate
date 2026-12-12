// /healthz, /metrics (Prometheus), /api/live (SSE).
import { HttpError, send } from '../http.js';
import { sessionAdmin, safeEqual } from '../auth.js';
import { UsageCtx, evaluateUser } from '../policy.js';

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export default function register(r, ctx) {
  const { db, live } = ctx;

  r.get('/healthz', (req, res) => {
    let ok = true;
    try { db.get('SELECT 1 AS x'); } catch { ok = false; }
    send(res, ok ? 200 : 503, { ok, version: ctx.version, db: ok ? 'ok' : 'error', uptime_s: Math.round((Date.now() - ctx.startedAt) / 1000) });
  }, { auth: 'none' });

  r.get('/metrics', (req, res) => {
    if (!ctx.metricsEnabled) throw new HttpError(404, 'not_found', 'Not found');
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
    const okToken = ctx.metricsToken && bearer && safeEqual(bearer, ctx.metricsToken);
    if (!okToken && !sessionAdmin(db, req)) throw new HttpError(401, 'unauthorized', 'Admin session or metrics token required');
    const uctx = new UsageCtx(db);
    const lines = [];
    const metric = (name, help, type) => { lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`); };
    metric('pacegate_up', 'Pacegate server is up', 'gauge'); lines.push('pacegate_up 1');
    metric('pacegate_usage_usd', 'Estimated USD (Claude Code cost estimate) in the current window', 'gauge');
    metric('pacegate_usage_tokens', 'Tokens in the current window', 'gauge');
    metric('pacegate_budget_used_ratio', 'Budget used / limit', 'gauge');
    metric('pacegate_user_paused', '1 if the user is paused', 'gauge');
    const users = db.all('SELECT u.*, t.name AS team_name, t.allowed_models AS team_models FROM users u LEFT JOIN teams t ON t.id = u.team_id');
    for (const u of users) {
      const usage = uctx.usageFor({ userId: u.id });
      const l = `user="${esc(u.name)}",user_id="${u.id}",team="${esc(u.team_name)}"`;
      for (const p of ['day', 'week', 'month']) {
        lines.push(`pacegate_usage_usd{${l},period="${p}"} ${usage[p].usd}`);
        lines.push(`pacegate_usage_tokens{${l},period="${p}"} ${usage[p].tokens}`);
      }
      for (const b of evaluateUser(uctx, u).budgets) lines.push(`pacegate_budget_used_ratio{${l},budget_id="${b.id}",metric="${b.metric}",period="${b.period}"} ${b.pct / 100}`);
      lines.push(`pacegate_user_paused{${l}} ${u.status === 'paused' ? 1 : 0}`);
    }
    metric('pacegate_devices', 'Active enrolled devices', 'gauge');
    lines.push(`pacegate_devices ${db.get('SELECT COUNT(*) AS n FROM devices WHERE revoked_at IS NULL').n}`);
    send(res, 200, lines.join('\n') + '\n', { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
  }, { auth: 'none' });

  r.get('/api/live', (req, res) => {
    live.attach(req, res, { ts: new Date().toISOString(), server_version: ctx.version });
  });
}
