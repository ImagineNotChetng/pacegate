// DEV ONLY (VITE_MOCK=1). In-memory fake of the API.md contract, for building UI before/without
// the real server. Never bundled in production builds (import is behind a static env check).
import type {
  Activity, Admin, AuditEntry, Budget, BudgetState, Device, EnrollCodeRow, Settings, Team, TimePoint, Usage, User,
} from './types'

const now = () => new Date()
const iso = (d: Date) => d.toISOString()
const minsAgo = (m: number) => iso(new Date(Date.now() - m * 60000))

let authed = true
let needsSetup = false
const admin: Admin = { id: 1, username: 'admin', created_at: minsAgo(60 * 24 * 40), last_login_at: minsAgo(5) }
const admins: Admin[] = [admin, { id: 2, username: 'ops-lead', created_at: minsAgo(60 * 24 * 20), last_login_at: minsAgo(60 * 30) }]

const settings: Settings = {
  org_name: 'Northwind Labs', timezone: 'Europe/Berlin', fail_mode: 'open', warn_pct: 80, retention_days: 90, collect_project: true, pricing: null,
  alerts: { webhooks: [{ id: 'wh1', url: 'https://hooks.slack.com/services/T000/B000/XXXX', kind: 'slack', events: ['warn', 'block', 'pause', 'runaway'] }], runaway_usd: 20, runaway_minutes: 30 },
  notice: 'Northwind Labs monitors Claude Code usage metadata (cost, tokens, model) to manage budgets. No prompt text or file contents are collected.',
  licensed_confirmed_at: minsAgo(60 * 24 * 39), server_url: 'https://pacegate.northwind.dev',
}

const teams: Team[] = [
  { id: 1, name: 'Platform', allowed_models: null, member_count: 0, created_at: minsAgo(60 * 24 * 30) },
  { id: 2, name: 'Mobile', allowed_models: ['sonnet', 'haiku'], member_count: 0, created_at: minsAgo(60 * 24 * 30) },
  { id: 3, name: 'Interns', allowed_models: ['haiku'], member_count: 0, created_at: minsAgo(60 * 24 * 10) },
]

const names: [string, number | null, string | null][] = [
  ['Aisha Rahman', 1, null], ['Marco Bellini', 1, null], ['Priya Natarajan', 2, null], ['Jonas Weber', 1, null], ['Lena Hoffmann', 2, null],
  ['Tomás Ortega', 1, ['opus', 'sonnet'] as unknown as string], ['Mei Chen', 3, null], ['Samuel Okafor', 2, null], ['Hana Kobayashi', null, null],
]
const MODELS = ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5']
const modelOk = (allowed: string[] | null, m: string) => !allowed || allowed.some((a) => m.includes(a))

interface Req { ts: number; user_id: number; model: string; usd: number; in: number; out: number; cr: number; cc: number; session: string }
const reqs: Req[] = []
const users: (Omit<User, 'usage' | 'budgets' | 'state' | 'effective_models' | 'team_name'>)[] = []
let rnd = 42
const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647)

