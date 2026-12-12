import { useEffect, useState, type ReactNode } from 'react'
import { href, useFocusOnRoute, useRoute } from '../lib/router'
import { getThemePref, resolvedTheme, setThemePref, useSession } from '../lib/session'
import { useLiveConnection, useLiveStatus } from '../lib/live'
import { api } from '../lib/api'
import { Icon } from './icons'
import { Button, Lockup, cx, useToast } from './ui'
import type { Settings } from '../lib/types'

const NAV = [
  { to: '/', label: 'Overview', icon: Icon.overview },
  { to: '/users', label: 'Developers', icon: Icon.users },
  { to: '/teams', label: 'Teams', icon: Icon.teams },
  { to: '/budgets', label: 'Budgets', icon: Icon.budgets },
  { to: '/alerts', label: 'Alerts', icon: Icon.alerts },
  { to: '/enroll', label: 'Enroll devices', icon: Icon.enroll },
  { to: '/settings', label: 'Settings', icon: Icon.settings },
  { to: '/audit', label: 'Audit log', icon: Icon.audit },
]

export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute()
  const [open, setOpen] = useState(false)
  useFocusOnRoute(route.path)
  useLiveConnection(true)
  useEffect(() => setOpen(false), [route.path])

  return (
    <div className="min-h-screen lg:bg-[linear-gradient(to_right,var(--pg-sidebar)_248px,transparent_248px)] lg:pl-[248px]">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:shadow-pop">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] lg:block" aria-label="Main">
        <Sidebar path={route.path} />
      </aside>

      {/* Mobile top bar + drawer */}
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-surface/90 px-4 backdrop-blur lg:hidden">
        <a href="#/" aria-label="Pacegate overview"><Lockup height={26} /></a>
        <div className="flex items-center gap-2">
          <LiveDot compact />
          <button type="button" className="rounded-md p-2 text-ink-2 hover:bg-surface-2" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
            <Icon.menu />
          </button>
        </div>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-[#0b0f1e]/50" onClick={() => setOpen(false)} />
          <div className="pop-in absolute inset-y-0 left-0 w-[280px] max-w-[85vw]">
            <Sidebar path={route.path} onClose={() => setOpen(false)} />
          </div>
        </div>
      )}

      <main id="main" tabIndex={-1} className="min-h-screen bg-bg mx-auto w-full max-w-[1240px] px-4 pb-16 pt-6 outline-none sm:px-6 lg:px-10 lg:pt-9">
        <LicenseBanner />
        {children}
        <p className="mt-12 border-t border-line pt-4 text-[12px] text-ink-3">All dollar amounts are estimated from token counts and the price list (Anthropic list prices or your custom prices). They are not your invoice.</p>
      </main>
    </div>
  )
}

function Sidebar({ path, onClose }: { path: string; onClose?: () => void }) {
  const { settings, admin, logout } = useSession()
  const [theme, setTheme] = useState(() => resolvedTheme(getThemePref()))
  return (
    <div className="flex h-full flex-col bg-side text-side-ink">
      <div className="flex items-center justify-between px-5 pb-6 pt-5">
        <a href="#/" aria-label="Pacegate overview"><Lockup tone="dark" height={28} /></a>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-side-ink hover:bg-white/10" aria-label="Close menu"><Icon.close /></button>
        )}
      </div>
      <div className="mx-5 mb-4 min-w-0 border-b border-white/10 pb-4">
        <div className="truncate text-[13px] font-medium text-side-strong" title={settings.org_name}>{settings.org_name || 'Your organization'}</div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[12px]">
          <span className="truncate">{settings.timezone}</span>
          <LiveDot onDark />
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3" aria-label="Sections">
        <ul className="space-y-0.5">
          {NAV.map((n) => {
            const active = n.to === '/' ? path === '/' : path === n.to || path.startsWith(n.to + '/')
            return (
              <li key={n.to}>
                <a
                  href={href(n.to)}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'relative flex h-9 items-center gap-3 rounded-[8px] px-3 text-[14px] transition-colors',
                    active ? 'bg-side-active font-medium text-side-strong' : 'hover:bg-white/5 hover:text-side-strong',
                  )}
                >
                  {active && <span className="absolute -left-3 top-2 h-5 w-[3px] rounded-r-full bg-[#22C7E8]" aria-hidden="true" />}
                  <n.icon />
                  {n.label}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
      <div className="flex items-center justify-between gap-2 border-t border-white/10 px-4 py-3">
        <div className="min-w-0 truncate text-[13px]" title={`Signed in as ${admin.username}`}>{admin.username}</div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded-md p-2 hover:bg-white/10 hover:text-side-strong"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark'
              setThemePref(next)
              setTheme(next)
            }}
          >
            {theme === 'dark' ? <Icon.sun /> : <Icon.moon />}
          </button>
          <button type="button" className="rounded-md p-2 hover:bg-white/10 hover:text-side-strong" aria-label="Sign out" onClick={logout}>
            <Icon.logout />
          </button>
        </div>
      </div>
    </div>
  )
}

function LiveDot({ onDark, compact }: { onDark?: boolean; compact?: boolean }) {
  const s = useLiveStatus()
  const label = s === 'live' ? 'Live' : s === 'connecting' ? 'Connecting' : 'Offline'
  return (
    <span className={cx('inline-flex items-center gap-1.5 text-[12px]', onDark ? '' : 'text-ink-2')} title={`Live feed: ${label.toLowerCase()}`}>
      <span className={cx('h-1.5 w-1.5 rounded-full', s === 'live' ? 'pulse-dot bg-[#22C7E8]' : s === 'connecting' ? 'bg-warn-bar' : 'bg-ink-3')} aria-hidden="true" />
      <span className={compact ? 'sr-only' : ''}>{label}</span>
    </span>
  )
}

function LicenseBanner() {
  const { settings, setSettings } = useSession()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (settings.licensed_confirmed_at) return null
  return (
    <div className="mb-6 flex flex-col gap-3 rounded-panel border border-warn/30 bg-warn-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between" role="region" aria-label="Licensing confirmation">
      <p className="text-sm text-ink">
        <span className="font-semibold">Confirm licensing.</span> Pacegate is for teams where every developer has their own Claude seat or uses a company-owned credential.
      </p>
      <Button
        size="sm"
        variant="primary"
        loading={busy}
        onClick={async () => {
          setBusy(true)
          try {
            setSettings(await api.patch<Settings>('settings', { licensed_confirm: true }))
            toast.ok('Licensing confirmed')
          } catch (e) {
            toast.error((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        Every developer is licensed
      </Button>
    </div>
  )
}
