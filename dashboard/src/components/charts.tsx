import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { dayLabel, modelName, tokens as fmtTokens, usd } from '../lib/format'
import type { Metric, TimePoint } from '../lib/types'
import { cx } from './ui'

/* Series colors: fixed slot order, assigned once per entity per session, so a filter
   never repaints a model. More than 7 entities fold into "Other". */
const SLOTS = 4
const registry = new Map<string, number>()
// Known model families get a fixed home slot (Sonnet = brand indigo); other keys take the next free slot.
const HOME: [RegExp, number][] = [[/sonnet/i, 1], [/opus/i, 2], [/haiku/i, 3]]
export function seriesColor(key: string) {
  if (key === '__other') return 'var(--pg-series-other)'
  if (!registry.has(key)) {
    const used = new Set(registry.values())
    const home = HOME.find(([re]) => re.test(key))?.[1]
    let slot = home && !used.has(home) ? home : 0
    if (!slot) for (let i = 4; i <= SLOTS + 3 && !slot; i++) { const s = ((i - 1) % SLOTS) + 1; if (!used.has(s)) slot = s }
    if (!slot) return 'var(--pg-series-other)'
    registry.set(key, slot)
  }
  return `var(--pg-series-${registry.get(key)})`
}
export function registerSeries(keys: string[]) {
  ;[...keys].sort().forEach((k) => seriesColor(k))
}

export function seriesLabel(key: string, kind: 'model' | 'user' | 'none') {
  if (key === '__other') return 'Other'
  if (kind === 'model') return modelName(key)
  return key
}

interface StackedProps {
  points: TimePoint[]
  days: string[]               // full ordered list of buckets (gaps filled)
  metric: Metric
  group: 'model' | 'user' | 'none'
  height?: number
  labelFor?: (key: string) => string
  caption: string
}

