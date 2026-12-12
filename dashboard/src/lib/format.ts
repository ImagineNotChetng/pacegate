import type { Metric, Period } from './types'

let orgTz = 'UTC'
export function setOrgTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    orgTz = tz
  } catch {
    orgTz = 'UTC'
  }
}
export function getOrgTimezone() {
  return orgTz
}

export function usd(n: number | null | undefined, opts: { precise?: boolean } = {}) {
  const v = n ?? 0
  const abs = Math.abs(v)
  const digits = opts.precise ? (abs < 1 ? 3 : 2) : abs >= 1000 ? 0 : 2
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function tokens(n: number | null | undefined) {
  const v = n ?? 0
  const abs = Math.abs(v)
  if (abs >= 1e9) return trim(v / 1e9) + 'B'
  if (abs >= 1e6) return trim(v / 1e6) + 'M'
  if (abs >= 1e3) return trim(v / 1e3) + 'k'
  return String(Math.round(v))
}
function trim(v: number) {
  return v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/\.?0+$/, '')
}

export function int(n: number | null | undefined) {
  return (n ?? 0).toLocaleString('en-US')
}

export function metricValue(metric: Metric, n: number) {
  return metric === 'usd' ? usd(n) : tokens(n) + ' tokens'
}

export function metricShort(metric: Metric, n: number) {
  return metric === 'usd' ? usd(n) : tokens(n)
}

export const periodNoun: Record<Period, string> = { day: 'day', week: 'week', month: 'month' }
export const periodAdj: Record<Period, string> = { day: 'Today', week: 'This week', month: 'This month' }

/** Date+time in the org timezone. */
export function dateTime(iso: string | null | undefined) {
  if (!iso) return '–'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: orgTz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso))
}

export function timeOnly(iso: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: orgTz, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso))
}

export function dateOnly(iso: string | null | undefined) {
  if (!iso) return '–'
  return new Intl.DateTimeFormat('en-GB', { timeZone: orgTz, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
}

/** Day bucket strings are already org-timezone dates (YYYY-MM-DD). Never pass through Date in local tz. */
export function dayLabel(day: string, style: 'short' | 'long' = 'short') {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return style === 'short' ? `${d} ${months[m - 1]}` : `${d} ${months[m - 1]} ${y}`
}

/** "3 min ago" style relative time. */
export function ago(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  const d = Math.round(s / 86400)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

/** Time until, e.g. "resets in 5 h". */
export function until(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.round((new Date(iso).getTime() - now) / 1000))
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86400)} days`
}

/** Fraction of the budget window that has elapsed (0..1): the "pace" marker. */
export function windowElapsed(start: string, end: string, now = Date.now()) {
  const a = new Date(start).getTime()
  const b = new Date(end).getTime()
  if (!(b > a)) return null
  return Math.min(1, Math.max(0, (now - a) / (b - a)))
}

/** Short model name: "claude-sonnet-4-6" -> "Sonnet 4.6". */
export function modelName(m: string | null | undefined) {
  if (!m) return 'Unknown'
  const s = m.replace(/^claude-/, '').replace(/\[.*\]$/, '')
  const match = s.match(/^(opus|sonnet|haiku|fable)[-_]?([\d-]+)?/i)
  if (match) {
    const fam = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase()
    const ver = (match[2] || '').replace(/-\d{8}$/, '').replace(/-/g, '.').replace(/\.$/, '')
    return ver ? `${fam} ${ver}` : fam
  }
  return s
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?'
}

/** How every dollar figure is made (hooks report token counts; the server prices them). */
export const ESTIMATED = 'Estimated from token counts and the price list (Anthropic list prices or your custom prices)'

/** Request source: "main" | "subagent" | a side-call source such as "compact". */
export function sourceLabel(s: string | null | undefined) {
  if (!s || s === 'main') return 'Main'
  if (s === 'subagent') return 'Subagent'
  if (s === 'compact') return 'Compaction'
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/[_-]/g, ' ')
}

export const UNKNOWN_PRICE_HINT = 'Price unknown: not in the price list, so it is estimated at the highest known rate. Add a custom price in Settings, Pricing.'
