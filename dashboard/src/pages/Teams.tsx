import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../lib/api'
import { invalidate, useApi } from '../lib/hooks'
import { href } from '../lib/router'
import { metricShort, usd } from '../lib/format'
import type { Budget, Team, User } from '../lib/types'
import { ModelChips } from '../components/domain'
import { BudgetFormModal, ModelRuleEditor } from '../components/forms'
import { Icon } from '../components/icons'
import { Avatar, Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Panel, SkeletonRows, Tag, useToast } from '../components/ui'

export function TeamsPage() {
  const toast = useToast()
  const teams = useApi<{ items: Team[] }>('teams', ['teams'])
  const users = useApi<{ items: User[] }>('users', ['users', 'usage'])
  const budgets = useApi<{ items: Budget[] }>('budgets', ['budgets'])
  const [editing, setEditing] = useState<Team | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<Team | null>(null)
  const [budgetFor, setBudgetFor] = useState<Team | null>(null)
  const [busy, setBusy] = useState(false)

  const list = teams.data?.items || []
  const members = (t: Team) => (users.data?.items || []).filter((u) => u.team_id === t.id)

  return (
    <>
      <PageHeader
        title="Teams"
        description="Group developers to share a model rule and team budgets. A developer's own rule overrides the team rule."
        actions={<Button variant="primary" icon={<Icon.plus />} onClick={() => setEditing(null)}>New team</Button>}
      />
      {teams.error && <div className="mb-4"><ErrorState error={teams.error} onRetry={teams.reload} /></div>}
      {teams.loading && !teams.data ? <Panel><SkeletonRows rows={4} /></Panel> : list.length === 0 ? (
        <Panel>
          <EmptyState title="No teams yet" action={<Button variant="primary" onClick={() => setEditing(null)}>Create a team</Button>}>
            Teams are optional. Use them to give, say, interns Sonnet only, or a shared monthly budget to a squad.
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {list.map((t) => {
            const m = members(t)
            const tb = (budgets.data?.items || []).filter((b) => b.scope === 'team' && b.subject_id === t.id)
            const today = m.reduce((s, u) => s + u.usage.day.usd, 0)
            const month = m.reduce((s, u) => s + u.usage.month.usd, 0)
            return (
              <Panel
                key={t.id}
                title={t.name}
                description={`${t.member_count} ${t.member_count === 1 ? 'developer' : 'developers'}`}
                actions={
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}><Icon.edit /></Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(t)} aria-label={`Delete ${t.name}`}><Icon.trash /></Button>
                  </>
                }
              >
                <dl className="grid grid-cols-2 gap-4 border-b border-line pb-4">
                  <div><dt className="text-[12.5px] text-ink-3">Today, estimated</dt><dd className="num text-[18px] font-semibold text-ink">{usd(today)}</dd></div>
                  <div><dt className="text-[12.5px] text-ink-3">This month, estimated</dt><dd className="num text-[18px] font-semibold text-ink">{usd(month)}</dd></div>
                </dl>
                <div className="mt-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-[13px] text-ink-2">Models</span>
                    <ModelChips models={t.allowed_models} />
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-[13px] text-ink-2">Budgets</span>
                    <div className="flex flex-wrap justify-end gap-1">
                      {tb.length === 0 ? <span className="text-[13px] text-ink-3">None</span> : tb.map((b) => (
                        <Tag key={b.id} tone={b.hard ? 'accent' : 'neutral'}>{metricShort(b.metric, b.limit)}/{b.period} {b.per_member ? 'each' : 'pooled'}</Tag>
                      ))}
                      <button type="button" className="ml-1 text-[12.5px] font-medium text-accent hover:underline" onClick={() => setBudgetFor(t)}>Add</button>
                    </div>
                  </div>
                </div>
                {m.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-4">
                    {m.slice(0, 12).map((u) => (
                      <a key={u.id} href={href(`/users/${u.id}`)} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-2 pl-1 pr-2.5 text-[12.5px] text-ink-2 hover:text-ink" title={u.name}>
                        <Avatar name={u.name} size={20} /> <span className="max-w-[120px] truncate">{u.name}</span>
                      </a>
                    ))}
                    {m.length > 12 && <span className="self-center text-[12.5px] text-ink-3">and {m.length - 12} more</span>}
                  </div>
                )}
              </Panel>
            )
          })}
        </div>
      )}

      <TeamModal open={editing !== undefined} team={editing} onClose={() => setEditing(undefined)} />
      <BudgetFormModal open={!!budgetFor} onClose={() => setBudgetFor(null)} preset={budgetFor ? { scope: 'team', subject_id: budgetFor.id } : undefined} users={[]} teams={list} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete team ${deleting?.name}?`}
        confirmLabel="Delete team"
        danger
        loading={busy}
        onConfirm={async () => {
          if (!deleting) return
          setBusy(true)
          try {
            await api.del(`teams/${deleting.id}`)
            toast.ok('Team deleted')
            invalidate('teams', 'users', 'budgets')
            setDeleting(null)
          } catch (e) {
            toast.error((e as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <p>Its developers stay, without a team. The team's model rule and team budgets are removed.</p>
      </ConfirmDialog>
    </>
  )
}

function TeamModal({ open, team, onClose }: { open: boolean; team: Team | null | undefined; onClose: () => void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [models, setModels] = useState<string[] | null>(null)
  const [err, setErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setName(team?.name || '')
    setModels(team ? team.allowed_models : null)
    setErr({})
  }, [open, team])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setErr({ name: 'Enter a team name.' })
    setBusy(true)
    try {
      const body = { name: name.trim(), allowed_models: models }
      if (team) await api.patch(`teams/${team.id}`, body)
      else await api.post('teams', body)
      toast.ok(team ? 'Team saved' : 'Team created')
      invalidate('teams', 'users')
      onClose()
    } catch (e2) {
      const ae = e2 as ApiError
      setErr(ae.fields || {})
      if (!ae.fields) toast.error(ae.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={team ? `Edit ${team.name}` : 'New team'}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="team-form" loading={busy}>{team ? 'Save team' : 'Create team'}</Button></>}
    >
      <form id="team-form" className="space-y-4" onSubmit={submit} noValidate>
        <Field label="Team name" htmlFor="tf-name" error={err.name}>
          <Input id="tf-name" value={name} onChange={(e) => setName(e.target.value)} invalid={!!err.name} autoFocus />
        </Field>
        <ModelRuleEditor value={models} onChange={setModels} inheritLabel="All models" />
      </form>
    </Modal>
  )
}
