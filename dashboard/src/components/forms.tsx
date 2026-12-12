import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../lib/api'
import { invalidate } from '../lib/hooks'
import { useSession } from '../lib/session'
import type { Budget, Metric, Period, Team, User } from '../lib/types'
import { MODEL_FAMILIES } from './domain'
import { Button, Checkbox, Field, Input, Modal, Select, Switch, Textarea, cx, useToast } from './ui'

/* ---------- Model rule editor: null = inherit/all, [] = none, list = allow-list ---------- */

type RuleMode = 'inherit' | 'list' | 'none'
export function ModelRuleEditor({ value, onChange, inheritLabel }: { value: string[] | null; onChange: (v: string[] | null) => void; inheritLabel: string }) {
  const mode: RuleMode = value === null ? 'inherit' : value.length === 0 ? 'none' : 'list'
  const extra = (value || []).filter((m) => !(MODEL_FAMILIES as readonly string[]).includes(m))
  const [custom, setCustom] = useState('')
  const setMode = (m: RuleMode) => onChange(m === 'inherit' ? null : m === 'none' ? [] : value && value.length ? value : ['sonnet', 'haiku'])
  const toggle = (m: string, on: boolean) => {
    const cur = new Set(value || [])
    if (on) cur.add(m)
    else cur.delete(m)
    onChange([...cur])
  }
  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-1.5 text-[13px] font-medium text-ink">Allowed models</legend>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Model rule">
        {([['inherit', inheritLabel], ['list', 'Only selected'], ['none', 'No models']] as const).map(([m, l]) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => setMode(m)}
            className={cx('min-h-9 rounded-[8px] border px-3 py-1.5 text-left text-[13px] transition-colors', mode === m ? 'border-accent bg-accent-soft font-medium text-ink' : 'border-line-strong text-ink-2 hover:border-ink-3')}
          >
            {l}
          </button>
        ))}
      </div>
      {mode === 'list' && (
        <div className="rounded-card border border-line bg-surface-2 p-3">
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {[...MODEL_FAMILIES, ...extra].map((m) => (
              <Checkbox key={m} checked={(value || []).includes(m)} onChange={(on) => toggle(m, on)}>
                <span className="capitalize">{m}</span>
              </Checkbox>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Other model id or substring" aria-label="Add model" className="h-8 text-[13px]" />
            <Button size="sm" disabled={!custom.trim()} onClick={() => { toggle(custom.trim().toLowerCase(), true); setCustom('') }}>Add</Button>
          </div>
          <p className="mt-2 text-[12px] text-ink-3">Matches any model whose id contains the name, for example "sonnet" covers every Sonnet version.</p>
        </div>
      )}
      {mode === 'none' && <p className="text-[12.5px] text-block">Every prompt is blocked until a model is allowed.</p>}
    </fieldset>
  )
}

/* ---------- Developer create/edit ---------- */

export function UserFormModal({ open, onClose, user, teams, onSaved }: { open: boolean; onClose: () => void; user?: User | null; teams: Team[]; onSaved?: (u: User) => void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [teamId, setTeamId] = useState<string>('')
  const [models, setModels] = useState<string[] | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(user?.name || '')
    setEmail(user?.email || '')
    setTeamId(user?.team_id ? String(user.team_id) : '')
    setModels(user ? user.allowed_models : null)
    setFields({})
  }, [open, user])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setFields({ name: 'Enter a name.' })
    setBusy(true)
    try {
      const body = { name: name.trim(), email: email.trim() || null, team_id: teamId ? Number(teamId) : null, allowed_models: models }
      const saved = user ? await api.patch<User>(`users/${user.id}`, body) : await api.post<User>('users', body)
      toast.ok(user ? 'Developer updated' : `${saved.name} added`)
      invalidate('users', `user:${saved.id}`, 'teams')
      onSaved?.(saved)
      onClose()
    } catch (err) {
      const ae = err as ApiError
      setFields(ae.fields || {})
      if (!ae.fields) toast.error(ae.message)
    } finally {
      setBusy(false)
    }
  }

  const team = teams.find((t) => String(t.id) === teamId)
  const inherit = team ? `Team rule (${team.allowed_models ? team.allowed_models.join(', ') || 'none' : 'all'})` : 'All models'

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={user ? `Edit ${user.name}` : 'Add a developer'}
      description={user ? undefined : 'Add the person first, then enroll their machine with a one-time code.'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="user-form" loading={busy}>{user ? 'Save changes' : 'Add developer'}</Button></>}
    >
      <form id="user-form" className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="uf-name" error={fields.name}>
            <Input id="uf-name" value={name} onChange={(e) => setName(e.target.value)} invalid={!!fields.name} autoFocus />
          </Field>
          <Field label="Work email" htmlFor="uf-email" hint="Optional" error={fields.email}>
            <Input id="uf-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!fields.email} />
          </Field>
        </div>
        <Field label="Team" htmlFor="uf-team" error={fields.team_id}>
          <Select id="uf-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <ModelRuleEditor value={models} onChange={setModels} inheritLabel={team ? 'Use team rule' : 'All models'} />
        {models === null && <p className="-mt-1 text-[12px] text-ink-3">Currently: {inherit}</p>}
        {fields.allowed_models && <p className="text-[12px] text-block">{fields.allowed_models}</p>}
      </form>
    </Modal>
  )
}

