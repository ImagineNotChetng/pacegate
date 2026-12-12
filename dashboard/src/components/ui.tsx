import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type AnchorHTMLAttributes, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { ESTIMATED, initials } from '../lib/format'
import type { BudgetLevel, UserState } from '../lib/types'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

/* ---------------- Logo ---------------- */

export function Mark({ size = 28, mono = false, onDark = false }: { size?: number; mono?: boolean; onDark?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="8 8 48 48" aria-hidden="true" className="shrink-0">
      <path d="M14 51V31a18 18 0 0 1 36 0v20" fill="none" stroke={mono ? 'currentColor' : onDark ? '#7C87F8' : 'var(--pg-accent)'} strokeWidth="8" strokeLinecap="round" />
      <path d="M32 41L41.5 28.5" fill="none" stroke="#22C7E8" strokeWidth="5" strokeLinecap="round" />
      <circle cx="32" cy="41" r="5.5" fill="#22C7E8" />
    </svg>
  )
}

/** Brand lockup (outlined SVG from brand/). tone: on a dark surface, a light surface, or follow the theme. */
export function Lockup({ tone = 'auto', height = 28, className }: { tone?: 'dark' | 'light' | 'auto'; height?: number; className?: string }) {
  const img = (file: string, cls?: string) => (
    <img src={`./brand/${file}`} alt="Pacegate" height={height} style={{ height, width: 'auto' }} className={cls} />
  )
  if (tone === 'dark') return <span className={cx('inline-flex', className)}>{img('lockup-dark.svg')}</span>
  if (tone === 'light') return <span className={cx('inline-flex', className)}>{img('lockup-light.svg')}</span>
  return (
    <span className={cx('inline-flex', className)}>
      {img('lockup-light.svg', 'dark:hidden')}
      {img('lockup-dark.svg', 'hidden dark:block')}
    </span>
  )
}

/* ---------------- Buttons ---------------- */

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost'

export function btnClass(variant: BtnVariant = 'secondary', size: 'sm' | 'md' = 'md', className?: string) {
  return cx(
    'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] font-medium transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-55',
    size === 'sm' ? 'h-8 px-2.5 text-[13px]' : 'h-9 px-3.5 text-sm',
    variant === 'primary' && 'bg-accent text-accent-ink hover:bg-accent-hover',
    variant === 'secondary' && 'border border-line-strong bg-surface text-ink hover:bg-surface-2',
    variant === 'ghost' && 'text-ink-2 hover:bg-surface-2 hover:text-ink',
    variant === 'danger' && 'bg-block-bar text-white hover:opacity-90 dark:text-[#1a0a0b]',
    variant === 'danger-ghost' && 'text-block hover:bg-block-soft',
    className,
  )
}

export function Button({
  variant = 'secondary', size = 'md', loading, className, children, icon, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading} aria-busy={loading || undefined} className={btnClass(variant, size, className)}>
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  )
}