names.forEach(([name, team, allowed], i) => {
  const id = i + 1
  users.push({
    id, name, email: name.toLowerCase().split(' ')[0].normalize('NFD').replace(/[^a-z]/g, '') + '@northwind.dev', team_id: team,
    status: id === 4 ? 'paused' : 'active', pause_message: id === 4 ? 'Paused until the budget review on Monday.' : null, paused_at: id === 4 ? minsAgo(90) : null,
    allowed_models: (allowed as unknown as string[]) || null, created_at: minsAgo(60 * 24 * 35), last_seen_at: id === 9 ? null : minsAgo(Math.floor(rand() * 200)), devices: id === 9 ? 0 : 1 + (id % 3 === 0 ? 1 : 0),
  })
})
const intensity = [1.6, 1.1, 2.4, 1.3, 0.8, 1.9, 0.4, 0.9, 0]
for (let d = 44; d >= 0; d--) {
  users.forEach((u, i) => {
    const weekday = new Date(Date.now() - d * 86400000).getUTCDay()
    if (d > 0 && (weekday === 0 || weekday === 6)) { if (rand() > 0.2) return }
    const n = Math.floor(intensity[i] * (6 + rand() * 10) * (d === 0 ? 0.7 : 1))
    for (let k = 0; k < n; k++) {
      const team = teams.find((t) => t.id === u.team_id)
      const allowed = u.allowed_models ?? team?.allowed_models ?? null
      const pool = MODELS.filter((m) => modelOk(allowed, m))
      const model = pool[Math.floor(rand() * pool.length * (rand() > 0.3 ? 0.99 : 0.6))] || pool[0]
      const big = model.includes('opus') ? 2.2 : model.includes('haiku') ? 0.2 : 1
      const ts = Date.now() - d * 86400000 - Math.floor(rand() * (d === 0 ? 8 : 10)) * 3600000 - Math.floor(rand() * 3600000)
      if (ts > Date.now()) continue
      const inT = Math.floor(2000 + rand() * 9000), outT = Math.floor(400 + rand() * 3000), cr = Math.floor(20000 + rand() * 120000), cc = Math.floor(rand() * 8000)
      reqs.push({ ts, user_id: u.id, model, usd: +(big * (0.04 + rand() * 0.22)).toFixed(6), in: inT, out: outT, cr, cc, session: `s-${u.id}-${d}-${Math.floor(k / 12)}` })
    }
  })
}

const budgets: Budget[] = [
  { id: 1, scope: 'org', subject_id: null, per_member: true, metric: 'usd', period: 'month', limit: 400, warn_pct: null, hard: false, created_at: minsAgo(60 * 24 * 30) },
  { id: 2, scope: 'team', subject_id: 1, per_member: true, metric: 'usd', period: 'day', limit: 20, warn_pct: null, hard: true, created_at: minsAgo(60 * 24 * 30) },
  { id: 3, scope: 'team', subject_id: 2, per_member: false, metric: 'usd', period: 'week', limit: 250, warn_pct: 75, hard: true, created_at: minsAgo(60 * 24 * 30) },
  { id: 4, scope: 'user', subject_id: 3, per_member: true, metric: 'usd', period: 'day', limit: 12, warn_pct: null, hard: true, created_at: minsAgo(60 * 24 * 20) },
  { id: 5, scope: 'team', subject_id: 3, per_member: true, metric: 'tokens', period: 'day', limit: 3_000_000, warn_pct: 80, hard: true, created_at: minsAgo(60 * 24 * 10) },
  { id: 6, scope: 'user', subject_id: 6, per_member: true, metric: 'usd', period: 'day', limit: 14, warn_pct: 70, hard: true, created_at: minsAgo(60 * 24 * 10) },
]

const activity: Activity[] = []
let actId = 100
function addAct(type: Activity['type'], user_id: number | null, message: string, mAgo: number) {
  activity.unshift({ id: ++actId, ts: minsAgo(mAgo), type, user_id, user_name: users.find((u) => u.id === user_id)?.name || null, message, details: {} })
}
addAct('enroll', 8, 'Enrolled samuels-mbp (macOS)', 60 * 26)
addAct('warn', 3, 'Daily budget at 84% ($10.10 / $12.00)', 140)
addAct('pause', 4, 'Paused by admin: Paused until the budget review on Monday.', 90)
addAct('model_denied', 7, 'Opus is not allowed for team Interns', 52)
addAct('runaway', 6, 'Session spent $21.40 in 26 minutes', 35)
addAct('block', 3, 'Daily budget reached ($12.00 / $12.00)', 12)
activity.sort((a, b) => (a.ts < b.ts ? 1 : -1))

