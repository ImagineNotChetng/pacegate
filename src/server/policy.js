// Policy engine: budgets (user / team / org, USD or tokens, day / week / month), model rules, pause.
import { windowRange, PERIODS } from '../shared/windows.js';
import { microsToUsd, formatAmount, formatUsd } from '../shared/money.js';
import { modelAllowed } from '../shared/models.js';

const PERIOD_WORD = { day: 'day', week: 'week', month: 'month' };
const PERIOD_ADJ = { day: 'Daily', week: 'Weekly', month: 'Monthly' };

export function parseList(json) {
  if (json == null) return null;
  try { const v = JSON.parse(json); return Array.isArray(v) ? v : null; } catch { return null; }
}

export function budgetRow(b) {
  return {
    id: b.id, scope: b.scope, subject_id: b.subject_id, per_member: b.scope === 'user' ? true : !!b.per_member,
    metric: b.metric, period: b.period, limit: b.limit_value, warn_pct: b.warn_pct, hard: !!b.hard, created_at: b.created_at,
  };
}

const EMPTY = { usd_micros: 0, input: 0, output: 0, cache_read: 0, cache_creation: 0, requests: 0 };

export function usageOut(u) {
  const tokens = u.input + u.output + u.cache_read + u.cache_creation;
  return {
    usd: microsToUsd(u.usd_micros), tokens,
    input_tokens: u.input, output_tokens: u.output, cache_read_tokens: u.cache_read, cache_creation_tokens: u.cache_creation,
    requests: u.requests,
  };
}

/** Per-call memo so evaluating many users doesn't repeat identical sums. */
export class UsageCtx {
  constructor(db, now = new Date()) {
    this.db = db; this.now = now; this.cache = new Map();
    this.tz = db.settings().timezone || 'UTC';
    this.windows = Object.fromEntries(PERIODS.map((p) => [p, windowRange(p, now, this.tz)]));
  }

  /** scope: {userId} | {teamId} | {org:true} */
  sum(scope, sinceMs) {
    const key = `${scope.userId ?? ''}|${scope.teamId ?? ''}|${scope.org ? 1 : 0}|${sinceMs}`;
    let v = this.cache.get(key);
    if (v) return v;
    const cols = `COALESCE(SUM(usd_micros),0) AS usd_micros, COALESCE(SUM(input_tokens),0) AS input, COALESCE(SUM(output_tokens),0) AS output,
      COALESCE(SUM(cache_read_tokens),0) AS cache_read, COALESCE(SUM(cache_creation_tokens),0) AS cache_creation, COUNT(*) AS requests`;
    if (scope.userId != null) v = this.db.get(`SELECT ${cols} FROM requests WHERE user_id = ? AND ts >= ?`, scope.userId, sinceMs);
    else if (scope.teamId != null) v = this.db.get(`SELECT ${cols} FROM requests WHERE ts >= ? AND user_id IN (SELECT id FROM users WHERE team_id = ?)`, sinceMs, scope.teamId);
    else v = this.db.get(`SELECT ${cols} FROM requests WHERE ts >= ?`, sinceMs);
    v = { ...EMPTY, ...v };
    this.cache.set(key, v);
    return v;
  }

  usageFor(scope) {
    return Object.fromEntries(PERIODS.map((p) => [p, usageOut(this.sum(scope, this.windows[p].start.getTime()))]));
  }
}

/** audience 'developer' (device API: "Your budget") or 'admin' (dashboard, alerts, webhooks: "Personal"). */
function budgetLabel(b, teamName, audience = 'admin') {
  const amt = `${formatAmount(b.metric, b.limit)}/${PERIOD_WORD[b.period]}`;
  if (b.scope === 'user') return `${audience === 'developer' ? 'Your budget' : 'Personal'} · ${amt}`;
  if (b.scope === 'team') return `Team ${teamName || ''} · ${amt}${b.per_member ? ' each' : ' (shared)'}`.replace('  ', ' ');
  return `Organization · ${amt}${b.per_member ? ' each' : ' (shared)'}`;
}