/** A link that looks like a button (navigation and downloads): one tab stop, valid HTML. */
export function LinkButton({
  variant = 'secondary', size = 'md', className, children, icon, ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: BtnVariant; size?: 'sm' | 'md'; icon?: ReactNode }) {
  return (
    <a {...rest} className={btnClass(variant, size, className)}>
      {icon}
      {children}
    </a>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx('h-4 w-4 animate-spin', className)} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

/* ---------------- Layout ---------------- */

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-[24px] font-[650] leading-8 tracking-[-0.01em] text-ink">{title}</h1>
        {description && <p className="mt-1 max-w-[68ch] text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({
  title, description, actions, children, className, bodyClass, id,
}: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string }) {
  return (
    <section id={id} className={cx('min-w-0 rounded-panel border border-line bg-surface shadow-card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-5 pt-4">
          <div className="min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx(title || actions ? 'px-5 pb-5 pt-3' : 'p-5', bodyClass)}>{children}</div>
    </section>
  )
}

export function Estimated({ className, short }: { className?: string; short?: boolean }) {
  return (
    <span className={cx('text-[12px] text-ink-3', className)} title={ESTIMATED}>
      {short ? 'estimated' : ESTIMATED}
    </span>
  )
}

/* ---------------- Status ---------------- */

const stateStyle: Record<UserState, { label: string; cls: string; dot: string }> = {
  ok: { label: 'On pace', cls: 'bg-ok-soft text-ok', dot: 'bg-ok-bar' },
  warn: { label: 'Near limit', cls: 'bg-warn-soft text-warn', dot: 'bg-warn-bar' },
  block: { label: 'Blocked', cls: 'bg-block-soft text-block', dot: 'bg-block-bar' },
  paused: { label: 'Paused', cls: 'bg-paused-soft text-paused', dot: 'bg-paused-bar' },
}

export function StateBadge({ state, label }: { state: UserState | BudgetLevel; label?: string }) {
  const s = stateStyle[state]
  return (
    <span className={cx('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-medium', s.cls)}>
      {state === 'paused' ? <PauseGlyph /> : <span className={cx('h-1.5 w-1.5 rounded-full', s.dot)} aria-hidden="true" />}
      {label ?? s.label}
    </span>
  )
}

function PauseGlyph() {
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
      <rect x="1" y="0.5" width="2" height="7" rx="0.6" fill="currentColor" />
      <rect x="5" y="0.5" width="2" height="7" rx="0.6" fill="currentColor" />
    </svg>
  )
}

export function Tag({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'warn' | 'block' | 'ok'; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex h-[22px] items-center whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium',
        tone === 'neutral' && 'bg-surface-2 text-ink-2',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'warn' && 'bg-warn-soft text-warn',
        tone === 'block' && 'bg-block-soft text-block',
        tone === 'ok' && 'bg-ok-soft text-ok',
        className,
      )}
    >
      {children}
    </span>
  )
}

/* ---------------- Pace bar (signature element) ----------------
   A budget track: fill = used, tick = warn threshold, needle = how far through the
   budget window we are. Fill past the needle means "ahead of pace". */