/* ---------- Pause ---------- */

export function PauseModal({ open, onClose, user }: { open: boolean; onClose: () => void; user: User | null }) {
  const toast = useToast()
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setMsg('') }, [open])
  if (!user) return null
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Pause ${user.name}?`}
      description="Prompts and tool calls are blocked within seconds. Their Claude login is not touched, and you can resume at any time."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await api.post(`users/${user.id}/pause`, msg.trim() ? { message: msg.trim() } : {})
                toast.ok(`${user.name} paused`)
                invalidate('users', `user:${user.id}`, 'usage')
                onClose()
              } catch (e) {
                toast.error((e as Error).message)
              } finally {
                setBusy(false)
              }
            }}
          >
            Pause developer
          </Button>
        </>
      }
    >
      <Field label="Message shown to the developer" htmlFor="pause-msg" hint="Optional. For example: Paused until the budget review on Monday.">
        <Textarea id="pause-msg" value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={300} />
      </Field>
    </Modal>
  )
}

export async function resumeUser(user: User, toast: { ok: (t: string) => void; error: (t: string) => void }) {
  try {
    await api.post(`users/${user.id}/resume`)
    toast.ok(`${user.name} resumed`)
    invalidate('users', `user:${user.id}`, 'usage')
  } catch (e) {
    toast.error((e as Error).message)
  }
}

/* ---------- Budget create/edit ---------- */

export interface BudgetDraft {
  scope: Budget['scope']
  subject_id: number | null
  per_member: boolean
  metric: Metric
  period: Period
  limit: number
  warn_pct: number | null
  hard: boolean
}

export function BudgetFormModal({ open, onClose, budget, preset, users, teams }: {
  open: boolean; onClose: () => void; budget?: Budget | null; preset?: Partial<BudgetDraft>; users: { id: number; name: string }[]; teams: Team[]
}) {
  const toast = useToast()
  const { settings } = useSession()
  const blank: BudgetDraft = { scope: 'user', subject_id: null, per_member: true, metric: 'usd', period: 'day', limit: 10, warn_pct: null, hard: true }
  const [d, setD] = useState<BudgetDraft>(blank)
  const [limitText, setLimitText] = useState('10')
  const [warnText, setWarnText] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    const init = budget ? { ...blank, ...budget } : { ...blank, ...preset }
    setD(init)
    setLimitText(String(init.limit))
    setWarnText(init.warn_pct == null ? '' : String(init.warn_pct))
    setFields({})
    // Reset only when the dialog opens; preset objects are recreated on every parent render.
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = <K extends keyof BudgetDraft>(k: K, v: BudgetDraft[K]) => setD((x) => ({ ...x, [k]: v }))
  const lockedSubject = !!budget || preset?.subject_id != null

  async function submit(e: FormEvent) {
    e.preventDefault()
    const f: Record<string, string> = {}
    const limit = Number(limitText)
    if (!(limit > 0)) f.limit = 'Enter a limit above zero.'
    const warn = warnText.trim() === '' ? null : Number(warnText)
    if (warn !== null && !(warn >= 1 && warn <= 100)) f.warn_pct = 'Use a number from 1 to 100, or leave empty.'
    if (d.scope !== 'org' && !d.subject_id) f.subject_id = d.scope === 'user' ? 'Choose a developer.' : 'Choose a team.'
    setFields(f)
    if (Object.keys(f).length) return
    setBusy(true)
    try {
      const body = { ...d, limit, warn_pct: warn, subject_id: d.scope === 'org' ? null : d.subject_id, per_member: d.scope === 'user' ? true : d.per_member }
      if (budget) await api.patch(`budgets/${budget.id}`, body)
      else await api.post('budgets', body)
      toast.ok(budget ? 'Budget saved' : 'Budget created')
      invalidate('budgets', 'users', 'usage', ...(d.scope === 'user' && d.subject_id ? [`user:${d.subject_id}`] : []))
      onClose()
    } catch (err) {
      const ae = err as ApiError
      setFields(ae.fields || {})
      if (!ae.fields) toast.error(ae.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={budget ? 'Edit budget' : 'New budget'}
      description="Every matching budget applies: a developer's own, their team's and the organization's."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="budget-form" loading={busy}>{budget ? 'Save budget' : 'Create budget'}</Button></>}
    >
      <form id="budget-form" className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Applies to" htmlFor="bf-scope">
            <Select id="bf-scope" value={d.scope} disabled={lockedSubject} onChange={(e) => { set('scope', e.target.value as BudgetDraft['scope']); set('subject_id', null) }}>
              <option value="user">One developer</option>
              <option value="team">A team</option>
              <option value="org">Whole organization</option>
            </Select>
          </Field>
          {d.scope !== 'org' && (
            <Field label={d.scope === 'user' ? 'Developer' : 'Team'} htmlFor="bf-subject" error={fields.subject_id}>
              <Select id="bf-subject" value={d.subject_id ?? ''} disabled={lockedSubject} onChange={(e) => set('subject_id', e.target.value ? Number(e.target.value) : null)}>
                <option value="">Choose…</option>
                {(d.scope === 'user' ? users : teams).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {d.scope !== 'user' && (
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How the limit is shared">
            {([[true, 'Each member', 'Every developer gets this limit'], [false, 'Pooled', 'One shared total for everyone']] as const).map(([v, l, h]) => (
              <button key={String(v)} type="button" role="radio" aria-checked={d.per_member === v} onClick={() => set('per_member', v)}
                className={cx('rounded-[8px] border px-3 py-2 text-left transition-colors', d.per_member === v ? 'border-accent bg-accent-soft' : 'border-line-strong hover:border-ink-3')}>
                <div className="text-[13px] font-medium text-ink">{l}</div>
                <div className="text-[12px] text-ink-3">{h}</div>
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Measure" htmlFor="bf-metric">
            <Select id="bf-metric" value={d.metric} onChange={(e) => set('metric', e.target.value as Metric)}>
              <option value="usd">Estimated USD</option>
              <option value="tokens">Tokens</option>
            </Select>
          </Field>
          <Field label="Period" htmlFor="bf-period" hint={`Resets in ${settings.timezone}`}>
            <Select id="bf-period" value={d.period} onChange={(e) => set('period', e.target.value as Period)}>
              <option value="day">Per day</option>
              <option value="week">Per week</option>
              <option value="month">Per month</option>
            </Select>
          </Field>
          <Field label={d.metric === 'usd' ? 'Limit (USD)' : 'Limit (tokens)'} htmlFor="bf-limit" error={fields.limit}>
            <Input id="bf-limit" inputMode="decimal" className="num" value={limitText} onChange={(e) => setLimitText(e.target.value)} invalid={!!fields.limit} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Warn at (%)" htmlFor="bf-warn" hint={`Empty uses the org default (${settings.warn_pct}%)`} error={fields.warn_pct}>
            <Input id="bf-warn" inputMode="numeric" className="num" value={warnText} placeholder={String(settings.warn_pct)} onChange={(e) => setWarnText(e.target.value)} invalid={!!fields.warn_pct} />
          </Field>
          <div className="pt-1 sm:pt-6">
            <Switch checked={d.hard} onChange={(v) => set('hard', v)} label="Block at 100%" description={d.hard ? 'Prompts stop when the limit is reached.' : 'Soft: warns only, never blocks.'} />
          </div>
        </div>
      </form>
    </Modal>
  )
}
