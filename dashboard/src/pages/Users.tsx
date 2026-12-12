import { useMemo, useState } from 'react'
import { useApi, useNow } from '../lib/hooks'
import { qs } from '../lib/api'
import { href, navigate } from '../lib/router'
import { ago, tokens, usd } from '../lib/format'
import type { BudgetState, Team, User, UserState } from '../lib/types'
import { BudgetMeter, ModelChips } from '../components/domain'
import { BudgetFormModal, PauseModal, UserFormModal, resumeUser } from '../components/forms'
import { Icon } from '../components/icons'
import { Avatar, Button, EmptyState, ErrorState, Input, PageHeader, Panel, Segmented, Select, SkeletonRows, StateBadge, Td, Th, useToast, LinkButton } from '../components/ui'

const rank: Record<UserState, number> = { block: 0, warn: 1, paused: 2, ok: 3 }

export function worstBudget(budgets: BudgetState[]): BudgetState | undefined {
  return [...budgets].sort((a, b) => b.pct - a.pct)[0]
}

export function UsersPage() {
  const toast = useToast()
  const now = useNow(30000)
  const [q, setQ] = useState('')
  const [teamId, setTeamId] = useState('')
  const [filter, setFilter] = useState<'all' | 'attention' | 'paused'>('all')
  const users = useApi<{ items: User[] }>(`users${qs({ team_id: teamId })}`, ['users', 'usage'])
  const teams = useApi<{ items: Team[] }>('teams', ['teams'])
  const [editing, setEditing] = useState<User | null | undefined>(undefined)
  const [pausing, setPausing] = useState<User | null>(null)
  const [budgetFor, setBudgetFor] = useState<User | null>(null)

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (users.data?.items || [])
      .filter((u) => !needle || u.name.toLowerCase().includes(needle) || (u.email || '').toLowerCase().includes(needle))
      .filter((u) => filter === 'all' || (filter === 'paused' ? u.state === 'paused' : u.state === 'warn' || u.state === 'block'))
      .sort((a, b) => rank[a.state] - rank[b.state] || b.usage.day.usd - a.usage.day.usd || a.name.localeCompare(b.name))
  }, [users.data, q, filter])

  const all = users.data?.items || []
  const counts = { attention: all.filter((u) => u.state === 'warn' || u.state === 'block').length, paused: all.filter((u) => u.state === 'paused').length }

  return (
    <>
      <PageHeader
        title="Developers"
        description="Everyone whose Claude Code usage Pacegate meters. Sorted so blocked and near-limit developers come first."
        actions={
          <>
            <LinkButton href={href('/enroll')}>Enroll devices</LinkButton>
            <Button variant="primary" icon={<Icon.plus />} onClick={() => setEditing(null)}>Add developer</Button>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Segmented
          label="Filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All ${all.length ? all.length : ''}` },
            { value: 'attention', label: `Need attention ${counts.attention || ''}` },
            { value: 'paused', label: `Paused ${counts.paused || ''}` },
          ]}
        />
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1 md:w-64 md:flex-none">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"><Icon.search /></span>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search developers" className="pl-8" />
          </div>
          <Select value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label="Team" className="w-40 shrink-0">
            <option value="">All teams</option>
            {(teams.data?.items || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </div>
      </div>

      {users.error && <div className="mb-4"><ErrorState error={users.error} onRetry={users.reload} /></div>}

      <Panel bodyClass="!p-0">
        {users.loading && !users.data ? (
          <div className="p-5"><SkeletonRows rows={7} /></div>
        ) : all.length === 0 ? (
          <EmptyState title="No developers yet" action={<Button variant="primary" onClick={() => setEditing(null)}>Add your first developer</Button>}>
            Add each developer, then send them a one-time enrollment command for their machine.
          </EmptyState>
        ) : list.length === 0 ? (
          <EmptyState title="No matches">Nobody matches these filters.</EmptyState>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden lg:block">
              <table className="w-full table-fixed">
                <colgroup>
                  <col className="w-[23%]" /><col className="w-[10%]" /><col className="w-[29%]" /><col className="w-[14%]" /><col className="w-[12%]" /><col className="w-[12%]" />
                </colgroup>
                <thead className="border-b border-line">
                  <tr><Th>Developer</Th><Th align="right">Today, est.</Th><Th>Tightest budget</Th><Th>Models</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.map((u) => {
                    const w = worstBudget(u.budgets)
                    return (
                      <tr key={u.id} className="group cursor-pointer hover:bg-surface-2/60" onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a')) navigate(`/users/${u.id}`) }}>
                        <Td>
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar name={u.name} />
                            <div className="min-w-0">
                              <a href={href(`/users/${u.id}`)} className="block truncate font-medium text-ink hover:text-accent">{u.name}</a>
                              <div className="truncate text-[12.5px] text-ink-3">{u.team_name || 'No team'}{u.last_seen_at ? `, seen ${ago(u.last_seen_at, now)}` : u.devices === 0 ? ', not enrolled' : ''}</div>
                            </div>
                          </div>
                        </Td>
                        <Td align="right">
                          <div className="num font-medium text-ink">{usd(u.usage.day.usd)}</div>
                          <div className="num text-[12px] text-ink-3">{tokens(u.usage.day.tokens)} tok</div>
                        </Td>
                        <Td>{w ? <BudgetMeter b={w} now={now} compact /> : <span className="text-[13px] text-ink-3">No budget</span>}</Td>
                        <Td><ModelChips models={u.effective_models} /></Td>
                        <Td><StateBadge state={u.state} /></Td>
                        <Td align="right">
                          <div className="flex justify-end gap-0.5">
                            {u.status === 'paused' ? (
                              <Button size="sm" variant="ghost" onClick={() => resumeUser(u, toast)} aria-label={`Resume ${u.name}`} title="Resume"><Icon.play /></Button>
                            ) : (
                              <Button size="sm" variant="ghost" onClick={() => setPausing(u)} aria-label={`Pause ${u.name}`} title="Pause"><Icon.pause /></Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => setBudgetFor(u)} aria-label={`Add budget for ${u.name}`} title="Add budget"><Icon.budgets /></Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(u)} aria-label={`Edit ${u.name}`} title="Edit"><Icon.edit /></Button>
                          </div>
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile / tablet list */}
            <ul className="divide-y divide-line lg:hidden">
              {list.map((u) => {
                const w = worstBudget(u.budgets)
                return (
                  <li key={u.id} className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} />
                      <a href={href(`/users/${u.id}`)} className="min-w-0 flex-1">
                        <div className="truncate font-medium text-ink">{u.name}</div>
                        <div className="truncate text-[12.5px] text-ink-3">{u.team_name || 'No team'}</div>
                      </a>
                      <div className="text-right">
                        <div className="num text-[14px] font-medium text-ink">{usd(u.usage.day.usd)}</div>
                        <div className="text-[11.5px] text-ink-3">today, est.</div>
                      </div>
                    </div>
                    {w && <div className="mt-3"><BudgetMeter b={w} now={now} compact /></div>}
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <StateBadge state={u.state} />
                      <div className="flex gap-1">
                        {u.status === 'paused'
                          ? <Button size="sm" onClick={() => resumeUser(u, toast)}>Resume</Button>
                          : <Button size="sm" onClick={() => setPausing(u)}>Pause</Button>}
                        <Button size="sm" onClick={() => setEditing(u)}>Edit</Button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Panel>

      <UserFormModal open={editing !== undefined} onClose={() => setEditing(undefined)} user={editing} teams={teams.data?.items || []} />
      <PauseModal open={!!pausing} onClose={() => setPausing(null)} user={pausing} />
      <BudgetFormModal
        open={!!budgetFor}
        onClose={() => setBudgetFor(null)}
        preset={budgetFor ? { scope: 'user', subject_id: budgetFor.id } : undefined}
        users={all}
        teams={teams.data?.items || []}
      />
    </>
  )
}
