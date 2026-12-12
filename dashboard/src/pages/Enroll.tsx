import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { invalidate, useApi, useNow } from '../lib/hooks'
import { useSession } from '../lib/session'
import { useRoute } from '../lib/router'
import { ago, dateTime, until } from '../lib/format'
import type { EnrollCode, EnrollCodeRow, Team, User } from '../lib/types'
import { UserFormModal } from '../components/forms'
import { Icon } from '../components/icons'
import { Button, CodeBlock, CopyButton, ErrorState, Field, PageHeader, Panel, Segmented, Select, SkeletonRows, Tag, useToast } from '../components/ui'

type Os = 'mac' | 'linux' | 'windows' | 'mdm'

export function EnrollPage() {
  const toast = useToast()
  const now = useNow(30000)
  const route = useRoute()
  const { settings } = useSession()
  const users = useApi<{ items: User[] }>('users', ['users'])
  const teams = useApi<{ items: Team[] }>('teams', ['teams'])
  const codes = useApi<{ items: EnrollCodeRow[] }>('enroll-codes', ['enroll'])
  const [userId, setUserId] = useState<string>(route.query.get('user') || '')
  const [result, setResult] = useState<(EnrollCode & { user: string }) | null>(null)
  const [os, setOs] = useState<Os>('mac')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    const q = route.query.get('user')
    if (q) setUserId(q)
  }, [route.query])

  const list = users.data?.items || []
  const chosen = list.find((u) => String(u.id) === userId)

  async function generate() {
    if (!chosen) return
    setBusy(true)
    try {
      const r = await api.post<EnrollCode>(`users/${chosen.id}/enroll-codes`, {})
      setResult({ ...r, user: chosen.name })
      invalidate('enroll')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const command = result ? (os === 'mdm' ? '' : result.commands[os]) : ''
  const devMessage = result
    ? `Hi ${result.user.split(' ')[0]}, please enroll your machine in Pacegate, our Claude Code usage guardrail.\n\nRun this once (needs admin rights).\n\nmacOS or Linux:\n${result.commands.mac}\n\nWindows:\n${result.commands.windows}\n\nThe code works once and expires ${dateTime(result.expires_at)}.\n\n${settings.notice}\nYou can check your own usage and limits any time with: pacegate status`
    : ''

  return (
    <>
      <PageHeader
        title="Enroll devices"
        description="Each developer machine is enrolled once with a single-use code. Enrollment adds Pacegate's Claude Code hooks to managed settings and nothing else: they check budgets and report token counts from the local session transcript. Pacegate never reads or stores Claude logins or API keys."
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-6">
          <Panel title="1. Choose the developer">
            {users.error ? <ErrorState error={users.error} onRetry={users.reload} /> : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label="Developer" htmlFor="en-user" className="flex-1">
                  <Select id="en-user" value={userId} onChange={(e) => { setUserId(e.target.value); setResult(null) }}>
                    <option value="">{list.length ? 'Choose a developer…' : 'No developers yet'}</option>
                    {list.map((u) => <option key={u.id} value={u.id}>{u.name}{u.devices ? ` (${u.devices} device${u.devices > 1 ? 's' : ''})` : ''}</option>)}
                  </Select>
                </Field>
                <Button icon={<Icon.plus />} onClick={() => setAdding(true)}>New developer</Button>
              </div>
            )}
            <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-ink-2">The code is shown once, works once and expires after 24 hours.</p>
              <Button variant="primary" disabled={!chosen} loading={busy} onClick={generate}>Generate enrollment code</Button>
            </div>
          </Panel>

          <Panel title="2. Run the command on their machine" description={result ? `For ${result.user}. Expires in ${until(result.expires_at, now)}.` : 'Generate a code first.'}>
            {!result ? (
              <div className="rounded-card border border-dashed border-line-strong px-4 py-8 text-center text-[13px] text-ink-3">
                The install command for macOS, Linux and Windows, and an MDM snippet, appear here.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-accent-soft px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] text-ink-2">Enrollment code</div>
                    <div className="break-all font-mono text-[16px] font-semibold tracking-wide text-ink">{result.code}</div>
                  </div>
                  <CopyButton text={result.code} label="Copy code" />
                </div>
                <Segmented label="Platform" value={os} onChange={setOs} options={[{ value: 'mac', label: 'macOS' }, { value: 'linux', label: 'Linux' }, { value: 'windows', label: 'Windows' }, { value: 'mdm', label: 'MDM' }]} />
                {os !== 'mdm' ? (
                  <>
                    <CodeBlock code={command} label={os === 'windows' ? 'Administrator PowerShell or Command Prompt' : 'Terminal'} />
                    <p className="text-[12.5px] text-ink-3">
                      Needs Node.js 22.5 or newer, and admin rights to write Claude Code's managed settings. Optional: <code className="whitespace-nowrap font-mono text-ink-2">--statusline</code> adds the developer's usage to the Claude Code status line; <code className="whitespace-nowrap font-mono text-ink-2">--strict</code> is fail-closed mode (prompts are blocked if the server is unreachable), and the developer is told when it is on.
                    </p>
                  </>
                ) : (
                  <>
                    <CodeBlock code={`${result.commands.mac.replace(/^sudo /, '')} --yes`} label="Jamf, Intune or Kandji script (runs as root; Administrator on Windows)" />
                    <p className="text-[12.5px] text-ink-3">
                      Every machine needs its own code, because the device token is issued at enrollment. Add <code className="whitespace-nowrap font-mono text-ink-2">--statusline</code> for the usage status line. For review, this is everything enrollment merges into Claude Code's managed settings: hook entries only. <code className="font-mono">&lt;NODE&gt;</code> and <code className="font-mono">&lt;PACEGATE_BIN&gt;</code> become absolute paths on each machine.
                    </p>
                    <CodeBlock code={JSON.stringify(result.mdm.managed_settings_json, null, 2)} label="Hooks added to managed-settings.json" wrap={false} />
                  </>
                )}
              </div>
            )}
          </Panel>

          <Panel title="3. Tell the developer" description="Monitoring is never hidden. Send this with the command; enrollment prints the same notice.">
            <blockquote className="rounded-card border-l-[3px] border-needle bg-surface-2 px-4 py-3 text-[13.5px] leading-relaxed text-ink">
              {settings.notice}
            </blockquote>
            <p className="mt-3 text-[12.5px] text-ink-3">Developers can see their own usage, budgets and this notice with <code className="font-mono text-ink-2">pacegate status</code>, and in the Claude Code status line when enrolled with <code className="font-mono text-ink-2">--statusline</code>. Edit the notice in Settings.</p>
            {result && (
              <div className="mt-4">
                <CodeBlock code={devMessage} label="Ready-to-send message" prose />
              </div>
            )}
          </Panel>
        </div>

        <Panel title="Recent codes" description="Unused codes can be revoked" bodyClass="!px-0 !pb-1">
          {codes.loading && !codes.data ? <div className="px-5 pb-4"><SkeletonRows rows={4} /></div> : (codes.data?.items || []).length === 0 ? (
            <p className="px-5 pb-5 text-[13px] text-ink-3">No codes generated yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {codes.data!.items.slice(0, 10).map((c) => {
                const expired = !c.used_at && new Date(c.expires_at).getTime() < now
                return (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-medium text-ink">{c.user_name}</div>
                      <div className="text-[12px] text-ink-3">Created {ago(c.created_at, now)}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {c.used_at ? <Tag tone="ok">Used</Tag> : expired ? <Tag>Expired</Tag> : <Tag tone="accent">Expires in {until(c.expires_at, now)}</Tag>}
                      {!c.used_at && !expired && (
                        <Button size="sm" variant="ghost" aria-label={`Revoke code for ${c.user_name}`} onClick={async () => {
                          try {
                            await api.del(`enroll-codes/${c.id}`)
                            toast.ok('Code revoked')
                            invalidate('enroll')
                          } catch (e) {
                            toast.error((e as Error).message)
                          }
                        }}><Icon.trash /></Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      </div>

      <UserFormModal open={adding} onClose={() => setAdding(false)} teams={teams.data?.items || []} onSaved={(u) => { setUserId(String(u.id)); setResult(null) }} />
    </>
  )
}
