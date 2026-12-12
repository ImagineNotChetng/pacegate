import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../lib/api'
import { useApi, useNow } from '../lib/hooks'
import { useSession } from '../lib/session'
import type { Activity, AlertEvent, Page, Settings, Webhook } from '../lib/types'
import { ActivityRow } from '../components/domain'
import { Icon } from '../components/icons'
import { Button, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Panel, Segmented, SkeletonRows, Tag, useToast } from '../components/ui'

const EVENTS: { value: AlertEvent; label: string; hint: string }[] = [
  { value: 'warn', label: 'Warning', hint: 'A developer crosses a warning threshold' },
  { value: 'block', label: 'Blocked', hint: 'A hard budget is reached' },
  { value: 'pause', label: 'Paused', hint: 'An admin pauses a developer' },
  { value: 'runaway', label: 'Runaway session', hint: 'One session spends fast' },
]
const ALERT_TYPES = new Set(['warn', 'block', 'pause', 'runaway', 'alert_failed'])

function hostOf(url: string) {
  try { return new URL(url).host } catch { return url }
}

export function AlertsPage() {
  const toast = useToast()
  const now = useNow(30000)
  const { settings, setSettings } = useSession()
  const hooks = settings.alerts.webhooks
  const [editing, setEditing] = useState<Webhook | null | undefined>(undefined)
  const [removing, setRemoving] = useState<Webhook | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [runUsd, setRunUsd] = useState(String(settings.alerts.runaway_usd))
  const [runMin, setRunMin] = useState(String(settings.alerts.runaway_minutes))
  const [savingRun, setSavingRun] = useState(false)
  const history = useApi<Page<Activity>>('activity?limit=100', ['activity'])

  async function saveAlerts(webhooks: Webhook[], extra: Partial<Settings['alerts']> = {}) {
    const s = await api.patch<Settings>('settings', { alerts: { ...settings.alerts, webhooks, ...extra } })
    setSettings(s)
    return s
  }

  async function test(w: Webhook) {
    setTesting(w.id)
    try {
      const r = await api.post<{ ok: boolean; status?: number; error?: string }>('alerts/test', { webhook_id: w.id })
      if (r.ok) toast.ok(`Test sent to ${hostOf(w.url)} (HTTP ${r.status})`)
      else toast.error(`Test failed: ${r.error || `HTTP ${r.status}`}`)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setTesting(null)
    }
  }

  const alerts = (history.data?.items || []).filter((a) => ALERT_TYPES.has(a.type)).slice(0, 25)
  const runawayOff = Number(runMin) === 0

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Send warnings, blocks, pauses and runaway sessions to Slack or any webhook. Each crossing alerts once per budget window."
        actions={<Button variant="primary" icon={<Icon.plus />} onClick={() => setEditing(null)}>Add destination</Button>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-6">
          <Panel title="Destinations" bodyClass="!px-0 !pb-0">
            {hooks.length === 0 ? (
              <EmptyState title="No destinations" action={<Button variant="primary" onClick={() => setEditing(null)}>Add a Slack webhook</Button>}>
                Paste a Slack incoming-webhook URL, or any URL that accepts JSON.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line border-t border-line">
                {hooks.map((w) => (
                  <li key={w.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Tag tone={w.kind === 'slack' ? 'accent' : 'neutral'}>{w.kind === 'slack' ? 'Slack' : 'JSON'}</Tag>
                        <span className="truncate text-sm font-medium text-ink" title={w.url}>{hostOf(w.url)}</span>
                      </div>
                      <div className="mt-1 text-[12.5px] text-ink-3">{w.events.map((e) => EVENTS.find((x) => x.value === e)?.label || e).join(', ') || 'No events'}</div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" loading={testing === w.id} onClick={() => test(w)}>Send test</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(w)} aria-label="Edit destination"><Icon.edit /></Button>
                      <Button size="sm" variant="ghost" onClick={() => setRemoving(w)} aria-label="Remove destination"><Icon.trash /></Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Runaway sessions" description="Alert when a single session spends fast, for example a loop that keeps retrying.">
            <form
              className="flex flex-col gap-4 sm:flex-row sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault()
                const usdV = Number(runUsd)
                const minV = Number(runMin)
                if (!(usdV > 0) || !(minV >= 0)) return toast.error('Enter a positive amount and minutes (0 turns it off).')
                setSavingRun(true)
                try {
                  await saveAlerts(hooks, { runaway_usd: usdV, runaway_minutes: Math.round(minV) })
                  toast.ok('Runaway rule saved')
                } catch (err) {
                  toast.error((err as Error).message)
                } finally {
                  setSavingRun(false)
                }
              }}
            >
              <Field label="More than (estimated USD)" htmlFor="ru" className="sm:w-48">
                <Input id="ru" inputMode="decimal" className="num" value={runUsd} onChange={(e) => setRunUsd(e.target.value)} />
              </Field>
              <Field label="Within (minutes)" htmlFor="rm" className="sm:w-40">
                <Input id="rm" inputMode="numeric" className="num" value={runMin} onChange={(e) => setRunMin(e.target.value)} />
              </Field>
              <Button type="submit" loading={savingRun}>Save rule</Button>
            </form>
            <p className="mt-3 text-[13px] text-ink-2">
              {runawayOff ? 'Runaway alerts are off. Set minutes above 0 to turn them on.' : <>Alerts when one session spends more than <span className="num font-medium text-ink">${runUsd}</span> within <span className="num font-medium text-ink">{runMin} minutes</span>. Set minutes to 0 to turn this off.</>}
            </p>
          </Panel>
        </div>

        <Panel title="Recent alerts" description="Warnings, blocks, pauses, runaway sessions and failed deliveries" bodyClass="!px-0 !pb-1">
          {history.loading && !history.data ? <div className="px-5 pb-4"><SkeletonRows rows={5} /></div> : alerts.length === 0 ? (
            <p className="px-5 pb-5 text-[13px] text-ink-3">Nothing has triggered an alert yet.</p>
          ) : (
            <ul className="divide-y divide-line">{alerts.map((a) => <ActivityRow key={a.id} a={a} now={now} />)}</ul>
          )}
        </Panel>
      </div>

      <WebhookModal
        open={editing !== undefined}
        hook={editing}
        onClose={() => setEditing(undefined)}
        onSave={async (w) => {
          const next = editing ? hooks.map((h) => (h.id === editing.id ? w : h)) : [...hooks, w]
          await saveAlerts(next)
          toast.ok(editing ? 'Destination saved' : 'Destination added')
        }}
      />
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Remove this destination?"
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (!removing) return
          try {
            await saveAlerts(hooks.filter((h) => h.id !== removing.id))
            toast.ok('Destination removed')
            setRemoving(null)
          } catch (e) {
            toast.error((e as Error).message)
          }
        }}
      >
        <p>Alerts stop going to {removing ? hostOf(removing.url) : ''}.</p>
      </ConfirmDialog>
    </>
  )
}

function WebhookModal({ open, hook, onClose, onSave }: { open: boolean; hook: Webhook | null | undefined; onClose: () => void; onSave: (w: Webhook) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [kind, setKind] = useState<Webhook['kind']>('slack')
  const [events, setEvents] = useState<AlertEvent[]>(['warn', 'block', 'pause', 'runaway'])
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setUrl(hook?.url || '')
    setKind(hook?.kind || 'slack')
    setEvents(hook?.events || ['warn', 'block', 'pause', 'runaway'])
    setErr(null)
  }, [open, hook])

  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const u = new URL(url.trim())
      if (!/^https?:$/.test(u.protocol)) throw new Error()
    } catch {
      return setErr('Enter a full URL starting with https://')
    }
    setBusy(true)
    try {
      await onSave({ id: hook?.id || Math.random().toString(36).slice(2, 10), url: url.trim(), kind, events })
      onClose()
    } catch (e2) {
      const ae = e2 as ApiError
      setErr(ae.fields ? Object.values(ae.fields)[0] : ae.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={hook ? 'Edit destination' : 'Add destination'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="wh-form" loading={busy}>{hook ? 'Save destination' : 'Add destination'}</Button></>}
    >
      <form id="wh-form" className="space-y-4" onSubmit={submit} noValidate>
        <Segmented label="Format" value={kind} onChange={setKind} options={[{ value: 'slack', label: 'Slack' }, { value: 'json', label: 'JSON webhook' }]} />
        <Field label={kind === 'slack' ? 'Slack incoming-webhook URL' : 'Webhook URL'} htmlFor="wh-url" error={err || undefined} hint={kind === 'slack' ? 'Slack: Apps, Incoming Webhooks, Add to channel.' : 'Receives a JSON POST with event, user, budget and message.'}>
          <Input id="wh-url" value={url} onChange={(e) => setUrl(e.target.value)} invalid={!!err} placeholder={kind === 'slack' ? 'https://hooks.slack.com/services/…' : 'https://example.com/pacegate'} autoFocus />
        </Field>
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium text-ink">Send these events</legend>
          <div className="space-y-2">
            {EVENTS.map((ev) => (
              <Checkbox key={ev.value} checked={events.includes(ev.value)} onChange={(on) => setEvents((l) => (on ? [...l, ev.value] : l.filter((x) => x !== ev.value)))}>
                <span className="font-medium">{ev.label}</span> <span className="text-ink-3">{ev.hint}</span>
              </Checkbox>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  )
}