const devices: Device[] = users.filter((u) => u.devices).flatMap((u) =>
  Array.from({ length: u.devices }).map((_, k) => ({
    id: u.id * 10 + k, user_id: u.id, user_name: u.name, hostname: `${u.name.split(' ')[0].toLowerCase()}-${k ? 'linux-ws' : 'mbp'}`, platform: k ? 'linux' : 'darwin',
    os_user: u.name.split(' ')[0].toLowerCase(), claude_version: '2.1.346', pacegate_version: '2.0.0', strict: u.id === 2, fail_mode: (u.id === 2 ? 'closed' : 'open') as 'open' | 'closed',
    created_at: minsAgo(60 * 24 * 30), last_seen_at: u.last_seen_at, last_usage_at: u.last_seen_at, revoked_at: null,
  })),
)
const codes: EnrollCodeRow[] = [
  { id: 1, user_id: 9, user_name: 'Hana Kobayashi', created_at: minsAgo(40), expires_at: iso(new Date(Date.now() + 23 * 3600000)), used_at: null },
  { id: 2, user_id: 8, user_name: 'Samuel Okafor', created_at: minsAgo(60 * 27), expires_at: minsAgo(60 * 3), used_at: minsAgo(60 * 26) },
]
const audit: AuditEntry[] = [
  ['login.success', null, {}], ['user.pause', 'Jonas Weber', { message: 'Paused until the budget review on Monday.' }], ['budget.update', 'Budget #4 (Priya Natarajan)', { limit: 12 }],
  ['settings.update', 'settings', { collect_project: true }], ['enroll.create', 'Hana Kobayashi', {}], ['login.failure', 'admin', {}], ['team.create', 'Interns', {}],
  ['export.requests', '2026-11-01..2026-11-30', {}], ['user.create', 'Hana Kobayashi', {}],
].map(([action, target, details], i) => ({ id: 200 - i, ts: minsAgo(30 + i * 190), admin_id: 1, admin_username: i === 5 ? null : 'admin', action: action as string, target: target as string | null, details: details as Record<string, unknown>, ip: '10.0.4.' + (12 + i) }))

/* ---------- time windows (approximate: UTC-based for the mock) ---------- */
function windowStart(p: 'day' | 'week' | 'month') {
  const d = now()
  const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  if (p === 'week') s.setUTCDate(s.getUTCDate() - ((s.getUTCDay() + 6) % 7))
  if (p === 'month') s.setUTCDate(1)
  return s
}
function windowEnd(p: 'day' | 'week' | 'month') {
  const s = windowStart(p)
  if (p === 'day') s.setUTCDate(s.getUTCDate() + 1)
  if (p === 'week') s.setUTCDate(s.getUTCDate() + 7)
  if (p === 'month') s.setUTCMonth(s.getUTCMonth() + 1)
  return s
}
function usage(list: Req[]): Usage {
  const u: Usage = { usd: 0, tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, requests: list.length }
  for (const r of list) { u.usd += r.usd; u.input_tokens += r.in; u.output_tokens += r.out; u.cache_read_tokens += r.cr; u.cache_creation_tokens += r.cc }
  u.tokens = u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_creation_tokens
  u.usd = +u.usd.toFixed(6)
  return u
}
const inWin = (p: 'day' | 'week' | 'month', uid?: number) => reqs.filter((r) => r.ts >= windowStart(p).getTime() && (uid === undefined || r.user_id === uid))

