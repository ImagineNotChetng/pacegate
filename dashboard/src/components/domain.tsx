import { useCallback, useState } from 'react'
import { UNKNOWN_PRICE_HINT, ago, dateTime, metricShort, modelName, timeOnly, tokens, until, usd, windowElapsed } from '../lib/format'
import { useLiveItems, type LiveItem } from '../lib/live'
import type { Activity, ActivityType, BudgetState } from '../lib/types'
import { href } from '../lib/router'
import { useSession } from '../lib/session'
import { PaceBar, cx } from './ui'
import { seriesColor } from './charts'

/** Admin endpoints label personal budgets "Personal"; older servers said "Your budget" (kept as a fallback). */
export function adminLabel(label: string) {
  return label.replace(/^Your budget\b/, 'Personal')
}

/** Compact label for tables: "Team Platform $25/day". */
export function shortLabel(b: BudgetState) {
  const who = b.scope === 'user' ? 'Personal' : b.scope === 'org' ? 'Org' : (adminLabel(b.label).split(' · ')[0] || 'Team')
  const amt = b.metric === 'usd' ? '$' + (Number.isInteger(b.limit) ? b.limit : b.limit.toFixed(2)) : tokens(b.limit)
  return `${who} ${amt}/${b.period}`
}

export function BudgetMeter({ b, now = Date.now(), compact }: { b: BudgetState; now?: number; compact?: boolean }) {
  const label = compact ? shortLabel(b) : adminLabel(b.label)
  const { settings } = useSession()
  const elapsed = windowElapsed(b.window_start, b.resets_at, now)
  const tone = b.state === 'block' ? 'text-block' : b.state === 'warn' ? 'text-warn' : 'text-ink-2'
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className={cx('min-w-0 text-ink-2', compact ? 'truncate' : 'break-words')} title={adminLabel(b.label)}>{label}</span>
        <span className="num shrink-0">
          <span className={cx('font-medium', b.state === 'ok' ? 'text-ink' : tone)}>{metricShort(b.metric, b.used)}</span>
          {!compact && <span className="text-ink-3"> / {metricShort(b.metric, b.limit)}</span>}
          {compact && <span className="text-ink-3"> {Math.round(b.pct)}%</span>}
        </span>
      </div>
      <div className="mt-1.5">
        <PaceBar pct={b.pct} warnPct={b.effective_warn_pct ?? b.warn_pct ?? settings.warn_pct} elapsed={elapsed} state={b.state} size={compact ? 'sm' : 'md'} label={label} />
      </div>
      {!compact && (
        <div className="num mt-1 flex justify-between text-[11.5px] text-ink-3">
          <span className={tone}>{Math.round(b.pct)}% used{!b.hard && ' (soft)'}</span>
          <span>resets in {until(b.resets_at, now)}</span>
        </div>
      )}
    </div>
  )
}

const activityMeta: Record<ActivityType, { label: string; tone: string }> = {
  block: { label: 'Blocked', tone: 'bg-block-bar' },
  warn: { label: 'Warning', tone: 'bg-warn-bar' },
  pause: { label: 'Paused', tone: 'bg-paused-bar' },
  resume: { label: 'Resumed', tone: 'bg-ok-bar' },
  enroll: { label: 'Enrolled', tone: 'bg-accent' },
  revoke: { label: 'Revoked', tone: 'bg-paused-bar' },
  model_denied: { label: 'Model denied', tone: 'bg-warn-bar' },
  runaway: { label: 'Runaway session', tone: 'bg-block-bar' },
  alert_failed: { label: 'Alert failed', tone: 'bg-block-bar' },
}

