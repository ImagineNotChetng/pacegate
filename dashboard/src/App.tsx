import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, onAuthProblem } from './lib/api'
import { setOrgTimezone } from './lib/format'
import { Session } from './lib/session'
import { useRoute } from './lib/router'
import type { Admin, Settings } from './lib/types'
import { Shell } from './components/Shell'
import { Button, Mark, Spinner } from './components/ui'
import { LoginPage, SetupPage } from './pages/Auth'
import { OverviewPage } from './pages/Overview'
import { UsersPage } from './pages/Users'
import { UserDetailPage } from './pages/UserDetail'
import { TeamsPage } from './pages/Teams'
import { BudgetsPage } from './pages/Budgets'
import { AlertsPage } from './pages/Alerts'
import { EnrollPage } from './pages/Enroll'
import { SettingsPage } from './pages/Settings'
import { AuditPage } from './pages/Audit'

type Boot =
  | { kind: 'loading' }
  | { kind: 'setup' }
  | { kind: 'login' }
  | { kind: 'ready'; admin: Admin; settings: Settings }
  | { kind: 'down'; message: string }

export default function App() {
  const [boot, setBoot] = useState<Boot>({ kind: 'loading' })

  const start = useCallback(async () => {
    try {
      const st = await api.get<{ needs_setup: boolean }>('setup/status')
      if (st.needs_setup) return setBoot({ kind: 'setup' })
      const me = await api.get<{ admin: Admin; settings: Settings }>('auth/me', { quiet401: true })
      setOrgTimezone(me.settings.timezone)
      setBoot({ kind: 'ready', admin: me.admin, settings: me.settings })
    } catch (e) {
      const err = e as ApiError
      if (err.status === 401) setBoot({ kind: 'login' })
      else if (err.code === 'setup_required') setBoot({ kind: 'setup' })
      else setBoot({ kind: 'down', message: err.message })
    }
  }, [])

  useEffect(() => {
    start()
  }, [start])

  useEffect(
    () =>
      onAuthProblem((e) => {
        setBoot(e.code === 'setup_required' ? { kind: 'setup' } : { kind: 'login' })
      }),
    [],
  )

  const logout = useCallback(async () => {
    try {
      await api.post('auth/logout')
    } catch {
      /* session may already be gone */
    }
    setBoot({ kind: 'login' })
  }, [])

  if (boot.kind === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center text-ink-3" aria-busy="true">
        <Mark size={36} />
        <span className="sr-only">Loading Pacegate</span>
      </div>
    )
  }
  if (boot.kind === 'down') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <Mark size={36} />
        <p className="max-w-[44ch] text-sm text-ink-2">{boot.message}</p>
        <Button onClick={() => { setBoot({ kind: 'loading' }); start() }}>Try again</Button>
      </div>
    )
  }
  if (boot.kind === 'setup') return <SetupPage onDone={start} />
  if (boot.kind === 'login') return <LoginPage onDone={start} />

  return (
    <Session.Provider
      value={{
        admin: boot.admin,
        settings: boot.settings,
        setSettings: (s) => {
          setOrgTimezone(s.timezone)
          setBoot({ ...boot, settings: s })
        },
        logout,
      }}
    >
      <Shell>
        <Routes />
      </Shell>
    </Session.Provider>
  )
}

function Routes() {
  const r = useRoute()
  const [a, b] = r.parts
  switch (a) {
    case undefined:
      return <OverviewPage />
    case 'users':
      return b ? <UserDetailPage id={Number(b)} /> : <UsersPage />
    case 'teams':
      return <TeamsPage />
    case 'budgets':
      return <BudgetsPage />
    case 'alerts':
      return <AlertsPage />
    case 'enroll':
      return <EnrollPage />
    case 'settings':
      return <SettingsPage />
    case 'audit':
      return <AuditPage />
    default:
      return (
        <div className="py-20 text-center">
          <h1 className="text-xl font-semibold">Page not found</h1>
          <p className="mt-2 text-sm text-ink-2">
            <a className="text-accent underline" href="#/">Go to the overview</a>
          </p>
        </div>
      )
  }
}

export function PageLoader() {
  return (
    <div className="flex justify-center py-20 text-ink-3"><Spinner /></div>
  )
}
