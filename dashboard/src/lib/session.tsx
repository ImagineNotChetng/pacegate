import { createContext, useContext } from 'react'
import type { Admin, Settings } from './types'

export interface SessionCtx {
  admin: Admin
  settings: Settings
  setSettings: (s: Settings) => void
  logout: () => void
}
export const Session = createContext<SessionCtx | null>(null)
export function useSession() {
  const s = useContext(Session)
  if (!s) throw new Error('Session missing')
  return s
}

/* Theme: 'light' | 'dark' | 'system'. ?theme=dark in the URL wins (used by screenshot runs). */
export type ThemePref = 'light' | 'dark' | 'system'
const KEY = 'pg-theme'

export function getThemePref(): ThemePref {
  const url = new URLSearchParams(window.location.search).get('theme')
  if (url === 'light' || url === 'dark') return url
  const v = localStorage.getItem(KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function resolvedTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref !== 'system') return pref
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyTheme(pref: ThemePref) {
  document.documentElement.dataset.theme = resolvedTheme(pref)
}

export function setThemePref(pref: ThemePref) {
  if (pref === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, pref)
  applyTheme(pref)
}