export function ActivityRow({ a, now, fresh }: { a: Activity; now: number; fresh?: boolean }) {
  const m = activityMeta[a.type] || { label: a.type, tone: 'bg-ink-3' }
  return (
    <li className={cx('flex gap-3 px-5 py-2.5', fresh && 'live-new')}>
      <span className={cx('mt-[7px] h-2 w-2 shrink-0 rounded-full', m.tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
          <span className="font-medium text-ink">{m.label}</span>
          {a.user_name && a.user_id ? (
            <a className="text-ink-2 hover:text-accent hover:underline" href={href(`/users/${a.user_id}`)}>{a.user_name}</a>
          ) : a.user_name ? <span className="text-ink-2">{a.user_name}</span> : null}
        </div>
        <p className="mt-0.5 break-words text-[13px] text-ink-2">{a.message}</p>
      </div>
      <time className="num shrink-0 text-[12px] text-ink-3" dateTime={a.ts} title={dateTime(a.ts)}>{ago(a.ts, now)}</time>
    </li>
  )
}

/** Live feed: seeded with recent activity, then grows from /api/live (requests + activity). */
export function LiveFeed({ initial, now, userId, max = 10 }: { initial: Activity[]; now: number; userId?: number; max?: number }) {
  const [items, setItems] = useState<LiveItem[]>([])
  const onItem = useCallback(
    (it: LiveItem) => {
      if (userId && it.data.user_id !== userId) return
      setItems((l) => [it, ...l].slice(0, max))
    },
    [userId, max],
  )
  useLiveItems(onItem)

  const seeded = initial.filter((a) => !items.some((i) => i.kind === 'activity' && i.data.id === a.id)).slice(0, Math.max(0, max - items.length))
  if (!items.length && !seeded.length) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-[14px] font-medium text-ink">Waiting for activity</p>
        <p className="mx-auto mt-1 max-w-[40ch] text-[13px] text-ink-3">Usage appears when an enrolled developer's Claude Code turn ends. Warnings and blocks appear right away.</p>
      </div>
    )
  }
  return (
    <ul className="divide-y divide-line" aria-live="polite" aria-relevant="additions">
      {items.map((it) =>
        it.kind === 'activity' ? (
          <ActivityRow key={it.key} a={it.data} now={now} fresh />
        ) : (
          <li key={it.key} className="live-new flex items-center gap-3 px-5 py-2.5">
            <span className="h-2 w-2 shrink-0 rounded-[3px]" style={{ background: seriesColor(it.data.model) }} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-[13px]">
              <a className="font-medium text-ink hover:text-accent hover:underline" href={href(`/users/${it.data.user_id}`)}>{it.data.user_name}</a>
              <span className="text-ink-2"> used {modelName(it.data.model)}</span>
              {it.data.price_source === 'unknown' && <span className="text-warn" title={UNKNOWN_PRICE_HINT}> (price unknown)</span>}
            </div>
            <span className="num shrink-0 text-[13px] text-ink">{usd(it.data.usd, { precise: true })}</span>
            <span className="num hidden w-20 shrink-0 text-right text-[12px] text-ink-3 sm:block">{tokens(it.data.tokens)} tok</span>
            <time className="num hidden w-16 shrink-0 text-right text-[12px] text-ink-3 sm:block" dateTime={it.data.ts}>{timeOnly(it.data.ts)}</time>
          </li>
        ),
      )}
      {seeded.map((a) => <ActivityRow key={`s${a.id}`} a={a} now={now} />)}
    </ul>
  )
}

/** Hint for models missing from the price list (price_source "unknown"). */
export function UnknownPrice() {
  return <span className="text-warn" title={UNKNOWN_PRICE_HINT}>Price unknown, priced at the highest rate</span>
}

export function ModelChips({ models, empty = 'All models' }: { models: string[] | null; empty?: string }) {
  if (models === null) return <span className="text-[13px] text-ink-3">{empty}</span>
  if (models.length === 0) return <span className="text-[13px] font-medium text-block">No models</span>
  return (
    <span className="flex flex-wrap gap-1">
      {models.map((m) => (
        <span key={m} className="inline-flex h-[22px] items-center rounded-[6px] bg-surface-2 px-2 text-[12px] font-medium capitalize text-ink-2">{m}</span>
      ))}
    </span>
  )
}

export const MODEL_FAMILIES = ['opus', 'sonnet', 'haiku'] as const
