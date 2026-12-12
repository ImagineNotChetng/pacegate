import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, ApiError, apiUrl } from '../lib/api'
import { invalidate, useApi } from '../lib/hooks'
import { useSession } from '../lib/session'
import { dateOnly, dateTime } from '../lib/format'
import type { Admin, ModelPrice, Settings } from '../lib/types'
import { Icon } from '../components/icons'
import { Button, ConfirmDialog, Field, Input, PageHeader, Panel, Select, Switch, Textarea, cx, useToast, LinkButton } from '../components/ui'

function tzList(): string[] {
  try {
    const l = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone')
    return l.includes('UTC') ? l : ['UTC', ...l]
  } catch {
    return ['UTC']
  }
}

/** Saves a subset of settings; shows field errors inline. */
function useSettingsSave() {
  const { setSettings } = useSession()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  async function save(patch: Partial<Settings> & { licensed_confirm?: boolean }, okText = 'Settings saved') {
    setBusy(true)
    setFields({})
    try {
      const s = await api.patch<Settings>('settings', patch)
      setSettings(s)
      invalidate('settings', 'usage', 'users')
      toast.ok(okText)
      return true
    } catch (e) {
      const ae = e as ApiError
      setFields(ae.fields || {})
      toast.error(ae.message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { save, busy, fields }
}

function SaveRow({ busy, dirty, children }: { busy: boolean; dirty: boolean; children?: ReactNode }) {
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <span className="text-[12.5px] text-ink-3">{children}</span>
      <Button type="submit" variant="primary" className="ml-auto" loading={busy} disabled={!dirty}>Save changes</Button>
    </div>
  )
}

export function SettingsPage() {
  const nav = [
    ['org', 'Organization'], ['enforcement', 'Enforcement'], ['privacy', 'Privacy and data'], ['pricing', 'Pricing'], ['admins', 'Admins'], ['export', 'Export'],
  ]
  return (
    <>
      <PageHeader title="Settings" description="Organization-wide defaults. Changes apply to every enrolled device within about 15 seconds." />
      <div className="grid gap-8 lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="hidden lg:block">
          <ul className="sticky top-8 space-y-0.5 text-[13.5px]">
            {nav.map(([id, l]) => (
              <li key={id}><a href={`#/settings`} onClick={(e) => { e.preventDefault(); document.getElementById(`s-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} className="block rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-surface-2 hover:text-ink">{l}</a></li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
          <OrgSection />
          <EnforcementSection />
          <PrivacySection />
          <PricingSection />
          <AdminsSection />
          <ExportSection />
        </div>
      </div>
    </>
  )
}

function OrgSection() {
  const { settings } = useSession()
  const { save, busy, fields } = useSettingsSave()
  const tzs = useMemo(tzList, [])
  const [f, setF] = useState({ org_name: settings.org_name, timezone: settings.timezone, server_url: settings.server_url })
  const dirty = f.org_name !== settings.org_name || f.timezone !== settings.timezone || f.server_url !== settings.server_url
  return (
    <Panel id="s-org" title="Organization">
      <form onSubmit={(e) => { e.preventDefault(); save(f) }} noValidate>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Organization name" htmlFor="st-org" error={fields.org_name}>
            <Input id="st-org" value={f.org_name} onChange={(e) => setF({ ...f, org_name: e.target.value })} invalid={!!fields.org_name} />
          </Field>
          <Field label="Timezone" htmlFor="st-tz" hint="Days, weeks and months reset at midnight here." error={fields.timezone}>
            <Select id="st-tz" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>
              {tzs.map((t) => <option key={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Public server URL" htmlFor="st-url" className="md:col-span-2" hint="Used in enrollment commands. Must be reachable from developer machines." error={fields.server_url}>
            <Input id="st-url" value={f.server_url} onChange={(e) => setF({ ...f, server_url: e.target.value })} invalid={!!fields.server_url} placeholder="https://pacegate.example.com" />
          </Field>
        </div>
        <SaveRow busy={busy} dirty={dirty}>
          {settings.licensed_confirmed_at ? `Licensing confirmed ${dateOnly(settings.licensed_confirmed_at)}.` : 'Licensing not confirmed yet (see the banner above).'}
        </SaveRow>
      </form>
    </Panel>
  )
}

function EnforcementSection() {
  const { settings } = useSession()
  const { save, busy, fields } = useSettingsSave()
  const [mode, setMode] = useState(settings.fail_mode)
  const [warn, setWarn] = useState(String(settings.warn_pct))
  const dirty = mode !== settings.fail_mode || warn !== String(settings.warn_pct)
  const opts = [
    { v: 'open' as const, title: 'Open (recommended)', body: 'If the server cannot be reached, developers keep working. Pacegate is a guardrail, not a wall.' },
    { v: 'closed' as const, title: 'Strict', body: 'If the server cannot be reached, prompts are blocked. Developers are told strict mode is on.' },
  ]
  return (
    <Panel id="s-enforcement" title="Enforcement">
      <form onSubmit={(e) => { e.preventDefault(); save({ fail_mode: mode, warn_pct: Number(warn) }) }} noValidate>
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium text-ink">When the server is unreachable</legend>
          <div className="grid gap-3 md:grid-cols-2" role="radiogroup">
            {opts.map((o) => (
              <button key={o.v} type="button" role="radio" aria-checked={mode === o.v} onClick={() => setMode(o.v)}
                className={cx('rounded-card border p-3.5 text-left transition-colors', mode === o.v ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-ink-3')}>
                <div className="flex items-center gap-2 text-sm font-medium text-ink">
                  <span className={cx('flex h-4 w-4 items-center justify-center rounded-full border', mode === o.v ? 'border-accent' : 'border-line-strong')}>{mode === o.v && <span className="h-2 w-2 rounded-full bg-accent" />}</span>
                  {o.title}
                </div>
                <p className="mt-1 pl-6 text-[12.5px] text-ink-2">{o.body}</p>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[12.5px] text-ink-3">Applies to new enrollments and to the hook's behaviour on existing devices.</p>
        </fieldset>
        <Field label="Default warning threshold (%)" htmlFor="st-warn" className="mt-5 max-w-[240px]" hint="Budgets without their own threshold warn here." error={fields.warn_pct}>
          <Input id="st-warn" inputMode="numeric" className="num" value={warn} onChange={(e) => setWarn(e.target.value)} invalid={!!fields.warn_pct} />
        </Field>
        <SaveRow busy={busy} dirty={dirty} />
      </form>
    </Panel>
  )
}

function PrivacySection() {
  const { settings } = useSession()
  const { save, busy, fields } = useSettingsSave()
  const [project, setProject] = useState(settings.collect_project)
  const [ret, setRet] = useState(String(settings.retention_days))
  const [notice, setNotice] = useState(settings.notice)
  const dirty = project !== settings.collect_project || ret !== String(settings.retention_days) || notice !== settings.notice
  return (
    <Panel id="s-privacy" title="Privacy and data" description="Pacegate stores usage metadata only: cost, tokens, model, timing. Never prompt text or file contents.">
      <form onSubmit={(e) => { e.preventDefault(); save({ collect_project: project, retention_days: Number(ret), notice }) }} noValidate>
        <div className="space-y-5">
          <Switch checked={project} onChange={setProject} label="Collect project names" description="Stores the folder name of each session (for example api-gateway) so you can see usage per project. Off by default." />
          <Field label="Keep usage data for (days)" htmlFor="st-ret" className="max-w-[240px]" hint="7 to 3650. Older data is deleted daily." error={fields.retention_days}>
            <Input id="st-ret" inputMode="numeric" className="num" value={ret} onChange={(e) => setRet(e.target.value)} invalid={!!fields.retention_days} />
          </Field>
          <Field label="Notice shown to developers" htmlFor="st-notice" hint="Shown at enrollment and by pacegate status. Keep it plain and accurate." error={fields.notice}>
            <Textarea id="st-notice" value={notice} onChange={(e) => setNotice(e.target.value)} maxLength={600} />
          </Field>
        </div>
        <SaveRow busy={busy} dirty={dirty}>To erase one developer's data now, open them and choose Delete.</SaveRow>
      </form>
    </Panel>
  )
}

type PriceRow = { key: string; input: string; output: string; cache_read: string; cache_write: string }
const PRICE_COLS: { k: keyof ModelPrice; l: string }[] = [
  { k: 'input', l: 'Input' }, { k: 'output', l: 'Output' }, { k: 'cache_read', l: 'Cache read' }, { k: 'cache_write', l: 'Cache write' },
]

function PricingSection() {
  const { settings } = useSession()
  const { save, busy, fields } = useSettingsSave()
  const toRows = (p: Settings['pricing']): PriceRow[] =>
    Object.entries(p || {}).map(([key, v]) => ({ key, input: String(v.input), output: String(v.output), cache_read: String(v.cache_read), cache_write: String(v.cache_write) }))
  const [custom, setCustom] = useState(settings.pricing !== null)
  const [rows, setRows] = useState<PriceRow[]>(() => (settings.pricing ? toRows(settings.pricing) : []))
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setErr(null) }, [rows, custom])
  const original = JSON.stringify(settings.pricing)

  function build(): Settings['pricing'] | undefined {
    if (!custom) return null
    const out: Record<string, ModelPrice> = {}
    for (const r of rows) {
      if (!r.key.trim()) { setErr('Every row needs a model name.'); return undefined }
      const vals = PRICE_COLS.map((c) => Number(r[c.k]))
      if (vals.some((v) => !(v >= 0) || Number.isNaN(v))) { setErr(`Prices for "${r.key}" must be numbers of 0 or more.`); return undefined }
      out[r.key.trim().toLowerCase()] = { input: vals[0], output: vals[1], cache_read: vals[2], cache_write: vals[3] }
    }
    if (!Object.keys(out).length) { setErr('Add at least one model, or switch back to Claude Code estimates.'); return undefined }
    return out
  }
  const draft = custom ? JSON.stringify(Object.fromEntries(rows.map((r) => [r.key.trim().toLowerCase(), { input: Number(r.input), output: Number(r.output), cache_read: Number(r.cache_read), cache_write: Number(r.cache_write) }]))) : 'null'
  const dirty = draft !== original

  return (
    <Panel id="s-pricing" title="Pricing" description="How the estimated USD figures are calculated.">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); const p = build(); if (p !== undefined) save({ pricing: p }, 'Pricing saved') }} noValidate>
        <Switch
          checked={custom}
          onChange={(v) => { setCustom(v); if (v && rows.length === 0) setRows([{ key: '', input: '', output: '', cache_read: '', cache_write: '' }]) }}
          label="Use custom prices"
          description={custom ? 'USD per million tokens. The first row whose name appears in the model id wins.' : "Off: uses Claude Code's own cost estimate (cost_usd) for each request."}
        />
        {custom && (
          <div className="relative mt-4 overflow-x-auto">
            <table className="w-full min-w-[620px]">
              <thead>
                <tr className="text-left text-[12px] text-ink-3">
                  <th className="pb-2 pr-2 font-medium">Model name contains</th>
                  {PRICE_COLS.map((c) => <th key={c.k} className="pb-2 pr-2 font-medium">{c.l} $/M</th>)}
                  <th className="pb-2"><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-1 pr-2"><Input aria-label="Model name" placeholder="sonnet" value={r.key} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} className="h-8 font-mono text-[13px]" /></td>
                    {PRICE_COLS.map((c) => (
                      <td key={c.k} className="py-1 pr-2"><Input aria-label={`${r.key} ${c.l}`} inputMode="decimal" value={r[c.k]} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [c.k]: e.target.value } : x)))} className="num h-8 w-24 text-[13px]" /></td>
                    ))}
                    <td className="py-1"><Button size="sm" variant="ghost" aria-label={`Remove ${r.key}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Icon.trash /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Button size="sm" className="mt-2" icon={<Icon.plus />} onClick={() => setRows([...rows, { key: '', input: '', output: '', cache_read: '', cache_write: '' }])}>Add model</Button>
          </div>
        )}
        {(err || fields.pricing) && <p className="mt-3 text-[12.5px] text-block" role="alert">{err || fields.pricing}</p>}
        <SaveRow busy={busy} dirty={dirty}>All dollar figures remain estimates, not your invoice.</SaveRow>
      </form>
    </Panel>
  )
}

function AdminsSection() {
  const toast = useToast()
  const { admin } = useSession()
  const admins = useApi<{ items: Admin[] }>('admins', ['admins'])
  const [nu, setNu] = useState({ username: '', password: '' })
  const [pw, setPw] = useState({ current_password: '', new_password: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Admin | null>(null)
  const [errs, setErrs] = useState<Record<string, string>>({})

  return (
    <Panel id="s-admins" title="Admins" description="Everyone here can change budgets, pause developers and read usage.">
      <ul className="divide-y divide-line rounded-card border border-line">
        {(admins.data?.items || []).map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-ink">{a.username}{a.id === admin.id && <span className="ml-2 text-[12px] font-normal text-ink-3">you</span>}</div>
              <div className="text-[12px] text-ink-3">{a.last_login_at ? `Last sign-in ${dateTime(a.last_login_at)}` : 'Never signed in'}</div>
            </div>
            {a.id !== admin.id && <Button size="sm" variant="danger-ghost" onClick={() => setRemoving(a)}>Remove</Button>}
          </li>
        ))}
      </ul>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <form
          className="space-y-3"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault()
            if (nu.password.length < 10) return setErrs({ password: 'Use at least 10 characters.' })
            setBusy('add')
            setErrs({})
            try {
              await api.post('admins', nu)
              toast.ok(`Admin ${nu.username} added`)
              setNu({ username: '', password: '' })
              invalidate('admins')
            } catch (err) {
              const ae = err as ApiError
              setErrs(ae.fields || {})
              toast.error(ae.message)
            } finally {
              setBusy(null)
            }
          }}
        >
          <h3 className="text-sm font-semibold text-ink">Add an admin</h3>
          <Field label="Username" htmlFor="ad-u" error={errs.username}><Input id="ad-u" autoComplete="off" value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} /></Field>
          <Field label="Temporary password" htmlFor="ad-p" hint="10+ characters. Share it privately." error={errs.password}><Input id="ad-p" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></Field>
          <Button type="submit" loading={busy === 'add'} disabled={!nu.username}>Add admin</Button>
        </form>
        <form
          className="space-y-3"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault()
            if (pw.new_password.length < 10) return toast.error('The new password needs at least 10 characters.')
            setBusy('pw')
            try {
              await api.post('auth/password', pw)
              toast.ok('Password changed. Other sessions were signed out.')
              setPw({ current_password: '', new_password: '' })
            } catch (err) {
              toast.error((err as Error).message)
            } finally {
              setBusy(null)
            }
          }}
        >
          <h3 className="text-sm font-semibold text-ink">Change your password</h3>
          <Field label="Current password" htmlFor="pw-c"><Input id="pw-c" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password" htmlFor="pw-n" hint="10+ characters"><Input id="pw-n" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
          <Button type="submit" loading={busy === 'pw'} disabled={!pw.current_password || !pw.new_password}>Change password</Button>
        </form>
      </div>

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove admin ${removing?.username}?`}
        confirmLabel="Remove admin"
        danger
        onConfirm={async () => {
          if (!removing) return
          try {
            await api.del(`admins/${removing.id}`)
            toast.ok('Admin removed')
            invalidate('admins')
            setRemoving(null)
          } catch (e) {
            toast.error((e as Error).message)
          }
        }}
      >
        <p>They are signed out and can no longer open the dashboard.</p>
      </ConfirmDialog>
    </Panel>
  )
}

function ExportSection() {
  const today = new Date().toISOString().slice(0, 10)
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(monthAgo)
  const [to, setTo] = useState(today)
  const q = `?from=${from}&to=${to}`
  return (
    <Panel id="s-export" title="Export" description="CSV files with estimated USD and token counts. Exports are recorded in the audit log.">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <Field label="From" htmlFor="ex-f"><Input id="ex-f" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="ex-t"><Input id="ex-t" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <LinkButton href={apiUrl(`export/daily.csv${q}`)} download icon={<Icon.download />}>Daily totals per developer</LinkButton>
        <LinkButton href={apiUrl(`export/requests.csv${q}`)} download icon={<Icon.download />}>Every request</LinkButton>
      </div>
    </Panel>
  )
}
