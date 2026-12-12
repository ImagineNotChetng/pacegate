import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api'

// Minimal data hook. Tags let SSE events trigger refetches ("users", "user:7", "overview", ...).
const tagListeners = new Map<string, Set<() => void>>()
export function invalidate(...tags: string[]) {
  for (const t of tags) tagListeners.get(t)?.forEach((fn) => fn())
}

export interface Query<T> {
  data: T | undefined
  error: ApiError | undefined
  loading: boolean
  reload: () => void
  setData: (fn: (d: T | undefined) => T | undefined) => void
}

export function useApi<T>(path: string | null, tags: string[] = []): Query<T> {
  const [data, setDataState] = useState<T | undefined>(undefined)
  const [error, setError] = useState<ApiError | undefined>(undefined)
  const [loading, setLoading] = useState<boolean>(!!path)
  const seq = useRef(0)
  const pathRef = useRef(path)
  pathRef.current = path

  const load = useCallback((silent = false) => {
    const p = pathRef.current
    if (!p) return
    const id = ++seq.current
    if (!silent) setLoading(true)
    api.get<T>(p).then(
      (d) => {
        if (id !== seq.current) return
        setDataState(d)
        setError(undefined)
        setLoading(false)
      },
      (e: ApiError) => {
        if (id !== seq.current) return
        setError(e)
        setLoading(false)
      },
    )
  }, [])

  useEffect(() => {
    setDataState(undefined)
    setError(undefined)
    if (path) load()
    else setLoading(false)
  }, [path, load])

  const tagKey = tags.join('|')
  useEffect(() => {
    if (!tagKey) return
    let timer: number | undefined
    // Debounce bursts of live events into one refetch.
    const fn = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => load(true), 400)
    }
    const list = tagKey.split('|')
    list.forEach((t) => {
      if (!tagListeners.has(t)) tagListeners.set(t, new Set())
      tagListeners.get(t)!.add(fn)
    })
    return () => {
      window.clearTimeout(timer)
      list.forEach((t) => tagListeners.get(t)?.delete(fn))
    }
  }, [tagKey, load])

  return {
    data,
    error,
    loading,
    reload: () => load(true),
    setData: (fn) => setDataState((d) => fn(d)),
  }
}

/** Ticks every `ms` so relative times ("3 min ago") stay fresh. */
export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [ms])
  return now
}

export function useMediaQuery(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    const fn = () => setM(mq.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [q])
  return m
}