function teamName(id: number | null) { return teams.find((t) => t.id === id)?.name || null }
function budgetStates(uid: number): BudgetState[] {
  const u = users.find((x) => x.id === uid)!
  return budgets.filter((b) => b.scope === 'org' || (b.scope === 'team' && b.subject_id === u.team_id) || (b.scope === 'user' && b.subject_id === uid)).map((b) => {
    const members = b.scope === 'team' && !b.per_member ? users.filter((x) => x.team_id === b.subject_id).map((x) => x.id) : b.scope === 'org' && !b.per_member ? users.map((x) => x.id) : [uid]
    const list = inWin(b.period).filter((r) => members.includes(r.user_id))
    const us = usage(list)
    const used = b.metric === 'usd' ? us.usd : us.tokens
    const pct = +(used / b.limit * 100).toFixed(1)
    const warn = b.warn_pct ?? settings.warn_pct
    const state = b.hard && pct >= 100 ? 'block' : pct >= warn ? 'warn' : 'ok'
    const subj = b.scope === 'org' ? 'Org' : b.scope === 'team' ? `Team ${teamName(b.subject_id)}` : 'Personal'
    const lim = b.metric === 'usd' ? `$${b.limit}` : `${(b.limit / 1e6).toFixed(1)}M tokens`
    return { ...b, used, pct, state, window_start: iso(windowStart(b.period)), resets_at: iso(windowEnd(b.period)), label: `${subj} · ${lim}/${b.period}${b.scope !== 'user' ? (b.per_member ? ' each' : ' pooled') : ''}` } as BudgetState
  })
}
function fullUser(u: (typeof users)[number]): User {
  const team = teams.find((t) => t.id === u.team_id)
  const bs = budgetStates(u.id)
  const worst = bs.some((b) => b.state === 'block') ? 'block' : bs.some((b) => b.state === 'warn') ? 'warn' : 'ok'
  return {
    ...u, team_name: team?.name || null, effective_models: u.allowed_models ?? team?.allowed_models ?? null,
    usage: { day: usage(inWin('day', u.id)), week: usage(inWin('week', u.id)), month: usage(inWin('month', u.id)) },
    budgets: bs, state: u.status === 'paused' ? 'paused' : worst,
  }
}
function dayKey(ts: number) { return new Intl.DateTimeFormat('en-CA', { timeZone: settings.timezone }).format(new Date(ts)) }

type R = { status: number; body: unknown }
const ok = (body: unknown, status = 200): R => ({ status, body })
const err = (status: number, error: string, message: string): R => ({ status, body: { error, message } })