/** Stacked daily columns with hover tooltip, legend and a table view. */
export function StackedBars({ points, days, metric, group, height = 220, labelFor, caption }: StackedProps) {
  const [hover, setHover] = useState<number | null>(null)
  const [asTable, setAsTable] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [asTable])

  const { keys, matrix, max, totals } = useMemo(() => {
    const totalsByKey = new Map<string, number>()
    for (const p of points) {
      const k = p.key ?? 'total'
      totalsByKey.set(k, (totalsByKey.get(k) || 0) + (metric === 'usd' ? p.usd : p.tokens))
    }
    let ks = [...totalsByKey.keys()].sort((a, b) => totalsByKey.get(b)! - totalsByKey.get(a)!)
    registerSeries(ks)
    const fold = ks.length > SLOTS
    const kept = fold ? ks.slice(0, SLOTS - 1) : ks
    if (fold) ks = [...kept, '__other']
    const idx = new Map(days.map((d, i) => [d, i]))
    const m = days.map(() => new Map<string, number>())
    for (const p of points) {
      const i = idx.get(p.t)
      if (i === undefined) continue
      let k = p.key ?? 'total'
      if (fold && !kept.includes(k)) k = '__other'
      m[i].set(k, (m[i].get(k) || 0) + (metric === 'usd' ? p.usd : p.tokens))
    }
    const t = m.map((row) => [...row.values()].reduce((a, b) => a + b, 0))
    return { keys: ks, matrix: m, max: Math.max(0, ...t), totals: t }
  }, [points, days, metric])

  const fmt = (n: number) => (metric === 'usd' ? usd(n) : fmtTokens(n))
  const label = (k: string) => (k === 'total' ? 'Total' : labelFor ? (k === '__other' ? 'Other' : labelFor(k)) : seriesLabel(k, group))
  const color = (k: string) => (k === 'total' ? 'var(--pg-series-1)' : seriesColor(k))

  const ticks = niceTicks(max)
  const top = ticks[ticks.length - 1] || 1
  const W = 1000
  const padL = 0
  const n = days.length || 1
  const slot = W / n
  const barW = Math.max(2, Math.min(28, slot * 0.62))
  const empty = max <= 0

  const tipIdx = hover
  const tipLeftPct = tipIdx != null ? ((tipIdx + 0.5) / n) * 100 : 0
  const maxLabels = Math.max(2, Math.floor(width / 64))
  const labelEvery = Math.max(1, Math.ceil(n / maxLabels))
  const tickFmt = (v: number) => (metric === 'usd' ? '$' + (v >= 1000 ? `${trimNum(v / 1000)}k` : trimNum(v)) : fmtTokens(v))

  return (
    <figure className="min-w-0">
      <figcaption className="sr-only">{caption}</figcaption>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {keys.length > 1 || (keys.length === 1 && keys[0] !== 'total') ? (
          <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
            {keys.map((k) => (
              <li key={k} className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color(k) }} aria-hidden="true" />
                <span className="truncate">{label(k)}</span>
              </li>
            ))}
          </ul>
        ) : <span />}
        <button type="button" className="text-[12px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-[300px] overflow-auto rounded-card border border-line">
          <table className="w-full text-[13px]">
            <thead className="sticky top-0 bg-surface-2">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-ink-3">Day</th>
                {keys.map((k) => <th key={k} className="whitespace-nowrap px-3 py-2 text-right font-medium text-ink-3">{label(k)}</th>)}
                <th className="px-3 py-2 text-right font-medium text-ink-3">Total</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={d} className="border-t border-line">
                  <td className="whitespace-nowrap px-3 py-1.5 text-ink-2">{dayLabel(d)}</td>
                  {keys.map((k) => <td key={k} className="num px-3 py-1.5 text-right text-ink">{fmt(matrix[i].get(k) || 0)}</td>)}
                  <td className="num px-3 py-1.5 text-right font-medium text-ink">{fmt(totals[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={wrap} className="relative flex gap-2">
          <div className="num flex shrink-0 flex-col justify-between pb-5 text-right text-[11px] text-ink-3" style={{ height }} aria-hidden="true">
            {[...ticks].reverse().map((t) => <span key={t} className="leading-none">{tickFmt(t)}</span>)}
          </div>
          <div className="relative min-w-0 flex-1">
            <svg
              viewBox={`0 0 ${W} ${height - 20}`}
              preserveAspectRatio="none"
              className="block w-full"
              style={{ height: height - 20 }}
              role="img"
              aria-label={caption}
              onMouseLeave={() => setHover(null)}
            >
              {ticks.map((t) => {
                const y = (height - 20) - (t / top) * (height - 24)
                return <line key={t} x1={0} x2={W} y1={y} y2={y} stroke="var(--pg-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              })}
              {days.map((_, i) => {
                const x = padL + i * slot + (slot - barW) / 2
                let y = height - 20
                const segs = keys.map((k) => ({ k, v: matrix[i].get(k) || 0 })).filter((s) => s.v > 0)
                return (
                  <g key={i} opacity={hover == null || hover === i ? 1 : 0.45}>
                    {segs.map((s, j) => {
                      const h = (s.v / top) * (height - 24)
                      y -= h
                      const gap = j < segs.length - 1 ? 1.5 : 0
                      return <rect key={s.k} x={x} y={y + gap} width={barW} height={Math.max(0, h - gap)} rx={j === segs.length - 1 ? 3 : 0} fill={color(s.k)} />
                    })}
                    <rect x={i * slot} y={0} width={slot} height={height - 20} fill="transparent" onMouseEnter={() => setHover(i)} />
                  </g>
                )
              })}
            </svg>
            <div className="relative h-5 text-[11px] text-ink-3" aria-hidden="true">
              {days.map((d, i) => {
                const last = i === n - 1
                const show = last || (i % labelEvery === 0 && n - 1 - i >= labelEvery)
                if (!show) return null
                const first = i === 0
                return (
                  <span key={d} className="num absolute top-1 whitespace-nowrap" style={{ left: `${((i + 0.5) / n) * 100}%`, transform: last ? 'translateX(-100%)' : first ? 'translateX(-30%)' : 'translateX(-50%)' }}>
                    {dayLabel(d)}
                  </span>
                )
              }              )}
            </div>
            {empty && (
              <div className="absolute inset-0 flex items-center justify-center pb-5 text-[13px] text-ink-3">No usage in this range yet</div>
            )}
            {tipIdx != null && !empty && (
              <div
                className="pointer-events-none absolute top-0 z-10 min-w-[160px] rounded-card border border-line bg-surface px-3 py-2 text-[12px] shadow-pop"
                style={{ left: `${tipLeftPct}%`, transform: `translateX(${tipLeftPct > 60 ? 'calc(-100% - 10px)' : '10px'})` }}
              >
                <div className="mb-1 font-medium text-ink">{dayLabel(days[tipIdx], 'long')}</div>
                {keys.filter((k) => (matrix[tipIdx].get(k) || 0) > 0).map((k) => (
                  <div key={k} className="flex items-center justify-between gap-4 text-ink-2">
                    <span className="flex min-w-0 items-center gap-1.5"><span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: color(k) }} /> <span className="truncate">{label(k)}</span></span>
                    <span className="num text-ink">{fmt(matrix[tipIdx].get(k) || 0)}</span>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t border-line pt-1 font-medium text-ink"><span>Total</span><span className="num">{fmt(totals[tipIdx])}</span></div>
              </div>
            )}
          </div>
        </div>
      )}
    </figure>
  )
}

function trimNum(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(v < 1 ? 2 : 1).replace(/\.0$/, '')
}

function niceTicks(max: number): number[] {
  if (max <= 0) return [0, 1]
  const raw = max / 4
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || mag * 10
  const out: number[] = []
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(+v.toFixed(6))
  return out
}

/** Horizontal bar list: magnitude by category, direct-labeled (no legend needed). */
export function BarList({ items, metric, empty }: { items: { key: string; label: ReactNode; value: number; sub?: ReactNode; note?: ReactNode; color?: string; href?: string }[]; metric: Metric; empty?: ReactNode }) {
  const max = Math.max(0, ...items.map((i) => i.value))
  if (!items.length) return <div className="py-6 text-center text-[13px] text-ink-3">{empty ?? 'Nothing yet'}</div>
  return (
    <ul className="space-y-3">
      {items.map((i) => {
        const content = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate font-medium text-ink">{i.label}</span>
              <span className="num shrink-0 text-ink">{metric === 'usd' ? usd(i.value) : fmtTokens(i.value)}{i.sub && <span className="ml-1.5 text-ink-3">{i.sub}</span>}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-track">
              <div className="h-full rounded-full" style={{ width: `${max ? Math.max(2, (i.value / max) * 100) : 0}%`, background: i.color || 'var(--pg-accent)' }} />
            </div>
            {i.note && <p className="mt-1 text-[11.5px] leading-snug">{i.note}</p>}
          </>
        )
        return (
          <li key={i.key}>
            {i.href ? <a href={i.href} className={cx('-mx-2 block rounded-md px-2 py-0.5 hover:bg-surface-2')}>{content}</a> : content}
          </li>
        )
      })}
    </ul>
  )
}

/** Fill a list of org-timezone days ending today (YYYY-MM-DD). */
export function lastNDays(n: number, tz: string, now = new Date()): string[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
  const today = fmt.format(now)
  const [y, m, d] = today.split('-').map(Number)
  const out: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - i))
    out.push(dt.toISOString().slice(0, 10))
  }
  return out
}
