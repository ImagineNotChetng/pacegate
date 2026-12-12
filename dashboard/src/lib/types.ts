// Types mirror /API.md (Pacegate 2.0 HTTP API contract). Keep in sync.

export type Period = 'day' | 'week' | 'month'
export type Metric = 'usd' | 'tokens'
export type BudgetLevel = 'ok' | 'warn' | 'block'
export type UserState = 'ok' | 'warn' | 'block' | 'paused'

export interface Admin {
  id: number
  username: string
  created_at: string
  last_login_at: string | null
}

export interface Webhook {
  id: string
  url: string
  kind: 'slack' | 'json'
  events: AlertEvent[]
}
export type AlertEvent = 'warn' | 'block' | 'pause' | 'runaway'

export interface ModelPrice {
  input: number
  output: number
  cache_read: number
  cache_write: number
}

export interface Settings {
  org_name: string
  timezone: string
  fail_mode: 'open' | 'closed'
  warn_pct: number
  retention_days: number
  collect_project: boolean
  pricing: Record<string, ModelPrice> | null
  alerts: { webhooks: Webhook[]; runaway_usd: number; runaway_minutes: number }
  notice: string
  licensed_confirmed_at: string | null
  server_url: string
}

export interface Usage {
  usd: number
  tokens: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens: number
  requests: number
}

export interface Budget {
  id: number
  scope: 'user' | 'team' | 'org'
  subject_id: number | null
  per_member: boolean
  metric: Metric
  period: Period
  limit: number
  warn_pct: number | null
  hard: boolean
  created_at: string
}

export interface BudgetState extends Budget {
  used: number
  pct: number
  state: BudgetLevel
  window_start: string
  resets_at: string
  label: string
  effective_warn_pct?: number
}

export interface Team {
  id: number
  name: string
  allowed_models: string[] | null
  member_count: number
  created_at: string
}

export interface User {
  id: number
  name: string
  email: string | null
  team_id: number | null
  team_name: string | null
  status: 'active' | 'paused'
  pause_message: string | null
  paused_at: string | null
  allowed_models: string[] | null
  effective_models: string[] | null
  created_at: string
  last_seen_at: string | null
  devices: number
  usage: Record<Period, Usage>
  budgets: BudgetState[]
  state: UserState
}

export interface Device {
  id: number
  user_id: number
  user_name: string
  hostname: string
  platform: string
  os_user: string
  claude_version: string | null
  pacegate_version: string | null
  strict: boolean
  fail_mode: 'open' | 'closed'
  account_email: string | null
  created_at: string
  last_seen_at: string | null
  last_telemetry_at: string | null
  revoked_at: string | null
}

export interface ModelSlice {
  model: string
  usd: number
  tokens: number
  requests: number
}

export interface UserDetail extends User {
  device_list: Device[]
  by_model: ModelSlice[]
}

export type ActivityType =
  | 'block' | 'warn' | 'pause' | 'resume' | 'enroll' | 'revoke'
  | 'model_denied' | 'runaway' | 'alert_failed'

export interface Activity {
  id: number
  ts: string
  type: ActivityType
  user_id: number | null
  user_name: string | null
  message: string
  details: Record<string, unknown>
}

export interface Overview {
  estimated: boolean
  timezone: string
  totals: Record<Period, Usage>
  burn_rate_usd_per_hour: number
  active_users_today: number
  active_sessions_1h: number
  near_limit: { user_id: number; name: string; budget: BudgetState }[]
  paused: { user_id: number; name: string }[]
  top_users_today: { user_id: number; name: string; usd: number; tokens: number; requests: number }[]
  by_model_today: ModelSlice[]
  recent_activity: Activity[]
}

export interface TimePoint {
  t: string
  key: string | null
  usd: number
  tokens: number
  requests: number
}

export interface Session {
  id: string
  user_id: number
  user_name: string
  device_id: number | null
  project: string | null
  first_at: string
  last_at: string
  usd: number
  tokens: number
  requests: number
  models: string[]
}

export interface EnrollCode {
  code: string
  expires_at: string
  commands: { mac: string; linux: string; windows: string }
  mdm: { managed_settings_json: unknown }
}

export interface EnrollCodeRow {
  id: number
  user_id: number
  user_name: string
  created_at: string
  expires_at: string
  used_at: string | null
}

export interface AuditEntry {
  id: number
  ts: string
  admin_id: number | null
  admin_username: string | null
  action: string
  target: string | null
  details: Record<string, unknown>
  ip: string | null
}

export interface Page<T> {
  items: T[]
  next_before: number | string | null
}

export interface LiveRequest {
  ts: string
  user_id: number
  user_name: string
  session_id: string
  model: string
  usd: number
  tokens: number
  input_tokens: number
  output_tokens: number
}
