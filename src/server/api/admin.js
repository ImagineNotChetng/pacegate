// Settings, teams, budgets, audit, alert test.
import { HttpError } from '../http.js';
import { parse, ValidationError } from '../../shared/schema.js';
import { isValidTimeZone } from '../../shared/windows.js';
import { budgetRow, parseList } from '../policy.js';
import { randomToken } from '../auth.js';
import { BUILTIN_PRICES, FAST_PRICES, UNKNOWN_MODEL_PRICE, WEB_SEARCH_USD, US_GEO_MULTIPLIER } from '../../shared/pricing.js';
import { audit, intParam, limitParam, notFound, iso, json } from './util.js';

const MODELS = { type: 'array', nullable: true, maxItems: 50, items: { type: 'string', min: 1, maxLen: 80, pattern: /^[A-Za-z0-9._*:\-[\]/@]+$/ } };
export { MODELS };

const PRICE = { type: 'number', min: 0, max: 10000 };
function checkPricing(p) {
  if (p === null) return null;
  const keys = Object.keys(p);
  if (keys.length > 50) return 'too many models';
  for (const k of keys) {
    if (!k || k.length > 80) return 'model keys must be 1-80 characters';
    const v = p[k];
    if (!v || typeof v !== 'object') return `${k}: must be an object`;
    for (const f of ['input', 'output', 'cache_read', 'cache_write', 'cache_write_1h']) {
      if (v[f] != null && (typeof v[f] !== 'number' || v[f] < 0 || v[f] > PRICE.max)) return `${k}.${f}: must be a number 0-10000`;
    }
  }
  return null;
}

function checkAlerts(a) {
  if (a.webhooks != null) {
    if (!Array.isArray(a.webhooks) || a.webhooks.length > 20) return 'webhooks must be an array (max 20)';
    for (const w of a.webhooks) {
      if (!w || typeof w.url !== 'string' || !/^https?:\/\/\S+$/i.test(w.url) || w.url.length > 500) return 'each webhook needs an http(s) url';
      if (w.kind != null && !['slack', 'json'].includes(w.kind)) return 'webhook kind must be slack or json';
      if (w.events != null && (!Array.isArray(w.events) || w.events.some((e) => !['warn', 'block', 'pause', 'runaway'].includes(e)))) return 'webhook events must be warn, block, pause, runaway';
    }
  }
  for (const k of ['runaway_usd', 'runaway_minutes']) {
    if (a[k] != null && (typeof a[k] !== 'number' || a[k] < 0 || a[k] > 100000)) return `${k} must be a number >= 0`;
  }
  return null;
}

