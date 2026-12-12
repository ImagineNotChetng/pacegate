import { useEffect, useRef, useSyncExternalStore } from 'react'

// Tiny hash router: "#/users/7?tab=sessions". Hash routing keeps the relative asset
// base valid under any path prefix and needs no server rewrite rules.

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
function snapshot() {
  return window.location.hash || '#/'
}

export interface Route {
  path: string
  parts: string[]
  query: URLSearchParams
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#/, '') || '/'
  const [p, q = ''] = raw.split('?')
  const path = '/' + p.split('/').filter(Boolean).join('/')
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(q) }
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, snapshot, () => '#/')
  return parseHash(hash)
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  const target = '#' + (to.startsWith('/') ? to : '/' + to)
  if (opts.replace) window.location.replace(target)
  else window.location.hash = target
}

export function href(to: string) {
  return '#' + (to.startsWith('/') ? to : '/' + to)
}

/** Move focus to the main heading after navigation (screen readers + keyboard users). */
export function useFocusOnRoute(path: string) {
  const first = useRef(true)
  useEffect(() => {
    // Leave focus alone on first load, so the skip link is the first tab stop.
    if (first.current) {
      first.current = false
      return
    }
    const h = document.querySelector<HTMLElement>('main h1')
    if (h) {
      h.setAttribute('tabindex', '-1')
      h.focus({ preventScroll: true })
    }
    window.scrollTo(0, 0)
  }, [path])
}