export function budgetState(ctx, b, user, teamName, audience = 'admin') {
  const warnPct = b.warn_pct ?? ctx.db.settings().warn_pct ?? 80;
  const w = ctx.windows[b.period];
  let scope;
  if (b.scope === 'user' || b.per_member) scope = { userId: user.id };
  else if (b.scope === 'team') scope = { teamId: b.subject_id };
  else scope = { org: true };
  const u = ctx.sum(scope, w.start.getTime());
  const used = b.metric === 'usd' ? microsToUsd(u.usd_micros) : u.input + u.output + u.cache_read + u.cache_creation;
  const pct = b.limit > 0 ? Math.round((used / b.limit) * 1000) / 10 : (used > 0 ? 100 : 0);
  let state = 'ok';
  if (pct >= 100 && b.hard) state = 'block';
  else if (pct >= warnPct) state = 'warn';
  return {
    ...b, used: b.metric === 'usd' ? Math.round(used * 1e6) / 1e6 : used, pct, state,
    effective_warn_pct: warnPct,
    window_start: w.start.toISOString(), resets_at: w.end.toISOString(), label: budgetLabel(b, teamName, audience),
  };
}

export function loadUser(db, userId) {
  return db.get(`SELECT u.*, t.name AS team_name, t.allowed_models AS team_models
    FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = ?`, userId);
}

export function effectiveModels(user) {
  const own = parseList(user.allowed_models);
  if (own) return own;
  return parseList(user.team_models);
}

export function budgetsForUser(db, user) {
  return db.all(`SELECT * FROM budgets WHERE (scope = 'user' AND subject_id = ?) OR (scope = 'team' AND subject_id = ?) OR scope = 'org'
    ORDER BY CASE scope WHEN 'user' THEN 0 WHEN 'team' THEN 1 ELSE 2 END, id`, user.id, user.team_id ?? -1).map(budgetRow);
}

const RANK = { ok: 0, warn: 1, block: 2 };

/** A developer-facing BudgetState relabeled for admins (activity, webhooks). */
export function forAdmin(b) {
  return b && b.scope === 'user' ? { ...b, label: b.label.replace(/^Your budget\b/, 'Personal') } : b;
}

/** Full evaluation of one user. audience: 'admin' (default) or 'developer' (labels only). */
export function evaluateUser(ctx, user, audience = 'admin') {
  const budgets = budgetsForUser(ctx.db, user).map((b) => budgetState(ctx, b, user, user.team_name, audience));
  budgets.sort((a, b) => RANK[b.state] - RANK[a.state] || b.pct - a.pct);
  let state = budgets.reduce((s, b) => (RANK[b.state] > RANK[s] ? b.state : s), 'ok');
  if (user.status === 'paused') state = 'paused';
  return { budgets, state, effective_models: effectiveModels(user) };
}

function fmtReset(iso, tz) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) + ` (${tz})`;
  } catch { return iso; }
}

function amountPair(b) {
  return b.metric === 'usd' ? `${formatUsd(b.used)} / ${formatUsd(b.limit)}` : `${formatAmount('tokens', b.used)} / ${formatAmount('tokens', b.limit)}`;
}

export function statusLine(evalRes, usage, status) {
  if (status === 'paused') return 'Pacegate: paused by admin';
  const day = evalRes.budgets.find((b) => b.period === 'day');
  const parts = [];
  if (day) parts.push(day.metric === 'usd' ? `${formatUsd(day.used)} / ${formatUsd(day.limit)} today` : `${formatAmount('tokens', day.used)} / ${formatAmount('tokens', day.limit)} today`);
  else parts.push(`${formatUsd(usage.day.usd)} today`);
  for (const p of ['week', 'month']) {
    const b = evalRes.budgets.find((x) => x.period === p);
    if (b) parts.push(`${Math.round(b.pct)}% ${p}`);
  }
  return parts.join(' · ') + ' (est.)';
}

