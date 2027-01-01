// A repository task's one button. It says the next step and changes with the
// work: Push while something isn't on GitHub, then the checks and the deploy
// that push started, then Live. Which host deploys is read from GitHub, so
// nothing has to be connected here.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { ApiError, api, post } from '@/lib/api'
import { connectGitHub } from '@/lib/github'
import { ReviewLink } from './review-link'
import { useMenu } from './use-menu'

interface Shipping {
  repo: string | null
  base: string | null
  /** Where Push goes: the branch the task works on. */
  target: string | null
  /** Work that isn't on GitHub yet; null when that can't be told. */
  pending: boolean | null
  canPush: boolean
  /** The agent may push when asked; in a team a person does. */
  agentPushes: boolean
  shipped: { to: string; sha: string; at: string; direct: boolean; url: string } | null
  pr: { number: number; url: string | null; state: string | null } | null
  checks: { passed: number; failed: number; pending: number; failures: { name: string; url: string | null }[] } | null
  deploy: { state: 'live' | 'failed' | 'pending'; host: string; url: string | null; log: string | null; production: boolean } | null
  /** The site the repository already has live. */
  site: { host: string; url: string | null } | null
}

const MINUTE = 60_000

/** Still worth asking GitHub about: something runs, or may be about to. */
function moving(d: Shipping | undefined) {
  if (!d?.shipped) return false
  const age = Date.now() - Date.parse(d.shipped.at)
  if (age > 30 * MINUTE) return false
  return d.deploy?.state === 'pending' || !!d.checks?.pending || age < 2 * MINUTE
}

type Look = { icon: 'gh' | 'spin' | 'ok' | 'no'; text: string; strong?: boolean }

function lookOf(d: Shipping, busy: boolean, changed: boolean): Look {
  const prOpen = d.pr && (d.pr.state === 'open' || d.pr.state === 'draft')
  if (d.pending ?? (changed && !d.shipped)) return { icon: 'gh', text: prOpen ? `Update PR #${d.pr!.number}` : 'Push', strong: !busy }
  if (d.pr?.state === 'merged') return { icon: 'ok', text: 'Merged' }
  if (d.shipped) {
    if (d.deploy?.state === 'failed') return { icon: 'no', text: 'Deploy failed' }
    if (d.checks?.failed) return { icon: 'no', text: 'Checks failed' }
    if (d.deploy?.state === 'pending') return { icon: 'spin', text: 'Deploying' }
    if (d.checks?.pending) return { icon: 'spin', text: 'Checking' }
    if (d.deploy?.state === 'live') return { icon: 'ok', text: d.deploy.production ? 'Live' : 'Preview ready' }
    if (prOpen) return { icon: 'ok', text: `PR #${d.pr!.number}` }
    return { icon: 'ok', text: 'Pushed' }
  }
  return { icon: 'gh', text: 'GitHub' }
}

const Mark = ({ icon }: { icon: Look['icon'] }) => (icon === 'gh' ? <Ic.GitHub /> : icon === 'spin' ? <span className="spin" /> : <span className={`shipdot ${icon}`} />)

export function Ship({ id, title, busy, changed, onAsk }: { id: string; title: string; busy: boolean; changed: boolean; onAsk: (prompt: string) => void }) {
  const menu = useMenu()
  const { data } = useQuery({
    queryKey: ['ship', id],
    queryFn: () => api<Shipping>(`/agent/conversations/${id}/ship`),
    refetchInterval: (q) => (moving(q.state.data) ? 8000 : false),
  })
  if (!data?.repo) return null
  const look = lookOf(data, busy, changed)
  return (
    <div className="save" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className={look.strong ? 'pr' : 'pr calm'} aria-label={look.text} aria-haspopup="dialog" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
        <Mark icon={look.icon} />
        <span className="lbl">{look.text}</span>
      </button>
      {menu.open && <Panel id={id} title={title} busy={busy} d={data} toPush={data.pending ?? (changed && !data.shipped)} onAsk={onAsk} onDone={() => menu.setOpen(false)} />}
    </div>
  )
}