export function PaceBar({
  pct, warnPct = 80, elapsed, state, size = 'md', label,
}: { pct: number; warnPct?: number; elapsed?: number | null; state: BudgetLevel | 'paused'; size?: 'sm' | 'md'; label?: string }) {
  const fill = Math.min(100, Math.max(0, pct))
  const color = state === 'block' ? 'var(--pg-block-bar)' : state === 'warn' ? 'var(--pg-warn-bar)' : state === 'paused' ? 'var(--pg-paused-bar)' : 'var(--pg-accent)'
  const h = size === 'sm' ? 6 : 8
  return (
    <div
      className="relative w-full"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label ?? 'Budget used'}
      aria-valuetext={`${Math.round(pct)}% used${elapsed != null ? `, ${Math.round(elapsed * 100)}% of the period elapsed` : ''}`}
      style={{ height: h + 6 }}
    >
      <div className="absolute inset-x-0 overflow-hidden rounded-full bg-track" style={{ top: 3, height: h }}>
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${fill}%`, background: color }} />
      </div>
      {warnPct > 0 && warnPct < 100 && (
        <span className="absolute w-px bg-ink-3/50" style={{ left: `${warnPct}%`, top: 3, height: h }} aria-hidden="true" />
      )}
      {elapsed != null && (
        <span
          className="absolute rounded-full bg-needle"
          style={{ left: `calc(${elapsed * 100}% - 1px)`, top: 0, width: 2, height: h + 6 }}
          aria-hidden="true"
          title={`${Math.round(elapsed * 100)}% of the period elapsed`}
        />
      )}
    </div>
  )
}

/* ---------------- Avatar ---------------- */

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-ink"
      style={{
        width: size, height: size, fontSize: size * 0.38,
        background: `color-mix(in oklab, hsl(${h} 55% 60%) 22%, var(--pg-surface-2))`,
      }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  )
}

/* ---------------- Forms ---------------- */

export function Field({ label, hint, error, children, htmlFor, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string; className?: string }) {
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-ink">{label}</label>
      {children}
      {error ? <p className="mt-1 text-[12px] text-block" role="alert">{error}</p> : hint ? <p className="mt-1 text-[12px] text-ink-3">{hint}</p> : null}
    </div>
  )
}

const inputCls = 'h-9 w-full min-w-0 rounded-[8px] border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-3 transition-colors hover:border-ink-3 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 aria-[invalid=true]:border-block disabled:opacity-60'

export function Input({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input {...rest} aria-invalid={invalid || undefined} className={cx(inputCls, className)} />
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cx(inputCls, 'h-auto min-h-[84px] py-2 leading-relaxed', className)} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cx('relative min-w-0', className)}>
      <select {...rest} className={cx(inputCls, 'appearance-none pr-8')}>{children}</select>
      <svg className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
        {description && <p className="mt-0.5 text-[13px] text-ink-3">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50', checked ? 'bg-accent' : 'bg-line-strong')}
      >
        <span className={cx('absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-4' : 'translate-x-0')} />
      </button>
    </div>
  )
}

export function Checkbox({ checked, onChange, children, id }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; id?: string }) {
  const auto = useId()
  const cid = id || auto
  return (
    <label htmlFor={cid} className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
      <input id={cid} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--pg-accent)]" />
      <span className="min-w-0">{children}</span>
    </label>
  )
}

export function Segmented<T extends string>({ value, onChange, options, label, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-[9px] border border-line bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'whitespace-nowrap rounded-[7px] font-medium transition-colors',
            size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3 text-[13px]',
            value === o.value ? 'bg-surface text-ink shadow-card' : 'text-ink-2 hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/* ---------------- Feedback ---------------- */

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cx('skeleton', className)} style={style} aria-hidden="true" />
}

export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${60 + ((i * 17) % 35)}%` }} />
          <Skeleton className="h-3.5 w-16" />
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-ink-3">{icon ?? <Mark size={22} mono />}</div>
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {children && <div className="mt-1 max-w-[44ch] text-[13px] text-ink-2">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: { message: string }; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-card border border-block/30 bg-block-soft px-4 py-3 text-sm text-ink sm:flex-row sm:items-center sm:justify-between" role="alert">
      <span>{error.message}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>Retry</Button>}
    </div>
  )
}

/* ---------------- Copy ---------------- */

export function CopyButton({ text, label = 'Copy', size = 'sm', className }: { text: string; label?: string; size?: 'sm' | 'md'; className?: string }) {
  const [done, setDone] = useState(false)
  const toast = useToast()
  return (
    <Button
      size={size}
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          window.setTimeout(() => setDone(false), 1600)
        } catch {
          toast.error('Copy failed. Select the text and copy it manually.')
        }
      }}
      aria-live="polite"
    >
      {done ? 'Copied' : label}
    </Button>
  )
}

export function CodeBlock({ code, label, wrap = true, prose = false }: { code: string; label?: string; wrap?: boolean; prose?: boolean }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-card border border-line bg-sunk">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5">
        <span className="truncate text-[12px] font-medium text-ink-2">{label}</span>
        <CopyButton text={code} />
      </div>
      <pre className={cx('overflow-x-auto px-3 py-2.5 leading-relaxed text-ink', prose ? 'font-sans text-[13px]' : 'font-mono text-[12.5px]', wrap && 'whitespace-pre-wrap [overflow-wrap:anywhere]')}>{code}</pre>
    </div>
  )
}

/* ---------------- Modal ---------------- */