export async function mockFetch(method: string, rawPath: string, body: unknown): Promise<R> {
  await new Promise((r) => setTimeout(r, 120 + Math.random() * 200))
  const [path, query = ''] = rawPath.split('?')
  const q = new URLSearchParams(query)
  const b = (body || {}) as Record<string, unknown>
  const seg = path.split('/').filter(Boolean)
  const M = `${method} ${seg[0]}`

  if (path === 'setup/status') return ok({ needs_setup: needsSetup, setup_mode: 'token' })
  if (method === 'POST' && path === 'setup') { needsSetup = false; authed = true; Object.assign(settings, { org_name: b.org_name, timezone: b.timezone }); return ok({ admin }, 201) }
  if (method === 'POST' && path === 'auth/login') {
    if (b.password === 'wrong') return err(401, 'unauthorized', 'Invalid credentials')
    authed = true
    return ok({ admin })
  }
  if (needsSetup) return err(409, 'setup_required', 'Setup required')
  if (!authed) return err(401, 'unauthorized', 'Sign in required')
  if (path === 'auth/logout') { authed = false; return ok(null, 204) }
  if (path === 'auth/me') return ok({ admin, settings })
  if (path === 'auth/password') return ok(null, 204)

  if (path === 'settings') {
    if (method === 'PATCH') {
      const { licensed_confirm, ...rest } = b
      Object.assign(settings, rest)
      if (licensed_confirm) settings.licensed_confirmed_at = iso(now())
    }
    return ok(settings)
  }
  if (M === 'GET admins') return ok({ items: admins })
  if (M === 'POST admins') { const a = { id: admins.length + 1, username: String(b.username), created_at: iso(now()), last_login_at: null }; admins.push(a); return ok(a, 201) }
  if (M === 'DELETE admins') { const i = admins.findIndex((a) => a.id === Number(seg[1])); admins.splice(i, 1); return ok(null, 204) }

  if (seg[0] === 'teams') {
    teams.forEach((t) => (t.member_count = users.filter((u) => u.team_id === t.id).length))
    if (method === 'GET') return ok({ items: teams })
    if (method === 'POST') { const t: Team = { id: teams.length + 1, name: String(b.name), allowed_models: (b.allowed_models as string[]) ?? null, member_count: 0, created_at: iso(now()) }; teams.push(t); return ok(t, 201) }
    const t = teams.find((x) => x.id === Number(seg[1]))
    if (!t) return err(404, 'not_found', 'Team not found')
    if (method === 'PATCH') { Object.assign(t, b); return ok(t) }
    if (method === 'DELETE') { teams.splice(teams.indexOf(t), 1); users.forEach((u) => { if (u.team_id === t.id) u.team_id = null }); return ok(null, 204) }
  }

  if (seg[0] === 'users') {
    if (method === 'GET' && !seg[1]) {
      const tid = q.get('team_id')
      return ok({ items: users.filter((u) => !tid || u.team_id === Number(tid)).map(fullUser) })
    }
    if (method === 'POST' && !seg[1]) {
      const u = { id: users.length + 1, name: String(b.name), email: (b.email as string) || null, team_id: (b.team_id as number) ?? null, status: 'active' as const, pause_message: null, paused_at: null, allowed_models: (b.allowed_models as string[]) ?? null, created_at: iso(now()), last_seen_at: null, devices: 0 }
      users.push(u)
      return ok(fullUser(u), 201)
    }
    const u = users.find((x) => x.id === Number(seg[1]))
    if (!u) return err(404, 'not_found', 'Developer not found')
    if (seg[2] === 'pause') { u.status = 'paused'; u.pause_message = (b.message as string) || null; u.paused_at = iso(now()); return ok(fullUser(u)) }
    if (seg[2] === 'resume') { u.status = 'active'; u.pause_message = null; u.paused_at = null; return ok(fullUser(u)) }
    if (seg[2] === 'enroll-codes') {
      const code = 'PG-' + Array.from({ length: 5 }).map(() => Math.random().toString(36).slice(2, 6).toUpperCase()).join('-') + '-' + Math.random().toString(36).slice(2, 4).toUpperCase()
      const expires_at = iso(new Date(Date.now() + 86400000))
      codes.unshift({ id: codes.length + 1, user_id: u.id, user_name: u.name, created_at: iso(now()), expires_at, used_at: null })
      const url = settings.server_url
      return ok({
        code, expires_at,
        commands: { mac: `sudo npx -y pacegate@2 enroll ${url} ${code}`, linux: `sudo npx -y pacegate@2 enroll ${url} ${code}`, windows: `npx -y pacegate@2 enroll ${url} ${code}   (run in an Administrator terminal)` },
        mdm: { managed_settings_json: { env: { CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'otlp', OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json', OTEL_EXPORTER_OTLP_ENDPOINT: url, OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Bearer <DEVICE_TOKEN>' }, hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'pacegate hook prompt' }] }] } } },
      }, 201)
    }
    if (method === 'GET') {
      const byModel = new Map<string, Req[]>()
      inWin('month', u.id).forEach((r) => byModel.set(r.model, [...(byModel.get(r.model) || []), r]))
      return ok({ ...fullUser(u), device_list: devices.filter((d) => d.user_id === u.id), by_model: [...byModel].map(([model, l]) => { const x = usage(l); return { model, usd: x.usd, tokens: x.tokens, requests: x.requests } }).sort((a, c) => c.usd - a.usd) })
    }
    if (method === 'PATCH') { Object.assign(u, b); return ok(fullUser(u)) }
    if (method === 'DELETE') { users.splice(users.indexOf(u), 1); return ok(null, 204) }
  }

  if (seg[0] === 'budgets') {
    if (method === 'GET') return ok({ items: budgets })
    if (method === 'POST') { const x = { ...(b as unknown as Budget), id: Math.max(0, ...budgets.map((y) => y.id)) + 1, created_at: iso(now()) }; budgets.push(x); return ok(x, 201) }
    const x = budgets.find((y) => y.id === Number(seg[1]))
    if (!x) return err(404, 'not_found', 'Budget not found')
    if (method === 'PATCH') { Object.assign(x, b); return ok(x) }
    if (method === 'DELETE') { budgets.splice(budgets.indexOf(x), 1); return ok(null, 204) }
  }

  if (path === 'enroll-codes') return ok({ items: codes })
  if (M === 'DELETE enroll-codes') { const i = codes.findIndex((c) => c.id === Number(seg[1])); codes.splice(i, 1); return ok(null, 204) }
  if (path === 'devices') return ok({ items: devices.filter((d) => !q.get('user_id') || d.user_id === Number(q.get('user_id'))) })
  if (M === 'DELETE devices') { const d = devices.find((x) => x.id === Number(seg[1])); if (d) d.revoked_at = iso(now()); return ok(null, 204) }

  if (path === 'overview') {
    const full = users.map(fullUser)
    const lastHour = reqs.filter((r) => r.ts > Date.now() - 3600000)
    const today = inWin('day')
    const byUser = new Map<number, Req[]>(); today.forEach((r) => byUser.set(r.user_id, [...(byUser.get(r.user_id) || []), r]))
    const byModel = new Map<string, Req[]>(); today.forEach((r) => byModel.set(r.model, [...(byModel.get(r.model) || []), r]))
    return ok({
      estimated: true, timezone: settings.timezone,
      totals: { day: usage(today), week: usage(inWin('week')), month: usage(inWin('month')) },
      burn_rate_usd_per_hour: +usage(lastHour).usd.toFixed(2), active_users_today: byUser.size, active_sessions_1h: new Set(lastHour.map((r) => r.session)).size,
      near_limit: full.flatMap((u) => u.budgets.filter((x) => x.state !== 'ok').map((x) => ({ user_id: u.id, name: u.name, budget: x }))).sort((a, c) => c.budget.pct - a.budget.pct).slice(0, 10),
      paused: full.filter((u) => u.status === 'paused').map((u) => ({ user_id: u.id, name: u.name })),
      top_users_today: [...byUser].map(([id, l]) => { const x = usage(l); return { user_id: id, name: users.find((u) => u.id === id)!.name, usd: x.usd, tokens: x.tokens, requests: x.requests } }).sort((a, c) => c.usd - a.usd),
      by_model_today: [...byModel].map(([model, l]) => { const x = usage(l); return { model, usd: x.usd, tokens: x.tokens, requests: x.requests } }).sort((a, c) => c.usd - a.usd),
      recent_activity: activity.slice(0, 20),
    })
  }
  if (path === 'usage/timeseries') {
    const days = Number(q.get('days') || 30), uid = q.get('user_id'), tid = q.get('team_id'), group = q.get('group') || 'none'
    const since = Date.now() - days * 86400000
    const map = new Map<string, TimePoint>()
    reqs.filter((r) => r.ts >= since && (!uid || r.user_id === Number(uid)) && (!tid || users.find((u) => u.id === r.user_id)?.team_id === Number(tid))).forEach((r) => {
      const key = group === 'model' ? r.model : group === 'user' ? users.find((u) => u.id === r.user_id)?.name || null : null
      const t = dayKey(r.ts)
      const k = `${t}|${key}`
      const p = map.get(k) || { t, key, usd: 0, tokens: 0, requests: 0 }
      p.usd += r.usd; p.tokens += r.in + r.out + r.cr + r.cc; p.requests++
      map.set(k, p)
    })
    return ok({ bucket: 'day', points: [...map.values()] })
  }
  if (path === 'pricing') {
    const P = (input: number, w: number, w1: number, r: number, o: number) => ({ input, cache_write: w, cache_write_1h: w1, cache_read: r, output: o })
    return ok({ source: 'mock', checked: '2026-12-12', models: { 'opus-5.5': P(4, 5, 8, 0.2, 20), 'sonnet-4.6': P(3, 3.75, 6, 0.3, 15), 'haiku-4.5': P(1, 1.25, 2, 0.1, 5) },
      fast_mode: { 'opus-5.5': { input: 8, output: 40 } }, unknown_model: P(15, 18.75, 30, 1.5, 75), web_search_usd_each: 0.01, us_inference_geo_multiplier: 1.1, custom: settings.pricing })
  }
  if (path === 'requests') {
    const uid = Number(q.get('user_id'))
    const l = reqs.filter((r) => !uid || r.user_id === uid).slice(-Number(q.get('limit') || 50)).reverse()
    return ok({ items: l.map((r, i) => ({ id: i + 1, ts: iso(new Date(r.ts)), event_ts: iso(new Date(r.ts)), user_id: r.user_id, user_name: users.find((u) => u.id === r.user_id)?.name || '', session_id: r.session, model: r.model, usd: r.usd,
      input_tokens: r.in, output_tokens: r.out, cache_read_tokens: r.cr, cache_creation_tokens: r.cc, cache_creation_1h_tokens: 0, web_search_requests: 0, duration_ms: null,
      query_source: i % 5 === 1 ? 'subagent' : 'main', price_source: 'builtin' })), next_before: null })
  }
  if (path === 'sessions') {
    const uid = Number(q.get('user_id'))
    const before = q.get('before')
    const map = new Map<string, Req[]>()
    reqs.filter((r) => !uid || r.user_id === uid).forEach((r) => map.set(r.session, [...(map.get(r.session) || []), r]))
    const all = [...map].map(([id, l]) => {
      const x = usage(l)
      const ts = l.map((r) => r.ts)
      return { id, user_id: l[0].user_id, user_name: users.find((u) => u.id === l[0].user_id)?.name || '', device_id: null, project: ['api-gateway', 'mobile-app', 'billing-service', 'design-system'][l[0].user_id % 4], first_at: iso(new Date(Math.min(...ts))), last_at: iso(new Date(Math.max(...ts))), usd: x.usd, tokens: x.tokens, requests: x.requests, models: [...new Set(l.map((r) => r.model))] }
    }).sort((a, c) => (a.last_at < c.last_at ? 1 : -1)).filter((s) => !before || s.last_at < before)
    const limit = Number(q.get('limit') || 50)
    return ok({ items: all.slice(0, limit), next_before: all.length > limit ? all[limit - 1].last_at : null })
  }
  if (path === 'activity') {
    const uid = Number(q.get('user_id'))
    const types = q.get('types')?.split(',')
    const l = activity.filter((a) => (!uid || a.user_id === uid) && (!types || types.includes(a.type)))
    return ok({ items: l.slice(0, Number(q.get('limit') || 50)), next_before: null })
  }
  if (path === 'audit') return ok({ items: audit, next_before: null })
  if (path === 'alerts/test') return ok({ ok: true, status: 200 })
  return err(404, 'not_found', `Mock has no route for ${method} ${path}`)
}

export function startMockLive(onReq: (d: never) => void, onAct: (d: never) => void) {
  const t = window.setInterval(() => {
    const u = users[Math.floor(Math.random() * 6)]
    if (u.status === 'paused') return
    const model = MODELS[Math.floor(Math.random() * 2)]
    const usdV = +(0.02 + Math.random() * 0.3).toFixed(4)
    const r: Req = { ts: Date.now(), user_id: u.id, model, usd: usdV, in: 4000, out: 1200, cr: 60000, cc: 2000, session: `live-${u.id}` }
    reqs.push(r)
    onReq({ ts: iso(now()), user_id: u.id, user_name: u.name, session_id: r.session, model, usd: usdV, tokens: 67200, input_tokens: 4000, output_tokens: 1200 } as never)
    if (Math.random() < 0.08) {
      addAct('warn', u.id, `Daily budget at ${80 + Math.floor(Math.random() * 15)}%`, 0)
      onAct(activity[0] as never)
    }
  }, 4000)
  return () => window.clearInterval(t)
}