function Panel({ id, title, busy, d, toPush, onAsk, onDone }: { id: string; title: string; busy: boolean; d: Shipping; toPush: boolean; onAsk: (prompt: string) => void; onDone: () => void }) {
  const qc = useQueryClient()
  const [message, setMessage] = useState(title.slice(0, 120))
  const prOpen = d.pr && (d.pr.state === 'open' || d.pr.state === 'draft')
  const base = d.target ?? d.base ?? 'main'
  const push = useMutation({
    mutationFn: () => (prOpen ? post(`/agent/conversations/${id}/pull-request`, { title: message.trim() }) : post(`/agent/conversations/${id}/ship`, { message: message.trim() })),
    onSettled: () => {
      for (const key of ['ship', 'conversation', 'changes', 'run-state']) void qc.invalidateQueries({ queryKey: [key, id] })
      void qc.invalidateQueries({ queryKey: ['conversations'] })
    },
  })
  const code = push.error instanceof ApiError ? push.error.code : null
  const failed = d.deploy?.state === 'failed' ? `The ${d.deploy.host} deploy` : d.checks?.failed ? `The check ${d.checks.failures.map((f) => `"${f.name}"`).join(', ')}` : null
  const log = d.deploy?.state === 'failed' ? d.deploy.log : d.checks?.failures[0]?.url
  const again = !!d.shipped?.direct && d.agentPushes
  const askFix = () => {
    onAsk(
      `${failed} failed for your last push (commit ${d.shipped!.sha.slice(0, 7)}${log ? `, log: ${log}` : ''}). Run the same build and tests here, find the cause and fix it.` +
        (again ? ` When the checks pass, push to ${d.shipped!.to} again.` : ' When the checks pass, commit it.'),
    )
    onDone()
  }
  return (
    <div className="pop" role="dialog" aria-label="GitHub and deploy">
      <div className="shipline">
        <Ic.GitHub />
        <span title={d.repo!}>{d.repo}</span>
        <a href={`https://github.com/${d.repo}`} target="_blank" rel="noreferrer">
          Open
        </a>
      </div>
      {d.pr && (
        <div className="shipline">
          <span className={d.pr.state === 'closed' ? 'shipdot no' : 'shipdot ok'} />
          <span>
            Pull request #{d.pr.number} {d.pr.state === 'merged' ? 'merged' : d.pr.state === 'closed' ? 'closed' : 'open'}
          </span>
          {d.pr.url && (
            <a href={d.pr.url} target="_blank" rel="noreferrer">
              View
            </a>
          )}
        </div>
      )}
      {d.shipped && !d.pr && (
        <div className="shipline">
          <span className="shipdot ok" />
          <span>Pushed to {d.shipped.to}</span>
          <a href={d.shipped.url} target="_blank" rel="noreferrer">
            {d.shipped.sha.slice(0, 7)}
          </a>
        </div>
      )}
      {d.checks && d.checks.passed + d.checks.failed + d.checks.pending > 0 && (
        <div className="shipline">
          <Mark icon={d.checks.failed ? 'no' : d.checks.pending ? 'spin' : 'ok'} />
          <span>{d.checks.failed ? `${d.checks.failures.map((f) => f.name).join(', ')} failed` : d.checks.pending ? 'Checks running' : `${d.checks.passed} ${d.checks.passed === 1 ? 'check' : 'checks'} passed`}</span>
          {d.checks.failures[0]?.url && (
            <a href={d.checks.failures[0].url} target="_blank" rel="noreferrer">
              Log
            </a>
          )}
        </div>
      )}
      {(d.deploy ?? d.site) && (
        <div className="shipline">
          <Mark icon={!d.deploy ? 'ok' : d.deploy.state === 'live' ? 'ok' : d.deploy.state === 'failed' ? 'no' : 'spin'} />
          <span>{!d.deploy ? `Live on ${d.site!.host}` : d.deploy.state === 'failed' ? `${d.deploy.host} deploy failed` : d.deploy.state === 'pending' ? `${d.deploy.host} is deploying` : d.deploy.production ? `Live on ${d.deploy.host}` : `Preview on ${d.deploy.host}`}</span>
          {(d.deploy?.url ?? (d.deploy ? null : d.site?.url)) && (
            <a href={(d.deploy?.url ?? d.site?.url)!} target="_blank" rel="noreferrer">
              Visit
            </a>
          )}
        </div>
      )}
      {failed && !toPush && d.canPush && (
        <div className="gh">
          <button type="button" className="btn ink wide" disabled={busy} onClick={askFix}>
            {again ? `Let the agent fix it and push to ${d.shipped!.to}` : 'Let the agent fix it'}
          </button>
        </div>
      )}
      {toPush && d.canPush && (
        <>
          <hr />
          <form
            className="gh"
            onSubmit={(e) => {
              e.preventDefault()
              push.mutate()
            }}
          >
            <input value={message} aria-label="What changed" maxLength={200} onChange={(e) => setMessage(e.target.value)} />
            {push.error && <p className="say bad">{push.error.message}</p>}
            {code === 'connect_github' && (
              <button type="button" className="btn" onClick={() => void connectGitHub()}>
                Connect GitHub
              </button>
            )}
            <button type="submit" className="btn ink wide" disabled={busy || push.isPending || !message.trim()}>
              {push.isPending ? 'Pushing…' : prOpen ? `Update pull request #${d.pr!.number}` : `Push to ${base}`}
            </button>
            {!prOpen && (
              <ReviewLink id={id} className="btn wide">
                Open a pull request
              </ReviewLink>
            )}
            <p className="say">{busy ? 'Ready as soon as the agent finishes.' : !prOpen && d.site && base === d.base ? `A push to ${base} can update your live site on ${d.site.host}.` : !prOpen ? 'A pull request lets someone check it first.' : 'Sends the new changes to it.'}</p>
          </form>
        </>
      )}
      {!toPush && !d.shipped && !d.pr && <p className="say">Nothing to push yet. This becomes Push when the agent changes something.</p>}
    </div>
  )
}
