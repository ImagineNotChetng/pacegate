import { useEffect, useState } from 'react'
import { api, apiUrl } from '../lib/api'
import { useApi } from '../lib/hooks'
import { dateTime } from '../lib/format'
import type { AuditEntry, Page } from '../lib/types'
import { Icon } from '../components/icons'
import { Button, EmptyState, ErrorState, PageHeader, Panel, SkeletonRows, Td, Th, cx, LinkButton } from '../components/ui'

const ACTION_LABEL: Record<string, string> = {
  'user.create': 'Added developer', 'user.update': 'Edited developer', 'user.pause': 'Paused developer', 'user.resume': 'Resumed developer',
  'user.delete': 'Deleted developer and data', 'budget.create': 'Created budget', 'budget.update': 'Changed budget', 'budget.delete': 'Deleted budget',
  'team.create': 'Created team', 'team.update': 'Changed team', 'team.delete': 'Deleted team', 'settings.update': 'Changed settings',
  'device.revoke': 'Revoked device', 'enroll_code.create': 'Generated enrollment code', 'enroll_code.delete': 'Revoked enrollment code',
  'login.success': 'Signed in', 'login.failure': 'Failed sign-in', 'logout': 'Signed out', 'admin.create': 'Added admin', 'admin.delete': 'Removed admin',
  'admin.password_change': 'Changed password', 'admin.password_reset': 'Reset admin password (server host)', 'export.requests': 'Exported requests', 'export.daily': 'Exported daily totals', 'export.audit': 'Exported audit log',
  'setup.complete': 'Completed setup', 'alerts.test': 'Sent test alert',
}

function describe(e: AuditEntry) {
  return ACTION_LABEL[e.action] || e.action
}

const NAME_KEYS = ['name', 'user', 'username', 'team', 'hostname']

/** Who or what the action was about, in words: the server sends ids as targets and names in details. */
function subject(e: AuditEntry) {
  const d = e.details || {}
  for (const k of NAME_KEYS) if (typeof d[k] === 'string' && d[k]) return d[k] as string
  if (e.action.startsWith('budget.') && d.scope) {
    const amt = d.metric === 'tokens' ? `${d.limit} tokens` : `$${d.limit}`
    return `${String(d.scope)} budget, ${amt} per ${String(d.period)}`
  }
  if (e.action === 'settings.update') {
    const keys = Array.isArray(d.keys) ? (d.keys as string[]) : Object.keys(d)
    return keys.map((k) => k.replace(/_/g, ' ')).join(', ')
  }
  return e.target && !/^\d+$/.test(e.target) ? e.target : ''
}

function detailText(e: AuditEntry) {
  if (e.action.startsWith('budget.') || e.action === 'settings.update') return ''
  const entries = Object.entries(e.details || {}).filter(([k, v]) => !NAME_KEYS.includes(k) && v !== null && v !== undefined && v !== '')
  return entries.map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('; ')
}

export function AuditPage() {
  const first = useApi<Page<AuditEntry>>('audit?limit=50', ['audit'])
  const [more, setMore] = useState<AuditEntry[]>([])
  const [cursor, setCursor] = useState<number | string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setMore([]); setCursor(undefined) }, [first.data])
  const items = [...(first.data?.items || []), ...more]
  const next = cursor === undefined ? first.data?.next_before : cursor

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every admin action and sign-in. Deleting a developer keeps only their name here."
        actions={<LinkButton href={apiUrl('export/audit.csv')} download icon={<Icon.download />}>Export CSV</LinkButton>}
      />
      {first.error && <div className="mb-4"><ErrorState error={first.error} onRetry={first.reload} /></div>}
      <Panel bodyClass="!p-0">
        {first.loading && !first.data ? <div className="p-5"><SkeletonRows rows={8} /></div> : items.length === 0 ? (
          <EmptyState title="No entries yet">Admin actions appear here as they happen.</EmptyState>
        ) : (
          <>
            <div className="hidden md:block">
              <table className="w-full table-fixed">
                <colgroup><col className="w-[16%]" /><col className="w-[14%]" /><col className="w-[24%]" /><col /><col className="w-[13%]" /></colgroup>
                <thead className="border-b border-line"><tr><Th>When</Th><Th>Admin</Th><Th>Action</Th><Th>Details</Th><Th>IP</Th></tr></thead>
                <tbody className="divide-y divide-line">
                  {items.map((e) => (
                    <tr key={e.id}>
                      <Td className="num whitespace-nowrap text-ink-2">{dateTime(e.ts)}</Td>
                      <Td className="truncate text-ink">{e.admin_username || 'System'}</Td>
                      <Td>
                        <span className={cx('font-medium', e.action === 'login.failure' || e.action.endsWith('.delete') ? 'text-block' : 'text-ink')}>{describe(e)}</span>
                        {subject(e) && <div className="truncate text-[12.5px] text-ink-3" title={subject(e)}>{subject(e)}</div>}
                      </Td>
                      <Td className="truncate text-[12.5px] text-ink-3"><span title={detailText(e)}>{detailText(e) || '–'}</span></Td>
                      <Td className="num truncate text-[12.5px] text-ink-3">{e.ip || '–'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {items.map((e) => (
                <li key={e.id} className="px-4 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={cx('text-sm font-medium', e.action === 'login.failure' || e.action.endsWith('.delete') ? 'text-block' : 'text-ink')}>{describe(e)}</span>
                    <span className="num shrink-0 text-[12px] text-ink-3">{dateTime(e.ts)}</span>
                  </div>
                  <div className="mt-0.5 break-words text-[12.5px] text-ink-3">{[subject(e), `by ${e.admin_username || 'system'}`, e.ip].filter(Boolean).join(', ')}</div>
                </li>
              ))}
            </ul>
            {next != null && (
              <div className="border-t border-line px-5 py-3">
                <Button size="sm" loading={busy} onClick={async () => {
                  setBusy(true)
                  try {
                    const p = await api.get<Page<AuditEntry>>(`audit?limit=100&before=${next}`)
                    setMore((m) => [...m, ...p.items])
                    setCursor(p.next_before)
                  } finally { setBusy(false) }
                }}>Show older entries</Button>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  )
}
