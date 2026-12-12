import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, ApiError } from '../lib/api'
import { Button, Checkbox, Field, Input, Mark, Select } from '../components/ui'

function AuthFrame({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="relative hidden overflow-hidden bg-side text-side-ink lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-2.5 text-side-strong">
          <Mark size={30} onDark />
          <span className="text-lg font-semibold tracking-[-0.01em]">Pacegate</span>
        </div>
        <GaugeArt />
        <div className="relative max-w-[42ch]">{aside}</div>
      </div>
      <div className="flex min-w-0 flex-col justify-center px-5 py-10 sm:px-10">
        <div className="mx-auto w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <Mark size={30} />
            <span className="text-lg font-semibold">Pacegate</span>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}

/* The brand arch as a quiet, oversized gauge: the one decorative moment in the app. */
function GaugeArt() {
  return (
    <svg viewBox="0 0 400 300" className="pointer-events-none absolute -right-24 top-1/2 w-[620px] -translate-y-1/2 opacity-90" aria-hidden="true">
      <defs>
        <linearGradient id="pg-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.55" stopColor="#fff" />
          <stop offset="0.97" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <mask id="pg-fade-mask"><rect width="400" height="300" fill="url(#pg-fade)" /></mask>
      </defs>
      <g mask="url(#pg-fade-mask)">
      <path d="M60 290V170a140 140 0 0 1 280 0v120" fill="none" stroke="rgba(124,135,248,0.16)" strokeWidth="46" strokeLinecap="round" />
      <path d="M60 290V170a140 140 0 0 1 172-136" fill="none" stroke="rgba(124,135,248,0.55)" strokeWidth="46" strokeLinecap="round" />
      {Array.from({ length: 13 }).map((_, i) => {
        const a = Math.PI - (i / 12) * Math.PI
        const r1 = 98
        const r2 = i % 3 === 0 ? 84 : 90
        return <line key={i} x1={200 + r1 * Math.cos(a)} y1={170 - r1 * Math.sin(a)} x2={200 + r2 * Math.cos(a)} y2={170 - r2 * Math.sin(a)} stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeLinecap="round" />
      })}
      </g>
      <path d="M200 230L262 148" stroke="#22C7E8" strokeWidth="14" strokeLinecap="round" />
      <circle cx="200" cy="230" r="18" fill="#22C7E8" />
    </svg>
  )
}

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post('auth/login', { username, password }, { quiet401: true })
      onDone()
    } catch (err) {
      const ae = err as ApiError
      setError(ae.status === 401 ? 'That username and password do not match an admin account.' : ae.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame aside={<><p className="text-[22px] font-semibold leading-snug text-side-strong">Budgets, model rules and live usage for your Claude Code team.</p><p className="mt-3 text-sm">Self-hosted. Metadata only: no prompt text, no file contents.</p></>}>
      <h1 className="text-[26px] font-[650] tracking-[-0.01em] text-ink">Sign in</h1>
      <p className="mt-1 text-sm text-ink-2">Use your Pacegate admin account.</p>
      <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
        <Field label="Username" htmlFor="u">
          <Input id="u" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password" htmlFor="p">
          <Input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <p className="rounded-card bg-block-soft px-3 py-2 text-[13px] text-block" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!username || !password}>Sign in</Button>
      </form>
      <p className="mt-6 text-[12.5px] leading-relaxed text-ink-3">
        Forgot the password? Restart the server with <code className="font-mono text-ink-2">ADMIN_PASSWORD</code> set, or ask another admin.
      </p>
    </AuthFrame>
  )
}

function timezones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
}

export function SetupPage({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'token' | 'env'>('token')
  const [form, setForm] = useState({
    setup_token: '', username: 'admin', password: '', org_name: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', licensed_confirm: false,
  })
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const tzs = useMemo(() => {
    const l = timezones()
    return l.includes('UTC') ? l : ['UTC', ...l]
  }, [])

  useEffect(() => {
    api.get<{ setup_mode: 'token' | 'env' }>('setup/status').then((s) => setMode(s.setup_mode)).catch(() => {})
  }, [])

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const f: Record<string, string> = {}
    if (form.password.length < 10) f.password = 'Use at least 10 characters.'
    if (!form.org_name.trim()) f.org_name = 'Enter your organization name.'
    if (mode === 'token' && !form.setup_token.trim()) f.setup_token = 'Paste the setup token from the server log.'
    setFields(f)
    if (Object.keys(f).length) return
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = { ...form, org_name: form.org_name.trim() }
      if (mode !== 'token') delete body.setup_token
      await api.post('setup', body)
      onDone()
    } catch (err) {
      const ae = err as ApiError
      setFields(ae.fields || {})
      setError(ae.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame aside={<><p className="text-[22px] font-semibold leading-snug text-side-strong">Set up takes about five minutes.</p><ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm"><li>Create the first admin.</li><li>Add developers and their budgets.</li><li>Enroll each developer's machine with a one-time code.</li></ol></>}>
      <h1 className="text-[26px] font-[650] tracking-[-0.01em] text-ink">Set up Pacegate</h1>
      <p className="mt-1 text-sm text-ink-2">Create the first admin account for this server.</p>
      <form className="mt-7 space-y-4" onSubmit={submit} noValidate>
        {mode === 'token' && (
          <Field label="Setup token" htmlFor="st" hint="Printed in the server log on first start." error={fields.setup_token}>
            <Input id="st" className="font-mono" value={form.setup_token} onChange={(e) => set('setup_token', e.target.value)} invalid={!!fields.setup_token} autoComplete="off" />
          </Field>
        )}
        <Field label="Organization name" htmlFor="org" error={fields.org_name}>
          <Input id="org" value={form.org_name} onChange={(e) => set('org_name', e.target.value)} invalid={!!fields.org_name} placeholder="Northwind Labs" />
        </Field>
        <Field label="Timezone" htmlFor="tz" hint="Daily, weekly and monthly budgets reset in this timezone." error={fields.timezone}>
          <Select id="tz" value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
            {tzs.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Admin username" htmlFor="un" error={fields.username}>
            <Input id="un" autoComplete="username" value={form.username} onChange={(e) => set('username', e.target.value)} invalid={!!fields.username} />
          </Field>
          <Field label="Password" htmlFor="pw" hint="10+ characters" error={fields.password}>
            <Input id="pw" type="password" autoComplete="new-password" value={form.password} onChange={(e) => set('password', e.target.value)} invalid={!!fields.password} />
          </Field>
        </div>
        <div className="rounded-card border border-line bg-surface-2 p-3.5">
          <Checkbox checked={form.licensed_confirm} onChange={(v) => set('licensed_confirm', v)}>
            Every developer I enroll has their own Claude seat or uses a company-owned credential (API key, Bedrock or Vertex AI).
          </Checkbox>
          {fields.licensed_confirm && <p className="mt-1.5 text-[12px] text-block">{fields.licensed_confirm}</p>}
        </div>
        {error && <p className="rounded-card bg-block-soft px-3 py-2 text-[13px] text-block" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!form.licensed_confirm}>Create admin and continue</Button>
      </form>
    </AuthFrame>
  )
}