/**
 * Hook decision. body: {event, session_id?, model?, to_model?}
 * Returns {decision, reason, ...}. Side effects (activity) are left to the caller via `result.activity`.
 */
export function decide(db, deviceRow, body, now = new Date()) {
  const ctx = new UsageCtx(db, now);
  const settings = db.settings();
  const user = loadUser(db, deviceRow.user_id);
  const ev = evaluateUser(ctx, user, 'developer');
  const usage = ctx.usageFor({ userId: user.id });
  const event = body.event;
  let decision = 'allow', reason = '', activity = null;

  let model = body.event === 'model_switch' ? body.to_model : body.model;
  if (!model && body.session_id && (event === 'prompt' || event === 'tool')) {
    const s = db.get('SELECT last_model FROM sessions WHERE id = ? AND user_id = ?', body.session_id, user.id);
    model = s?.last_model || null;
  }

  if (user.status === 'paused') {
    decision = 'block';
    reason = `Pacegate: your Claude Code access is paused by your admin.${user.pause_message ? ` Message: ${user.pause_message}` : ''}`;
  }
  const modelBlocked = event !== 'session_start' && !modelAllowed(ev.effective_models, model);
  if (decision === 'allow' && modelBlocked && (event === 'prompt' || event === 'model_switch')) {
    decision = 'block';
    const list = ev.effective_models.length ? ev.effective_models.join(', ') : 'none';
    reason = event === 'model_switch'
      ? `Pacegate: model "${model}" is not allowed for you. Allowed: ${list}.`
      : `Pacegate: model "${model}" is not allowed for you. Switch with /model to one of: ${list}.`;
    activity = { type: 'model_denied', message: `Model ${model} denied`, details: { model, event } };
  }
  const blocking = ev.budgets.find((b) => b.state === 'block');
  const warning = ev.budgets.find((b) => b.state === 'warn');
  const budgetReason = blocking
    ? `Pacegate: ${PERIOD_ADJ[blocking.period]} budget reached (${blocking.label}): ${amountPair(blocking)} estimated. Resets ${fmtReset(blocking.resets_at, ctx.tz)}. Ask your admin if you need more.`
    : '';
  if (decision === 'allow' && event !== 'model_switch') {
    if (blocking) {
      decision = 'block';
      reason = budgetReason;
      activity = { type: 'block', message: `${PERIOD_ADJ[blocking.period]} budget reached: ${amountPair(blocking)}`, details: { budget_id: blocking.id, event } };
    } else if (warning) {
      decision = 'warn';
      reason = `Pacegate: ${Math.round(warning.pct)}% of ${warning.label.replace(/^Your budget · /, 'your ')} used (${amountPair(warning)} estimated).`;
    }
  }

  // What a running turn's tool calls should do: only a pause or a hard budget stops them.
  let toolDecision = 'allow', toolReason = '';
  if (user.status === 'paused') { toolDecision = 'block'; toolReason = `Pacegate: paused by your admin.${user.pause_message ? ` Message: ${user.pause_message}` : ''} Stop and tell the user.`; }
  else if (blocking) { toolDecision = 'block'; toolReason = `${budgetReason} Stop and tell the user.`; }
  else if (event === 'tool' && modelBlocked) {
    toolDecision = 'block';
    toolReason = `Pacegate: this session uses model "${model}", which is not allowed for this user (allowed: ${(ev.effective_models || []).join(', ') || 'none'}). Stop and tell the user to switch with /model.`;
  }

  return {
    response: {
      decision, reason, tool_decision: toolDecision, tool_reason: toolReason, status: user.status, budgets: ev.budgets, allowed_models: ev.effective_models,
      fail_mode: settings.fail_mode, notice: settings.notice, collect_project: !!settings.collect_project, statusline: statusLine(ev, usage, user.status),
      ttl_s: 15, server_time: now.toISOString(),
    },
    user, usage, activity, model,
  };
}
