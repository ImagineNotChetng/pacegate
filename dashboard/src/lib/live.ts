import { useEffect, useState } from 'react'
import { apiUrl } from './api'
import { invalidate } from './hooks'
import type { Activity, LiveRequest } from './types'

// One shared EventSource for /api/live (API.md section 11). EventSource reconnects by itself.

export type LiveStatus = 'connecting' | 'live' | 'offline'
export type LiveItem =
  | { kind: 'request'; key: string; data: LiveRequest }
  | { kind: 'activity'; key: string; data: Activity }

type Fn = (item: LiveItem) => void
const itemListeners = new Set<Fn>()
const statusListeners = new Set<(s: LiveStatus) => void>()
let status: LiveStatus = 'connecting'
let es: EventSource | null = null
let refs = 0
let seq = 0
let stopMock: (() => void) | null = null

function setStatus(s: LiveStatus) {
  status = s
  statusListeners.forEach((fn) => fn(s))
}

export function emitLive(item: LiveItem) {
  itemListeners.forEach((fn) => fn(item))
}

function handleRequest(data: LiveRequest) {
  emitLive({ kind: 'request', key: `r${++seq}`, data })
  invalidate('usage', `user:${data.user_id}`)
}
function handleActivity(data: Activity) {
  emitLive({ kind: 'activity', key: `a${data.id ?? ++seq}`, data })
  invalidate('activity', 'usage', 'users')
  if (data.user_id) invalidate(`user:${data.user_id}`)
}

function open() {
  if (import.meta.env.VITE_MOCK === '1') {
    setStatus('live')
    import('./mock').then((m) => {
      stopMock = m.startMockLive(handleRequest, handleActivity)
    })
    return
  }
  setStatus('connecting')
  es = new EventSource(apiUrl('live'), { withCredentials: true })
  es.addEventListener('open', () => setStatus('live'))
  es.addEventListener('error', () => setStatus(es?.readyState === EventSource.CLOSED ? 'offline' : 'connecting'))
  es.addEventListener('hello', () => setStatus('live'))
  es.addEventListener('request', (e) => safe(e, handleRequest))
  es.addEventListener('activity', (e) => safe(e, handleActivity))
  es.addEventListener('user', (e) =>
    safe<{ user_id: number }>(e, (d) => invalidate('users', `user:${d.user_id}`, 'usage')),
  )
  es.addEventListener('settings', () => invalidate('settings'))
}

function safe<T>(e: Event, fn: (d: T) => void) {
  try {
    fn(JSON.parse((e as MessageEvent).data) as T)
  } catch {
    /* ignore malformed event */
  }
}

function close() {
  es?.close()
  es = null
  stopMock?.()
  stopMock = null
  setStatus('offline')
}

/** Keep the live connection open while any component that needs it is mounted. */
export function useLiveConnection(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    if (refs++ === 0) open()
    return () => {
      if (--refs === 0) close()
    }
  }, [enabled])
}

export function useLiveStatus() {
  const [s, setS] = useState<LiveStatus>(status)
  useEffect(() => {
    statusListeners.add(setS)
    setS(status)
    return () => {
      statusListeners.delete(setS)
    }
  }, [])
  return s
}

export function useLiveItems(fn: Fn) {
  useEffect(() => {
    itemListeners.add(fn)
    return () => {
      itemListeners.delete(fn)
    }
  }, [fn])
}
