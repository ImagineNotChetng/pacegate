import { useState } from 'react'
import { api } from '../lib/api'
import { invalidate, useApi } from '../lib/hooks'
import { useSession } from '../lib/session'
import { href } from '../lib/router'
import { metricValue } from '../lib/format'
import type { Budget, Team, User } from '../lib/types'
import { BudgetFormModal } from '../components/forms'
import { Icon } from '../components/icons'
import { Button, ConfirmDialog, EmptyState, ErrorState, PageHeader, Panel, SkeletonRows, Tag, Td, Th, useToast } from '../components/ui'

const periodText = { day: 'per day', week: 'per week', month: 'per month' }

export function BudgetsPage() {
  const toast = useToast()
  const { settings } = useSession()
  const budgets = useApi<{ items: Budget[] }>('budgets', ['budgets'])
  const users = useApi<{ items: User[] }>('users', ['users'])
  const teams = useApi<{ items: Team[] }>('teams', ['teams'])
  const [editing, setEditing] = useState<Budget | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<Budget | null>(null)
  const [busy, setBusy] = useState(false)

  const all = budgets.data?.items || []
  const subject = (b: Budget) => {
    if (b.scope === 'org') return { name: settings.org_name || 'Organization', link: null }
    if (b.scope === 'team') return { name: teams.data?.items.find((t) => t.id === b.subject_id)?.name || `Team ${b.subject_id}`, link: '/teams' }
    return { name: users.data?.items.find((u) => u.id === b.subject_id)?.name || `Developer ${b.subject_id}`, link: `/users/${b.subject_id}` }
  }
  const groups: { scope: Budget['scope']; title: string; hint: string }[] = [
    { scope: 'org', title: 'Organization', hint: 'Applies to every developer' },
    { scope: 'team', title: 'Teams', hint: 'Applies to members of a team' },
    { scope: 'user', title: 'Developers', hint: 'Personal limits' },
  ]

  return (
    <>
      <PageHeader
        title="Budgets"
        description={<>Limits in estimated USD or tokens, per day, week or month ({settings.timezone}). All matching budgets apply; the tightest one decides. Warnings start at {settings.warn_pct}% unless a budget sets its own.</>}
        actions={<Button variant="primary" icon={<Icon.plus />} onClick={() => setEditing(null)}>New budget</Button>}
      />
      {budgets.error && <div className="mb-4"><ErrorState error={budgets.error} onRetry={budgets.reload} /></div>}
      {budgets.loading && !budgets.data ? <Panel><SkeletonRows rows={5} /></Panel> : all.length === 0 ? (
        <Panel>
          <EmptyState title="No budgets yet" action={<Button variant="primary" onClick={() => setEditing(null)}>Create a budget</Button>}>
            Without a budget Pacegate only meters usage. A common start: $20 per developer per day, blocking at 100%.
          </EmptyState>
        </Panel>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => {
            const rows = all.filter((b) => b.scope === g.scope)
            if (!rows.length) return null
            return (
              <Panel key={g.scope} title={g.title} description={g.hint} bodyClass="!px-0 !pb-0">
                <ul className="divide-y divide-line border-t border-line sm:hidden">
                  {rows.map((b) => {
                    const sj = subject(b)
                    return (
                      <li key={b.id} className="px-5 py-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink">{sj.link ? <a className="hover:text-accent" href={href(sj.link)}>{sj.name}</a> : sj.name}</div>
                            <div className="num mt-0.5 text-[13px] text-ink">{metricValue(b.metric, b.limit)} <span className="text-ink-3">{periodText[b.period]}</span></div>
                            <div className="mt-0.5 text-[12.5px] text-ink-3">
                              {[b.scope === 'user' ? null : b.per_member ? 'Each member' : 'Pooled', `warns at ${b.warn_pct ?? settings.warn_pct}%`].filter(Boolean).join(', ')}
                            </div>
                          </div>
                          {b.hard ? <Tag tone="block">Block</Tag> : <Tag>Warn only</Tag>}
                        </div>
                        <div className="mt-2 flex gap-2">
                          <Button size="sm" onClick={() => setEditing(b)}>Edit</Button>
                          <Button size="sm" variant="danger-ghost" onClick={() => setDeleting(b)}>Delete</Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <div className="relative hidden overflow-x-auto sm:block">
                  <table className="w-full min-w-[640px] table-fixed">
                    <colgroup><col className="w-[26%]" /><col className="w-[22%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col className="w-[12%]" /><col className="w-[10%]" /></colgroup>
                    <thead className="border-y border-line bg-surface-2/50">
                      <tr><Th>Applies to</Th><Th>Limit</Th><Th>Shared</Th><Th>Warn at</Th><Th>At 100%</Th><Th><span className="sr-only">Actions</span></Th></tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {rows.map((b) => {
                        const s = subject(b)
                        return (
                          <tr key={b.id}>
                            <Td className="truncate font-medium text-ink">{s.link ? <a className="hover:text-accent hover:underline" href={href(s.link)}>{s.name}</a> : s.name}</Td>
                            <Td className="num whitespace-nowrap text-ink">{metricValue(b.metric, b.limit)} <span className="text-ink-3">{periodText[b.period]}</span></Td>
                            <Td className="text-ink-2">{b.scope === 'user' ? '–' : b.per_member ? 'Each member' : 'Pooled'}</Td>
                            <Td className="num text-ink-2">{b.warn_pct ?? settings.warn_pct}%{b.warn_pct == null && <span className="text-ink-3"> (default)</span>}</Td>
                            <Td>{b.hard ? <Tag tone="block">Block</Tag> : <Tag>Warn only</Tag>}</Td>
                            <Td align="right">
                              <div className="flex justify-end gap-0.5">
                                <Button size="sm" variant="ghost" onClick={() => setEditing(b)} aria-label={`Edit budget for ${s.name}`}><Icon.edit /></Button>
                                <Button size="sm" variant="ghost" onClick={() => setDeleting(b)} aria-label={`Delete budget for ${s.name}`}><Icon.trash /></Button>
                              </div>
                            </Td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )
          })}
        </div>
      )}

      <BudgetFormModal open={editing !== undefined} onClose={() => setEditing(undefined)} budget={editing} users={users.data?.items || []} teams={teams.data?.items || []} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this budget?"
        confirmLabel="Delete budget"
        danger
        loading={busy}
        onConfirm={async () => {
          if (!deleting) return
          setBusy(true)
          try {
            await api.del(`budgets/${deleting.id}`)
            toast.ok('Budget deleted')
            invalidate('budgets', 'users', 'usage')
            setDeleting(null)
          } catch (e) {
            toast.error((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <p>Developers it covered stop being limited by it right away. Usage history is kept.</p>
      </ConfirmDialog>
    </>
  )
}