export function Modal({ open, onClose, title, description, children, footer, wide }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}
      className={cx(
        'm-auto max-h-[calc(100dvh-32px)] w-[calc(100vw-24px)] overflow-visible bg-transparent p-0 text-ink backdrop:bg-[#0b0f1e]/45 backdrop:backdrop-blur-[2px]',
        wide ? 'max-w-[640px]' : 'max-w-[460px]',
      )}
      aria-labelledby="modal-title"
    >
      {open && (
        <div className="pop-in flex max-h-[calc(100dvh-32px)] flex-col rounded-panel border border-line bg-surface shadow-pop">
          <div className="flex items-start justify-between gap-4 px-5 pt-5">
            <div className="min-w-0">
              <h2 id="modal-title" className="text-[17px] font-semibold text-ink">{title}</h2>
              {description && <div className="mt-1 text-[13px] text-ink-2">{description}</div>}
            </div>
            <button type="button" onClick={onClose} className="-mr-1 -mt-1 rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Close">
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}

export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmLabel, danger, loading, requireText }: {
  open: boolean; onClose: () => void; onConfirm: () => void; title: string; children: ReactNode; confirmLabel: string; danger?: boolean; loading?: boolean; requireText?: string
}) {
  const [typed, setTyped] = useState('')
  useEffect(() => { if (!open) setTyped('') }, [open])
  const ok = !requireText || typed.trim() === requireText
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading} disabled={!ok}>{confirmLabel}</Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-2">{children}</div>
      {requireText && (
        <Field label={<>Type <span className="font-mono text-ink">{requireText}</span> to confirm</>} className="mt-4">
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
      )}
    </Modal>
  )
}

/* ---------------- Toasts ---------------- */

interface ToastItem { id: number; kind: 'ok' | 'error'; text: string }
const ToastCtx = createContext<{ ok: (t: string) => void; error: (t: string) => void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const push = useCallback((kind: ToastItem['kind'], text: string) => {
    const id = Date.now() + Math.random()
    setItems((l) => [...l.slice(-3), { id, kind, text }])
    window.setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 3500)
  }, [])
  const api = useRef({ ok: (t: string) => push('ok', t), error: (t: string) => push('error', t) })
  api.current.ok = (t) => push('ok', t)
  api.current.error = (t) => push('error', t)
  const stable = useRef({ ok: (t: string) => api.current.ok(t), error: (t: string) => api.current.error(t) }).current
  return (
    <ToastCtx.Provider value={stable}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:items-end" aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={cx(
              'pop-in pointer-events-auto flex w-full max-w-[380px] items-start gap-2.5 rounded-card border bg-surface px-3.5 py-2.5 text-sm text-ink shadow-pop',
              t.kind === 'error' ? 'border-block/40' : 'border-line',
            )}
          >
            <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', t.kind === 'error' ? 'bg-block-bar' : 'bg-ok-bar')} aria-hidden="true" />
            <span className="min-w-0 flex-1">{t.text}</span>
            <button type="button" className="text-ink-3 hover:text-ink" aria-label="Dismiss" onClick={() => setItems((l) => l.filter((x) => x.id !== t.id))}>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export function useToast() {
  const c = useContext(ToastCtx)
  if (!c) throw new Error('ToastProvider missing')
  return c
}

/* ---------------- Table helpers ---------------- */

export function Th({ children, className, align = 'left' }: { children?: ReactNode; className?: string; align?: 'left' | 'right' }) {
  return (
    <th scope="col" className={cx('whitespace-nowrap px-3 py-2.5 text-[12px] font-medium text-ink-3 first:pl-5 last:pr-5', align === 'right' ? 'text-right' : 'text-left', className)}>
      {children}
    </th>
  )
}
export function Td({ children, className, align = 'left', title }: { children?: ReactNode; className?: string; align?: 'left' | 'right'; title?: string }) {
  return <td title={title} className={cx('px-3 py-3 align-middle text-sm first:pl-5 last:pr-5', align === 'right' && 'text-right', className)}>{children}</td>
}

/* ---------------- Stat ---------------- */

export function Stat({ label, value, sub, loading }: { label: ReactNode; value: ReactNode; sub?: ReactNode; loading?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[13px] text-ink-2">{label}</div>
      {loading ? <Skeleton className="mt-2 h-7 w-24" /> : <div className="num mt-1 truncate font-display text-[28px] font-[650] tracking-[-0.01em] text-ink">{value}</div>}
      {sub && !loading && <div className="num mt-0.5 truncate text-[12.5px] text-ink-3">{sub}</div>}
    </div>
  )
}
