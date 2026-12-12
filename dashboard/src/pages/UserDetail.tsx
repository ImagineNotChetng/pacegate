import { useEffect, useMemo, useState } from 'react'
import { api, qs } from '../lib/api'
import { invalidate, useApi, useNow } from '../lib/hooks'
import { useSession } from '../lib/session'
import { href, navigate } from '../lib/router'
import { UNKNOWN_PRICE_HINT, ago, dateTime, int, modelName, sourceLabel, timeOnly, tokens, usd } from '../lib/format'
import type { Activity, Budget, Device, Metric, Page, RequestRow, Session, Team, TimePoint, UserDetail } from '../lib/types'
import { BarList, StackedBars, lastNDays, seriesColor } from '../components/charts'
import { ActivityRow, BudgetMeter, ModelChips, UnknownPrice } from '../components/domain'
import { BudgetFormModal, PauseModal, UserFormModal, resumeUser } from '../components/forms'
import { Icon } from '../components/icons'
import {
  Avatar, Button, ConfirmDialog, EmptyState, ErrorState, Estimated, Panel, Segmented, Skeleton, SkeletonRows, StateBadge, Tag, Td, Th, useToast, LinkButton } from '../components/ui'

export function UserDetailPage({ id }: { id: number }) {
  const toast = useToast()
  const now = useNow(30000)
  const { settings } = useSession()
  const u = useApi<UserDetail>(`users/${id}`, [`user:${id}`, 'users'])
  const teams = useApi<{ items: Team[] }>('teams', ['teams'])
  const budgets = useApi<{ items: Budget[] }>('budgets', ['budgets'])
  const [metric, setMetric] = useState<Metric>('usd')
  const ts = useApi<{ points: TimePoint[] }>(`usage/timeseries${qs({ days: 30, user_id: id, group: 'model', bucket: 'day' })}`, [`user:${id}`])
  const activity = useApi<Page<Activity>>(`activity${qs({ user_id: id, limit: 8 })}`, [`user:${id}`, 'activity'])
  const days = useMemo(() => lastNDays(30, settings.timezone, new Date(now)), [settings.timezone, now])

  const [editing, setEditing] = useState(false)
  const [pausing, setPausing] = useState(false)
  const [budgetEdit, setBudgetEdit] = useState<Budget | null | undefined>(undefined)
  const [deleting, setDeleting] = useState(false)
  const [delBusy, setDelBusy] = useState(false)

  if (u.error) {
    return (
      <div className="py-10">
        <BackLink />
        {u.error.status === 404 ? <EmptyState title="Developer not found">They may have been deleted.</EmptyState> : <ErrorState error={u.error} onRetry={u.reload} />}
      </div>
    )
  }
  const user = u.data
  if (!user) {
    return (
      <div>
        <BackLink />
        <div className="mb-6 flex items-center gap-4"><Skeleton className="h-14 w-14 rounded-full" /><div className="space-y-2"><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-32" /></div></div>
        <Panel><SkeletonRows rows={6} /></Panel>
      </div>
    )
  }

  const own = new Set((budgets.data?.items || []).filter((b) => b.scope === 'user' && b.subject_id === user.id).map((b) => b.id))

  return (
    <>
      <BackLink />
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={user.name} size={52} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="truncate font-display text-[26px] font-[650] tracking-[-0.01em] text-ink">{user.name}</h1>
              <StateBadge state={user.state} />
            </div>
            <p className="mt-0.5 break-words text-sm text-ink-2 sm:truncate">
              {[user.email, user.team_name ? `Team ${user.team_name}` : 'No team', user.last_seen_at ? `seen ${ago(user.last_seen_at, now)}` : 'not seen yet'].filter(Boolean).join(', ')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {user.status === 'paused'
            ? <Button variant="primary" icon={<Icon.play />} onClick={() => resumeUser(user, toast)}>Resume</Button>
            : <Button icon={<Icon.pause />} onClick={() => setPausing(true)}>Pause</Button>}
          <Button icon={<Icon.edit />} onClick={() => setEditing(true)}>Edit</Button>
          <LinkButton href={href(`/enroll?user=${user.id}`)} icon={<Icon.enroll />}>Enroll a device</LinkButton>
        </div>
      </div>

      {user.status === 'paused' && (
        <div className="mb-6 rounded-panel border border-line bg-paused-soft px-4 py-3 text-sm text-ink">
          <span className="font-semibold">Paused{user.paused_at ? ` ${ago(user.paused_at, now)}` : ''}.</span>{' '}
          {user.pause_message ? <>They see: <q className="text-ink-2">{user.pause_message}</q></> : 'They see the default pause message.'}
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-6">
          <section aria-label="Usage summary" className="order-1 grid min-w-0 grid-cols-3 overflow-hidden rounded-panel border border-line bg-surface shadow-card xl:order-none">
            {(['day', 'week', 'month'] as const).map((p, i) => (
              <div key={p} className={`min-w-0 px-3 py-3.5 sm:px-5 sm:py-4 ${i ? 'border-l border-line' : ''}`}>
                <div className="truncate text-[13px] text-ink-2">{p === 'day' ? 'Today' : p === 'week' ? 'This week' : 'This month'}<span className="hidden text-ink-3 sm:inline">, est.</span></div>
                <div className="num mt-1 truncate font-display text-[19px] font-[650] tracking-[-0.01em] text-ink sm:text-[24px]">{usd(user.usage[p].usd)}</div>
                <div className="num truncate text-[12px] text-ink-3 sm:text-[12.5px]">{tokens(user.usage[p].tokens)} tok<span className="hidden sm:inline">, {int(user.usage[p].requests)} req</span></div>
              </div>
            ))}
          </section>

          <Panel
            className="order-3 xl:order-none"
            title="Daily usage by model"
            description={<>Last 30 days. <Estimated short /></>}
            actions={<Segmented size="sm" label="Metric" value={metric} onChange={setMetric} options={[{ value: 'usd', label: 'USD' }, { value: 'tokens', label: 'Tokens' }]} />}
          >
            {ts.loading && !ts.data ? <Skeleton className="h-[220px]" /> : ts.error ? <ErrorState error={ts.error} onRetry={ts.reload} /> : (
              <StackedBars points={ts.data?.points || []} days={days} metric={metric} group="model" caption={`${user.name}: daily usage by model`} />
            )}
          </Panel>

          <div className="order-6 min-w-0 xl:order-none"><SessionsPanel userId={user.id} /></div>

          <div className="order-7 min-w-0 xl:order-none"><RequestsPanel userId={user.id} /></div>
        </div>

        <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-6">
          <Panel
            className="order-2 xl:order-none"
            title="Budgets"
            description="Every budget that applies, tightest first"
            actions={<Button size="sm" icon={<Icon.plus />} onClick={() => setBudgetEdit(null)}>Add</Button>}
          >
            {user.budgets.length === 0 ? (
              <p className="py-4 text-[13px] text-ink-3">No budget applies. Usage is metered but never limited.</p>
            ) : (
              <ul className="space-y-4">
                {[...user.budgets].sort((a, b) => b.pct - a.pct).map((b) => (
                  <li key={b.id}>
                    <BudgetMeter b={b} now={now} />
                    {own.has(b.id) && (
                      <button type="button" className="mt-1 text-[12px] font-medium text-accent hover:underline" onClick={() => setBudgetEdit(budgets.data!.items.find((x) => x.id === b.id) || null)}>Edit personal budget</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Model rule" className="order-4 xl:order-none">
            <ModelChips models={user.effective_models} />
            <p className="mt-2 text-[12.5px] text-ink-3">
              {user.allowed_models === null ? (user.team_name ? `Inherited from team ${user.team_name}.` : 'No rule: every model is allowed.') : 'Set on this developer.'}
            </p>
          </Panel>

          <Panel title="This month by model" description="Estimated USD" className="order-5 xl:order-none">
            <BarList metric="usd" empty="No requests this month." items={(user.by_model || []).map((m) => ({ key: m.model, label: modelName(m.model), value: m.usd, color: seriesColor(m.model), sub: `${int(m.requests)} req`, note: m.unknown_price ? <UnknownPrice /> : undefined }))} />
          </Panel>

          <div className="order-8 min-w-0 xl:order-none"><DevicesPanel devices={user.device_list} userId={user.id} now={now} /></div>

          <Panel title="Recent events" bodyClass="!px-0 !pb-1" className="order-9 xl:order-none">
            {(activity.data?.items || []).length === 0 ? <p className="px-5 pb-4 text-[13px] text-ink-3">No warnings, blocks or pauses.</p> : (
              <ul className="divide-y divide-line">{activity.data!.items.map((a) => <ActivityRow key={a.id} a={a} now={now} />)}</ul>
            )}
          </Panel>

          <Panel title="Delete developer" className="order-10 border-block/30 xl:order-none">
            <p className="text-[13px] text-ink-2">Erases {user.name} and all their data: requests, sessions, devices and events. Their devices stop reporting. The audit log keeps only the name.</p>
            <Button className="mt-3" variant="danger-ghost" icon={<Icon.trash />} onClick={() => setDeleting(true)}>Delete developer and data</Button>
          </Panel>
        </div>
      </div>

      <UserFormModal open={editing} onClose={() => setEditing(false)} user={user} teams={teams.data?.items || []} />
      <PauseModal open={pausing} onClose={() => setPausing(false)} user={user} />
      <BudgetFormModal
        open={budgetEdit !== undefined}
        onClose={() => setBudgetEdit(undefined)}
        budget={budgetEdit}
        preset={{ scope: 'user', subject_id: user.id }}
        users={[{ id: user.id, name: user.name }]}
        teams={teams.data?.items || []}
      />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${user.name}?`}
        confirmLabel="Delete permanently"
        danger
        loading={delBusy}
        requireText={user.name}
        onConfirm={async () => {
          setDelBusy(true)
          try {
            await api.del(`users/${user.id}`)
            toast.ok(`${user.name} and their data were deleted`)
            invalidate('users', 'usage')
            navigate('/users')
          } catch (e) {
            toast.error((e as Error).message)
          } finally {
            setDelBusy(false)
          }
        }}
      >
        <p>This cannot be undone. All usage history for this developer is erased now, not at the end of the retention period.</p>
      </ConfirmDialog>
    </>
  )
}

function BackLink() {
  return (
    <a href={href('/users')} className="mb-4 inline-flex items-center gap-1 text-[13px] font-medium text-ink-2 hover:text-ink">
      <Icon.back /> Developers
    </a>
  )
}

function SessionsPanel({ userId }: { userId: number }) {
  const { settings } = useSession()
  const first = useApi<Page<Session>>(`sessions${qs({ user_id: userId, limit: 10 })}`, [`user:${userId}`])
  const [more, setMore] = useState<Session[]>([])
  const [cursor, setCursor] = useState<string | number | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setMore([]); setCursor(undefined) }, [first.data])
  const items = [...(first.data?.items || []), ...more]
  const next = cursor === undefined ? first.data?.next_before : cursor
  return (
    <Panel title="Sessions" description={settings.collect_project ? 'Project names are collected (Settings, Privacy).' : 'Project names are not collected.'} bodyClass="!px-0 !pb-0">
      {first.loading && !first.data ? <div className="px-5 pb-5"><SkeletonRows rows={4} /></div> : items.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-ink-3">No sessions yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line sm:hidden">
            {items.map((s) => (
              <li key={s.id} className="px-5 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[13.5px] text-ink">{dateTime(s.first_at)}</span>
                  <span className="num text-[13.5px] font-medium text-ink">{usd(s.usd)}</span>
                </div>
                <div className="mt-0.5 truncate text-[12.5px] text-ink-3">
                  {[settings.collect_project ? s.project : null, s.models.map(modelName).join(', '), `${int(s.requests)} req`].filter(Boolean).join(', ')}
                </div>
              </li>
            ))}
          </ul>
          <div className="relative hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[560px]">
              <thead className="border-y border-line bg-surface-2/50">
                <tr><Th>Started</Th><Th>Duration</Th>{settings.collect_project && <Th>Project</Th>}<Th>Models</Th><Th align="right">Requests</Th><Th align="right">Est. USD</Th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((s) => {
                  const mins = Math.max(1, Math.round((new Date(s.last_at).getTime() - new Date(s.first_at).getTime()) / 60000))
                  return (
                    <tr key={s.id}>
                      <Td className="whitespace-nowrap text-ink-2">{dateTime(s.first_at)}</Td>
                      <Td className="num whitespace-nowrap text-ink-2">{mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}</Td>
                      {settings.collect_project && <Td className="max-w-[160px] truncate text-ink">{s.project || '–'}</Td>}
                      <Td>
                        <span className="flex flex-wrap gap-x-2 gap-y-0.5">
                          {s.models.map((m) => (
                            <span key={m} className="inline-flex items-center gap-1 whitespace-nowrap text-[12.5px] text-ink-2">
                              <span className="h-2 w-2 rounded-[2px]" style={{ background: seriesColor(m) }} aria-hidden="true" />{modelName(m)}
                            </span>
                          ))}
                        </span>
                      </Td>
                      <Td align="right" className="num text-ink-2">{int(s.requests)}</Td>
                      <Td align="right" className="num font-medium text-ink">{usd(s.usd)}</Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {next != null && (
            <div className="border-t border-line px-5 py-3">
              <Button size="sm" loading={busy} onClick={async () => {
                setBusy(true)
                try {
                  const p = await api.get<Page<Session>>(`sessions${qs({ user_id: userId, limit: 20, before: next })}`)
                  setMore((m) => [...m, ...p.items])
                  setCursor(p.next_before)
                } finally { setBusy(false) }
              }}>Show older sessions</Button>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

const SOURCE_TONE: Record<string, 'neutral' | 'accent' | 'warn'> = { main: 'neutral', subagent: 'accent', compact: 'warn' }

/** The latest Claude API responses: model, source (main agent, subagent, compaction), tokens, estimated cost. */
function RequestsPanel({ userId }: { userId: number }) {
  const r = useApi<Page<RequestRow>>(`requests${qs({ user_id: userId, limit: 12 })}`, [`user:${userId}`])
  const items = r.data?.items || []
  return (
    <Panel title="Latest requests" description="One row per Claude reply, reported by the hooks when a turn ends" bodyClass="!px-0 !pb-0">
      {r.loading && !r.data ? <div className="px-5 pb-5"><SkeletonRows rows={4} /></div> : items.length === 0 ? (
        <p className="px-5 pb-5 text-[13px] text-ink-3">No requests yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line sm:hidden">
            {items.map((x) => (
              <li key={x.id} className="px-5 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-1.5 text-[13.5px] text-ink">
                    <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: seriesColor(x.model || 'unknown') }} aria-hidden="true" />
                    <span className="truncate">{modelName(x.model)}</span>
                  </span>
                  <span className="num shrink-0 text-[13.5px] font-medium text-ink">{usd(x.usd, { precise: true })}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-3">
                  <span className="num">{timeOnly(x.event_ts || x.ts)}</span>
                  <Tag tone={SOURCE_TONE[x.query_source] || 'neutral'}>{sourceLabel(x.query_source)}</Tag>
                  <span className="num">{tokens(x.input_tokens + x.output_tokens + x.cache_read_tokens + x.cache_creation_tokens)} tok</span>
                  {x.price_source === 'unknown' && <UnknownPrice />}
                </div>
              </li>
            ))}
          </ul>
          <div className="relative hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[560px]">
              <thead className="border-y border-line bg-surface-2/50">
                <tr><Th>Time</Th><Th>Model</Th><Th>Source</Th><Th align="right">Tokens</Th><Th align="right">Est. USD</Th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((x) => (
                  <tr key={x.id}>
                    <Td className="num whitespace-nowrap text-ink-2" title={`${dateTime(x.event_ts || x.ts)}, reported ${dateTime(x.ts)}`}>{timeOnly(x.event_ts || x.ts)}</Td>
                    <Td className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-ink">
                        <span className="h-2 w-2 rounded-[2px]" style={{ background: seriesColor(x.model || 'unknown') }} aria-hidden="true" />{modelName(x.model)}
                      </span>
                    </Td>
                    <Td><Tag tone={SOURCE_TONE[x.query_source] || 'neutral'}>{sourceLabel(x.query_source)}</Tag></Td>
                    <Td align="right" className="num whitespace-nowrap text-ink-2" title={`input ${int(x.input_tokens)}, output ${int(x.output_tokens)}, cache read ${int(x.cache_read_tokens)}, cache write ${int(x.cache_creation_tokens)}`}>
                      {tokens(x.input_tokens + x.output_tokens + x.cache_read_tokens + x.cache_creation_tokens)}
                    </Td>
                    <Td align="right" className="num whitespace-nowrap font-medium text-ink">
                      {x.price_source === 'unknown' && <span className="mr-1.5 text-[12px] font-normal text-warn" title={UNKNOWN_PRICE_HINT}>highest rate</span>}
                      {usd(x.usd, { precise: true })}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-[12px] text-ink-3">Main is the developer's conversation, Subagent a task Claude delegated, Compaction a conversation summary. Estimated from token counts and the price list.</p>
        </>
      )}
    </Panel>
  )
}

function DevicesPanel({ devices, userId, now }: { devices: Device[]; userId: number; now: number }) {
  const toast = useToast()
  const [revoking, setRevoking] = useState<Device | null>(null)
  const [busy, setBusy] = useState(false)
  const active = devices.filter((d) => !d.revoked_at)
  return (
    <Panel title="Devices" description={`${active.length} enrolled`} actions={<LinkButton size="sm" href={href(`/enroll?user=${userId}`)} icon={<Icon.plus />}>Enroll</LinkButton>}>
      {devices.length === 0 ? <p className="text-[13px] text-ink-3">No device enrolled yet. Usage appears after enrollment.</p> : (
        <ul className="space-y-3">
          {devices.map((d) => {
            const stale = !d.last_usage_at || now - new Date(d.last_usage_at).getTime() > 3 * 86400000
            return (
              <li key={d.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13.5px] font-medium text-ink">{d.hostname}</span>
                    {d.revoked_at ? <Tag tone="block">Revoked</Tag> : d.strict ? <Tag tone="accent">Strict</Tag> : null}
                  </div>
                  <div className="text-[12px] text-ink-3">
                    {platformName(d.platform)}, {d.os_user}{d.claude_version ? `, Claude Code ${d.claude_version}` : ''}
                  </div>
                  <div className={`text-[12px] ${!d.revoked_at && stale ? 'text-warn' : 'text-ink-3'}`}>
                    {d.last_usage_at ? `Last usage report ${ago(d.last_usage_at, now)}` : 'No usage reported yet'}
                  </div>
                </div>
                {!d.revoked_at && <Button size="sm" variant="danger-ghost" onClick={() => setRevoking(d)}>Revoke</Button>}
              </li>
            )
          })}
        </ul>
      )}
      <ConfirmDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Revoke ${revoking?.hostname}?`}
        confirmLabel="Revoke device"
        danger
        loading={busy}
        onConfirm={async () => {
          if (!revoking) return
          setBusy(true)
          try {
            await api.del(`devices/${revoking.id}`)
            toast.ok('Device revoked')
            invalidate(`user:${userId}`)
            setRevoking(null)
          } catch (e) {
            toast.error((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <p>The device token stops working right away. Its usage reports are rejected and its hooks follow the fail mode ({revoking?.fail_mode === 'closed' ? 'strict: prompts are blocked' : 'open: prompts are allowed but no longer metered'}).</p>
      </ConfirmDialog>
    </Panel>
  )
}

export function platformName(p: string) {
  return p === 'darwin' ? 'macOS' : p === 'win32' ? 'Windows' : p === 'linux' ? 'Linux' : p
}