export default function register(r, ctx) {
  const { db, live } = ctx;

  // ---------- settings ----------
  r.get('/api/settings', () => db.settings());
  // Built-in price table used when settings.pricing has no matching key (USD per million tokens).
  r.get('/api/pricing', () => ({
    source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-12',
    models: BUILTIN_PRICES, fast_mode: FAST_PRICES, unknown_model: UNKNOWN_MODEL_PRICE,
    web_search_usd_each: WEB_SEARCH_USD, us_inference_geo_multiplier: US_GEO_MULTIPLIER,
    custom: db.settings().pricing,
  }));
  r.patch('/api/settings', (req, res, { admin, body }) => {
    const v = parse({
      org_name: { type: 'string', min: 1, maxLen: 100 },
      timezone: { type: 'string', check: (t) => (isValidTimeZone(t) ? null : 'is not a valid IANA timezone') },
      fail_mode: { type: 'string', enum: ['open', 'closed'] },
      warn_pct: { type: 'int', min: 1, max: 100 },
      retention_days: { type: 'int', min: 7, max: 3650 },
      collect_project: { type: 'bool' },
      pricing: { type: 'object', nullable: true, check: checkPricing },
      alerts: { type: 'object', check: checkAlerts },
      notice: { type: 'string', min: 1, maxLen: 1000 },
      server_url: { type: 'string', nullable: true, maxLen: 300, pattern: /^https?:\/\/[^\s/]+(:\d+)?(\/[^\s]*)?$/ },
      licensed_confirm: { type: 'bool' },
    }, body, { partial: true });
    const patch = { ...v };
    delete patch.licensed_confirm;
    if (v.licensed_confirm === true) patch.licensed_confirmed_at = new Date().toISOString();
    if (patch.alerts) {
      const cur = db.settings().alerts;
      patch.alerts = {
        webhooks: (patch.alerts.webhooks ?? cur.webhooks).map((w) => ({ id: w.id || randomToken(4), url: w.url, kind: w.kind || 'json', events: w.events || ['warn', 'block', 'pause', 'runaway'] })),
        runaway_usd: patch.alerts.runaway_usd ?? cur.runaway_usd,
        runaway_minutes: patch.alerts.runaway_minutes ?? cur.runaway_minutes,
      };
    }
    if (patch.server_url) patch.server_url = patch.server_url.replace(/\/+$/, '');
    const s = db.updateSettings(patch);
    audit(ctx, req, admin, 'settings.update', null, { keys: Object.keys(v) });
    live.broadcast('settings', {});
    return s;
  });

  // ---------- teams ----------
  const teamOut = (t) => ({ id: t.id, name: t.name, allowed_models: parseList(t.allowed_models), member_count: t.member_count ?? 0, created_at: t.created_at });
  const getTeam = (id) => db.get('SELECT t.*, (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id) AS member_count FROM teams t WHERE t.id = ?', id);
  const TEAM = { name: { type: 'string', required: true, min: 1, maxLen: 100 }, allowed_models: MODELS };

  r.get('/api/teams', () => ({ items: db.all('SELECT t.*, (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id) AS member_count FROM teams t ORDER BY t.name').map(teamOut) }));
  r.post('/api/teams', (req, res, { admin, body }) => {
    const v = parse(TEAM, body);
    if (db.get('SELECT 1 AS x FROM teams WHERE name = ?', v.name)) throw new HttpError(409, 'conflict', 'A team with this name exists');
    const r2 = db.run('INSERT INTO teams(name, allowed_models, created_at) VALUES (?,?,?)', v.name, v.allowed_models == null ? null : JSON.stringify(v.allowed_models), new Date().toISOString());
    audit(ctx, req, admin, 'team.create', v.name, v);
    return teamOut(getTeam(Number(r2.lastInsertRowid)));
  }, { status: 201 });
  r.patch('/api/teams/:id', (req, res, { admin, params, body }) => {
    const id = intParam(params.id);
    if (!getTeam(id)) throw notFound('Team not found');
    const v = parse(TEAM, body, { partial: true });
    if (v.name && db.get('SELECT 1 AS x FROM teams WHERE name = ? AND id != ?', v.name, id)) throw new HttpError(409, 'conflict', 'A team with this name exists');
    if ('name' in v) db.run('UPDATE teams SET name = ? WHERE id = ?', v.name, id);
    if ('allowed_models' in v) db.run('UPDATE teams SET allowed_models = ? WHERE id = ?', v.allowed_models == null ? null : JSON.stringify(v.allowed_models), id);
    audit(ctx, req, admin, 'team.update', id, v);
    for (const u of db.all('SELECT id FROM users WHERE team_id = ?', id)) live.broadcast('user', { user_id: u.id });
    return teamOut(getTeam(id));
  });
  r.delete('/api/teams/:id', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const t = getTeam(id);
    if (!t) throw notFound('Team not found');
    db.tx(() => {
      db.run("DELETE FROM budgets WHERE scope = 'team' AND subject_id = ?", id);
      db.run('UPDATE users SET team_id = NULL WHERE team_id = ?', id);
      db.run('DELETE FROM teams WHERE id = ?', id);
    });
    audit(ctx, req, admin, 'team.delete', t.name);
    return undefined;
  });

  // ---------- budgets ----------
  const BUDGET = {
    scope: { type: 'string', required: true, enum: ['user', 'team', 'org'] },
    subject_id: { type: 'int', nullable: true, min: 1 },
    per_member: { type: 'bool', default: true },
    metric: { type: 'string', required: true, enum: ['usd', 'tokens'] },
    period: { type: 'string', required: true, enum: ['day', 'week', 'month'] },
    limit: { type: 'number', required: true, min: 0, max: 1e12 },
    warn_pct: { type: 'int', nullable: true, min: 1, max: 100, default: null },
    hard: { type: 'bool', default: true },
  };
  const checkSubject = (scope, subjectId) => {
    if (scope === 'org') return null;
    if (!subjectId) throw new ValidationError({ subject_id: 'is required for user and team budgets' });
    const table = scope === 'user' ? 'users' : 'teams';
    if (!db.get(`SELECT 1 AS x FROM ${table} WHERE id = ?`, subjectId)) throw notFound(`${scope} not found`);
    return subjectId;
  };
  const getBudget = (id) => db.get('SELECT * FROM budgets WHERE id = ?', id);
  const notifyBudget = (b) => {
    if (b.scope === 'user') live.broadcast('user', { user_id: b.subject_id });
    else live.broadcast('settings', {});
  };

  r.get('/api/budgets', () => ({ items: db.all('SELECT * FROM budgets ORDER BY scope, subject_id, id').map(budgetRow) }));
  r.post('/api/budgets', (req, res, { admin, body }) => {
    const v = parse(BUDGET, body);
    const subject = checkSubject(v.scope, v.subject_id);
    const r2 = db.run('INSERT INTO budgets(scope, subject_id, per_member, metric, period, limit_value, warn_pct, hard, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      v.scope, subject, v.scope === 'user' ? 1 : (v.per_member ? 1 : 0), v.metric, v.period, v.limit, v.warn_pct, v.hard ? 1 : 0, new Date().toISOString());
    const b = budgetRow(getBudget(Number(r2.lastInsertRowid)));
    audit(ctx, req, admin, 'budget.create', b.id, b);
    notifyBudget(b);
    return b;
  }, { status: 201 });
  r.patch('/api/budgets/:id', (req, res, { admin, params, body }) => {
    const id = intParam(params.id);
    const cur = getBudget(id);
    if (!cur) throw notFound('Budget not found');
    const v = parse(BUDGET, body, { partial: true });
    const scope = v.scope ?? cur.scope;
    const subject = checkSubject(scope, 'subject_id' in v ? v.subject_id : cur.subject_id);
    db.run('UPDATE budgets SET scope=?, subject_id=?, per_member=?, metric=?, period=?, limit_value=?, warn_pct=?, hard=? WHERE id = ?',
      scope, subject, scope === 'user' ? 1 : ((v.per_member ?? !!cur.per_member) ? 1 : 0), v.metric ?? cur.metric, v.period ?? cur.period,
      v.limit ?? cur.limit_value, 'warn_pct' in v ? v.warn_pct : cur.warn_pct, (v.hard ?? !!cur.hard) ? 1 : 0, id);
    const b = budgetRow(getBudget(id));
    audit(ctx, req, admin, 'budget.update', id, v);
    notifyBudget(b);
    return b;
  });
  r.delete('/api/budgets/:id', (req, res, { admin, params }) => {
    const id = intParam(params.id);
    const cur = getBudget(id);
    if (!cur) throw notFound('Budget not found');
    db.run('DELETE FROM budgets WHERE id = ?', id);
    audit(ctx, req, admin, 'budget.delete', id, budgetRow(cur));
    notifyBudget(budgetRow(cur));
    return undefined;
  });

  // ---------- audit ----------
  r.get('/api/audit', (req, res, { query }) => {
    const limit = limitParam(query.limit);
    const before = Number(query.before) || Number.MAX_SAFE_INTEGER;
    const rows = db.all('SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT ?', before, limit + 1);
    const items = rows.slice(0, limit).map((a) => ({ ...a, ts: iso(a.ts), details: json(a.details, {}) }));
    return { items, next_before: rows.length > limit ? items[items.length - 1].id : null };
  });

  // ---------- alerts ----------
  r.post('/api/alerts/test', async (req, res, { admin, body }) => {
    const v = parse({ webhook_id: { type: 'string', required: true, maxLen: 50 } }, body);
    const w = (db.settings().alerts.webhooks || []).find((x) => x.id === v.webhook_id);
    if (!w) throw notFound('Webhook not found');
    const r2 = await ctx.alerts.post(w, { event: 'test', org: db.settings().org_name, user: null, budget: null, message: 'Test alert from Pacegate', ts: new Date().toISOString() });
    audit(ctx, req, admin, 'alerts.test', w.id, r2);
    return r2;
  });
}
