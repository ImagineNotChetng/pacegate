// Single API client for the dashboard. Built strictly against API.md.
// - All URLs are document-relative ("api/..."), so the dashboard works behind any path prefix.
// - Session cookie is HttpOnly; we only send credentials: 'same-origin'.
// - Every non-GET carries X-Pacegate: 1 (CSRF guard).

export class ApiError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  retryAfter?: number
  constructor(status: number, code: string, message: string, fields?: Record<string, string>, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
    this.retryAfter = retryAfter
  }
}

type Listener = (e: ApiError) => void
const authListeners = new Set<Listener>()
/** Called on 401 (session gone) and 409 setup_required, so the app can route to login/setup. */
export function onAuthProblem(fn: Listener) {
  authListeners.add(fn)
  return () => {
    authListeners.delete(fn)
  }
}

export const MOCK = import.meta.env.VITE_MOCK === '1'

export function apiUrl(path: string) {
  return 'api/' + path.replace(/^\/+/, '')
}

async function request<T>(method: string, path: string, body?: unknown, opts: { quiet401?: boolean } = {}): Promise<T> {
  if (import.meta.env.VITE_MOCK === '1') {
    const { mockFetch } = await import('./mock')
    const r = await mockFetch(method, path, body)
    return handle<T>(r.status, r.body, null, opts)
  }
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (method !== 'GET') headers['X-Pacegate'] = '1'
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the Pacegate server. Check that it is running.')
  }
  let data: unknown = null
  if (res.status !== 204) {
    const text = await res.text()
    try { data = text ? JSON.parse(text) : null } catch { data = { error: 'internal', message: text.slice(0, 200) } }
  }
  return handle<T>(res.status, data, res.headers.get('Retry-After'), opts)
}

function handle<T>(status: number, data: unknown, retryHeader: string | null, opts: { quiet401?: boolean }): T {
  if (status >= 200 && status < 300) return data as T
  const d = (data || {}) as { error?: string; message?: string; fields?: Record<string, string>; retry_after_s?: number }
  const retry = d.retry_after_s ?? (retryHeader ? Number(retryHeader) : undefined)
  let message = d.message || `Request failed (${status})`
  if (d.error === 'rate_limited' && retry) message = `${d.message || 'Too many attempts.'} Try again in ${fmtWait(retry)}.`
  const err = new ApiError(status, d.error || 'internal', message, d.fields, retry)
  if ((status === 401 && !opts.quiet401) || (status === 409 && d.error === 'setup_required')) {
    authListeners.forEach((fn) => fn(err))
  }
  throw err
}

function fmtWait(s: number) {
  if (s < 90) return `${Math.ceil(s)} s`
  return `${Math.ceil(s / 60)} min`
}

export const api = {
  get: <T>(path: string, opts?: { quiet401?: boolean }) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body: unknown = {}, opts?: { quiet401?: boolean }) => request<T>('POST', path, body, opts),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T = void>(path: string) => request<T>('DELETE', path),
}

export function qs(params: Record<string, string | number | null | undefined | boolean>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}
