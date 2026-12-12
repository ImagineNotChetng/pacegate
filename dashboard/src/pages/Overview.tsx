import { useMemo, useState } from 'react'
import { useApi, useNow } from '../lib/hooks'
import { qs } from '../lib/api'
import { useSession } from '../lib/session'
import { href } from '../lib/router'
import { int, modelName, tokens, usd } from '../lib/format'
import type { Metric, Overview, TimePoint } from '../lib/types'
import { BarList, StackedBars, lastNDays, seriesColor } from '../components/charts'
import { BudgetMeter, LiveFeed, UnknownPrice } from '../components/domain'
import { Avatar, EmptyState, ErrorState, Estimated, PageHeader, Panel, Segmented, Skeleton, SkeletonRows, LinkButton } from '../components/ui'

export function OverviewPage() {
  const { settings } = useSession()
  const now = useNow(30000)
  const ov = useApi<Overview>('overview', ['usage', 'activity', 'users'])
  const [metric, setMetric] = useState<Metric>('usd')
  const [days, setDays] = useState<'14' | '30' | '90'>('30')
  const ts = useApi<{ bucket: string; points: TimePoint[] }>(`usage/timeseries${qs({ days, group: 'model', bucket: 'day' })}`, ['usage'])
  const dayList = useMemo(() => lastNDays(Number(days), settings.timezone, new Date(now)), [days, settings.timezone, now])

  const o = ov.data
  const loading = ov.loading && !o
  const noData = o && o.totals.month.requests === 0 && o.recent_activity.length === 0

  return (
    <>
      <PageHeader
        title="Overview"
        description={<>Claude Code usage across {settings.org_name || 'your organization'}. Dollar figures are <Estimated className="!text-[14px] !text-ink-2" short /> from token counts and the price list, not your invoice.</>}
      />
      {ov.error && <div className="mb-6"><ErrorState error={ov.error} onRetry={ov.reload} /></div>}

      {/* Spend strip: one band, four readings */}
      <section aria-label="Spend summary" className="mb-6 grid grid-cols-2 overflow-hidden rounded-panel border border-line bg-surface shadow-card xl:grid-cols-4">
        {(['day', 'week', 'month'] as const).map((p, i) => (
          <div key={p} className={`min-w-0 px-4 py-4 sm:px-5 ${i === 1 ? 'border-l border-line' : ''} ${i === 2 ? 'border-t border-line xl:border-t-0 xl:border-l' : ''}`}>
            <div className="text-[13px] text-ink-2">{p === 'day' ? 'Today' : p === 'week' ? 'This week' : 'This month'}</div>
            {loading ? <Skeleton className="mt-2 h-8 w-28" /> : (
              <div className="num mt-1 truncate font-display text-[22px] font-[650] tracking-[-0.01em] text-ink sm:text-[28px]">{usd(o?.totals[p].usd)}</div>
            )}
            {!loading && <div className="num mt-0.5 text-[12px] text-ink-3 sm:text-[12.5px]">{tokens(o?.totals[p].tokens)} tokens<span className="hidden sm:inline">, {int(o?.totals[p].requests)} requests</span></div>}
          </div>
        ))}
        <div className="min-w-0 border-l border-t border-line bg-surface-2/60 px-4 py-4 sm:px-5 xl:border-t-0">
          <div className="text-[13px] text-ink-2">Burn rate<span className="hidden sm:inline">, last hour</span></div>
          {loading ? <Skeleton className="mt-2 h-8 w-24" /> : (
            <div className="num mt-1 truncate font-display text-[22px] font-[650] tracking-[-0.01em] text-ink sm:text-[28px]">
              {usd(o?.burn_rate_usd_per_hour)}<span className="text-[15px] font-medium text-ink-3">/h</span>
            </div>
          )}
          {!loading && <div className="num mt-0.5 text-[12px] text-ink-3 sm:text-[12.5px]">{o?.active_sessions_1h ?? 0} active sessions<span className="hidden sm:inline">, {o?.active_users_today ?? 0} developers today</span></div>}
        </div>
      </section>

      {noData && (
        <Panel className="mb-6">
          <EmptyState title="No usage yet" action={<LinkButton variant="primary" href={href('/enroll')}>Enroll a device</LinkButton>}>
            Add developers, then enroll their machines. Usage shows up here when their first Claude Code turn ends.
          </EmptyState>
        </Panel>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] xl:items-start">
        <Panel
          title="Spend by model"
          description={metric === 'usd' ? 'Estimated USD per day' : 'Tokens per day (input, output and cache)'}
          actions={
            <div className="flex flex-wrap gap-2">
              <Segmented size="sm" label="Metric" value={metric} onChange={setMetric} options={[{ value: 'usd', label: 'USD' }, { value: 'tokens', label: 'Tokens' }]} />
              <Segmented size="sm" label="Range" value={days} onChange={setDays} options={[{ value: '14', label: '14d' }, { value: '30', label: '30d' }, { value: '90', label: '90d' }]} />
            </div>
          }
        >
          {ts.loading && !ts.data ? <Skeleton className="h-[240px] w-full" /> : ts.error ? <ErrorState error={ts.error} onRetry={ts.reload} /> : (
            <StackedBars points={ts.data?.points || []} days={dayList} metric={metric} group="model" height={240} caption={`Spend by model, last ${days} days`} />
          )}
        </Panel>

        <Panel title="Near limit" description="Developers at or above a warning threshold" bodyClass="px-5 pb-5 pt-3">
          {loading ? <SkeletonRows rows={4} /> : o && o.near_limit.length === 0 && o.paused.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-[14px] font-medium text-ink">Everyone is on pace</p>
              <p className="mt-1 text-[13px] text-ink-3">No developer is near a budget limit.</p>
            </div>
          ) : (
            <ul className="space-y-4">
              {o && o.near_limit.length === 0 && <li className="text-[13px] text-ink-3">No developer is near a budget limit.</li>}
              {o?.near_limit.map((n) => (
                <li key={`${n.user_id}-${n.budget.id}`}>
                  <a href={href(`/users/${n.user_id}`)} className="-mx-2 block rounded-md px-2 py-1 hover:bg-surface-2">
                    <div className="mb-1 flex items-center gap-2">
                      <Avatar name={n.name} size={22} />
                      <span className="truncate text-[13.5px] font-medium text-ink">{n.name}</span>
                    </div>
                    <BudgetMeter b={n.budget} now={now} />
                  </a>
                </li>
              ))}
              {o && o.paused.length > 0 && (
                <li className="border-t border-line pt-3">
                  <div className="mb-2 text-[12.5px] font-medium text-ink-3">Paused</div>
                  <div className="flex flex-wrap gap-2">
                    {o.paused.map((p) => (
                      <a key={p.user_id} href={href(`/users/${p.user_id}`)} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-paused-soft pl-1 pr-2.5 text-[12.5px] font-medium text-paused hover:underline">
                        <Avatar name={p.name} size={20} /> {p.name}
                      </a>
                    ))}
                  </div>
                </li>
              )}
            </ul>
          )}
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] xl:items-start">
        <Panel title="Live feed" description="Usage reports (sent when a turn ends) and policy events" bodyClass="!px-0 !pb-1">
          {loading ? <div className="px-5 pb-4"><SkeletonRows rows={6} /></div> : <LiveFeed initial={o?.recent_activity || []} now={now} />}
        </Panel>
        <div className="grid min-w-0 gap-6">
          <Panel title="Top developers today" description="Estimated USD">
            {loading ? <SkeletonRows rows={4} /> : (
              <BarList
                metric="usd"
                empty="No requests today yet."
                items={(o?.top_users_today || []).slice(0, 6).map((u) => ({
                  key: String(u.user_id), label: u.name, value: u.usd, href: href(`/users/${u.user_id}`), sub: `${tokens(u.tokens)} tok`,
                }))}
              />
            )}
          </Panel>
          <Panel title="Model mix today" description="Estimated USD">
            {loading ? <SkeletonRows rows={3} /> : (
              <BarList
                metric="usd"
                empty="No requests today yet."
                items={(o?.by_model_today || []).map((m) => ({
                  key: m.model, label: modelName(m.model), value: m.usd, color: seriesColor(m.model), sub: `${int(m.requests)} req`,
                  note: m.unknown_price ? <UnknownPrice /> : undefined,
                }))}
              />
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}
