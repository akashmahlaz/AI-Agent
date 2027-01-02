// The state card at the end of a real task's thread (states.html): why the
// task stopped and its one next step. Run failed (the checkpoint rail, retry
// with the fix or as is), setup stopped, conflict with the base branch
// (rebase or resolve yourself), GitHub cut off, provider trouble, waiting
// on a rate limit (live countdown) and a restart picked up. Built from the
// states gallery's own parts so it looks exactly as designed.
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import { creditsQuery } from '@/lib/usage'
import { connectGitHub } from '@/lib/github'
import { Close } from '@/components/icons'
import { Badge, BusyLabel, Code, cx, Icon, Kept, Lnk, route, s, Spin, StateCard } from './states/parts'

interface Rail {
  label: string
  text: string
  status: 'done' | 'failed' | 'pending'
}
export interface RunCard {
  kind: 'failed' | 'setup' | 'conflict' | 'github' | 'provider' | 'rate' | 'restart'
  cause?: string
  detail?: string
  fix?: string | null
  command?: string
  step?: string | null
  rail?: Rail[]
  of?: number
  checkpoint?: { n: number; label: string; files: number; minutes: number; restorable: boolean } | null
  repeat?: boolean
  resolved?: boolean
  retrying?: boolean
  rebasing?: boolean
  lastRetry?: 'fix' | 'plain'
  after?: { passed?: number; failed?: number; command?: string }
  // conflict
  base?: string
  files?: string[]
  pr?: { number?: number; title?: string; by?: string; mergedAt?: string; url?: string } | null
  movedAt?: string | null
  marked?: string[]
  // github
  account?: string
  by?: string
  action?: string
  tasks?: number
  at?: string
}
export interface Wait {
  until: number
  seconds: number
  agent?: string
  resumed?: boolean
  waited?: number
  /** One of lovecode's models, not the person's own key. */
  ours?: boolean
}

const ago = (iso?: string | null) => {
  if (!iso) return ''
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 1440 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`
}
/** The server's reasons are written for the middle of a line. */
const sentence = (t = '') => (t ? t[0]!.toUpperCase() + t.slice(1).trimEnd() + (/[.!?…]$/.test(t.trimEnd()) ? '' : '.') : '')
const clockAt = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }) : '')

export const runStateQuery = (id: string) => ({
  queryKey: ['run-state', id] as const,
  queryFn: () => api<{ state: RunCard | null; canRetry: boolean }>(`/agent/conversations/${id}/state`),
})

// A card put away stays away until the task has something new to say.
const hideKey = (id: string) => `lc-card-hidden-${id}`
const markOf = (c: RunCard) => [c.kind, c.at ?? '', c.step ?? '', c.checkpoint?.n ?? '', c.resolved ? 'ok' : ''].join('|')
const hiddenOf = (id: string) => {
  try {
    return localStorage.getItem(hideKey(id))
  } catch {
    return null
  }
}
const hide = (id: string, c: RunCard) => {
  try {
    localStorage.setItem(hideKey(id), markOf(c))
  } catch {
    /* storage blocked: hidden on this page only */
  }
}

/** The countdown ring while the provider's rate limit resets. */
function RateCard({ wait }: { wait: Wait }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (wait.resumed) return
    const iv = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(iv)
  }, [wait.resumed])
  // Only Free waits behind paid plans (server/src/agent/ours.rs, holds_back).
  const plan = useQuery({ ...creditsQuery, enabled: !!wait.ours }).data?.plan
  const free = !!wait.ours && plan === 'free'
  const left = Math.max(0, Math.ceil((wait.until - now) / 1000))
  const total = Math.max(1, wait.seconds)
  const C = 175.9
  const done = wait.resumed || left === 0
  return (
    <StateCard
      ok={done}
      badge={<Badge tone={done ? 'ok' : 'grey'} icon={<Icon n={done ? 'play' : 'clock'} />} />}
      title={done ? 'Working again' : wait.ours ? 'Paused: the model’s provider is at its limit' : 'Paused: your provider’s limit'}
      cause={
        done
          ? `Resumed. Pausing took ${wait.waited ?? total} seconds. No work was repeated.`
          : free
            ? 'Many people are using this model right now. Your task goes on by itself and nothing is lost. Tasks on Pro go first when a provider is full, so they pause less.'
            : wait.ours
              ? 'Many people are using this model right now. Your task is ahead of those on Free, and goes on by itself.'
              : 'Your own key reached the limit its provider sets. The task goes on by itself when it resets; a bigger plan at the provider, or one of lovecode’s models, avoids this.'
      }
      foot={
        <>
          <small>{done ? 'Back to work.' : 'Nothing to do. It continues by itself.'}</small>
          {free && !done && (
            <Link className={cx(s.btn, s.pri)} to="/settings" search={{ section: 'billing' }}>
              Upgrade to Pro
            </Link>
          )}
        </>
      }
    >
      {!done && (
        <div className={s.ring} aria-label={`${left} seconds left`}>
          <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
            <circle className={s.t} cx="32" cy="32" r="28" />
            <circle className={s.v} cx="32" cy="32" r="28" strokeDasharray={C} strokeDashoffset={C * (1 - left / total)} />
          </svg>
          <span>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
        </div>
      )}
    </StateCard>
  )
}

function RailRow({ card, running }: { card: RunCard; running: boolean }) {
  const rail = card.rail ?? []
  if (!rail.length) return null
  const fixed = !!card.resolved
  return (
    <div className={s.rail}>
      {rail.map((r, i) => {
        const bad = r.status === 'failed' && !fixed
        return (
          <span key={i} style={{ display: 'contents' }}>
            {i > 0 && <span className={cx(s.wire, bad && !running && s.br)} />}
            {bad && running ? (
              <span className={cx(s.stp, s.run)}>
                <Spin />
                {r.label}
              </span>
            ) : bad ? (
              <span className={cx(s.stp, s.bad)}>
                <Icon n="x" />
                {r.label}
              </span>
            ) : r.status === 'done' || fixed ? (
              <span className={cx(s.stp, fixed && i === rail.length - 1 ? s.ok2 : s.done)}>
                <Icon n="check" />
                {r.label}
              </span>
            ) : (
              <span className={s.stp}>{r.label}</span>
            )}
          </span>
        )
      })}
      <span className={s.cp}>
        {running ? `resumed from checkpoint ${card.checkpoint?.n ?? 0}` : fixed ? `all ${rail.length} steps done` : card.checkpoint ? `checkpoint ${card.checkpoint.n} of ${card.of ?? rail.length}` : 'no checkpoint yet'}
      </span>
    </div>
  )
}

/**
 * The card for this task, if it has one, plus the live rate-limit wait.
 * `onRun` follows a run the card started (a retry or a rebase).
 */
export function RunStateCard({ conversationId, busy, wait, onRun }: { conversationId: string; busy: boolean; wait?: Wait; onRun: (runId: string) => void }) {
  const qc = useQueryClient()
  const q = useQuery({ ...runStateQuery(conversationId), staleTime: 5_000 })
  const [doing, setDoing] = useState<false | 'fix' | 'plain' | 'rebase' | 'github'>(false)
  const [err, setErr] = useState('')
  const [hidden, setHidden] = useState(() => hiddenOf(conversationId))
  // A run that just ended may have left a card.
  useEffect(() => {
    if (!busy) void qc.invalidateQueries({ queryKey: ['run-state', conversationId] })
  }, [busy, conversationId, qc])

  if (wait && busy) return <div className={s.root} style={{ background: 'transparent' }}><RateCard wait={wait} /></div>
  const card = q.data?.state
  if (!card || hidden === markOf(card)) return null
  const can = q.data?.canRetry ?? false
  const running = busy && (card.retrying || card.rebasing || false)
  // The person went on without a retry: nothing to report.
  if (card.kind === 'failed' && card.resolved && !card.lastRetry) return null
  // Something new is being worked on: why the last run stopped is over.
  if (busy && !running && !doing && !card.resolved && ['failed', 'setup', 'provider', 'rate'].includes(card.kind)) return null

  const act = async (what: 'fix' | 'plain' | 'rebase') => {
    setDoing(what)
    setErr('')
    try {
      const r = what === 'rebase'
        ? await post<{ run: { runId: string } }>(`/agent/conversations/${conversationId}/rebase`, {}).then((x) => x.run)
        : await post<{ runId: string }>(`/agent/conversations/${conversationId}/retry`, { fix: what === 'fix' })
      onRun(r.runId)
      void qc.invalidateQueries({ queryKey: ['run-state', conversationId] })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'That didn’t start')
    } finally {
      setDoing(false)
    }
  }
  const retryButtons = (fixFirst: boolean) =>
    can && (
      <>
        {fixFirst && card.fix && (
          <button type="button" className={cx(s.btn, s.pri)} disabled={!!doing || busy} onClick={() => void act('fix')}>
            <BusyLabel busy={doing === 'fix' || (running && card.lastRetry === 'fix')} busyText={`Retrying from checkpoint ${card.checkpoint?.n ?? ''}`.trim()}>
              <Icon n="refresh" />
              Retry with the fix
            </BusyLabel>
          </button>
        )}
        {!card.repeat && (
          <button type="button" className={cx(s.btn, fixFirst && card.fix ? s.ghost : s.pri)} disabled={!!doing || busy} onClick={() => void act('plain')}>
            <BusyLabel busy={doing === 'plain' || (running && card.lastRetry === 'plain')} busyText="Retrying as is">
              {!(fixFirst && card.fix) && <Icon n="refresh" />}
              Retry as is
            </BusyLabel>
          </button>
        )}
      </>
    )
  const kept = card.checkpoint ? (
    <Kept>
      Saved at checkpoint {card.checkpoint.n}: the plan, {card.checkpoint.files} edited file{card.checkpoint.files === 1 ? '' : 's'} and {card.checkpoint.minutes} minute{card.checkpoint.minutes === 1 ? '' : 's'} of work. Nothing reached GitHub. A retry starts from here, not from the beginning.
    </Kept>
  ) : (
    <Kept>Your files are kept in the task's sandbox. Nothing reached GitHub.</Kept>
  )
  const errLine = err ? <small style={{ color: 'var(--del)' }}>{err}</small> : null

  let body: React.ReactNode = null
  switch (card.kind) {
    case 'failed': {
      const fixed = !!card.resolved
      body = (
        <StateCard
          ok={fixed}
          badge={fixed ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="red" icon={<Icon n="alert" />} />}
          title={fixed ? 'Back on track, from where it stopped' : card.cause === 'checks' ? 'The run stopped at the test step' : card.step ? `The run stopped at “${card.step}”` : 'The run stopped'}
          cause={
            fixed
              ? card.after?.command
                ? `${card.after.command} passes now${card.after.passed ? `: ${card.after.passed} passed` : ''}. The retry started from where it stopped instead of from the beginning.`
                : 'The retry started from where it stopped instead of from the beginning.'
              : card.repeat
                ? `Same result: ${card.detail} Retrying without a change won't help this time.${card.fix ? ` ${card.fix} should.` : ''}`
                : (
                    <>
                      {sentence(card.detail)}
                      {card.fix ? <> Try: {card.fix}.</> : null} Everything before {card.cause === 'checks' ? 'the test step' : 'this step'} is finished.
                    </>
                  )
          }
          foot={
            fixed ? (
              <>
                <small>Read the change before you open the pull request.</small>
                <Link className={cx(s.btn, s.pri)} to="/review/$id" params={{ id: conversationId }}>
                  Review changes
                </Link>
              </>
            ) : (
              <>
                {errLine}
                {retryButtons(true)}
                <span className={s.sp} />
                <Lnk to={route('/environments')}>Edit setup commands</Lnk>
              </>
            )
          }
        >
          <RailRow card={card} running={running} />
          {!fixed && kept}
        </StateCard>
      )
      break
    }
    case 'setup':
      body = (
        <StateCard
          ok={!!card.resolved}
          badge={card.resolved ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="red" icon={<Icon n="alert" />} />}
          title={card.resolved ? 'Setup works again' : 'Setup stopped before the agents started'}
          cause={card.resolved ? 'The sandbox was built, and the agents started in it.' : card.detail}
          foot={
            !card.resolved && (
              <>
                {errLine}
                {retryButtons(false)}
                <span className={s.sp} />
                <Lnk to={route('/environments')}>Edit setup commands</Lnk>
              </>
            )
          }
        >
          {!card.resolved && <Kept>No agent started, and no credits were used.</Kept>}
        </StateCard>
      )
      break
    case 'conflict': {
      const clean = !!card.resolved
      const n = card.files?.length ?? 0
      const base = card.base ?? 'main'
      body = (
        <StateCard
          ok={clean}
          badge={clean ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="warn" icon={<Icon n="branch" />} />}
          title={clean ? <>Clean on top of the latest <Code style={{ fontSize: 14 }}>{base}</Code></> : <><Code style={{ fontSize: 14 }}>{base}</Code> changed while the agents worked</>}
          cause={
            clean
              ? `The work now sits on the latest ${base}. Review it again, then open the pull request.`
              : (
                  <>
                    {card.pr?.number ? <>{card.pr.by ?? 'Someone'} merged #{card.pr.number} {card.pr.title ? <>“{card.pr.title}”</> : null} {ago(card.pr.mergedAt ?? card.movedAt)}. </> : <>{base} moved {ago(card.movedAt)}. </>}
                    It changes {n} of the same file{n === 1 ? '' : 's'}.
                  </>
                )
          }
          foot={
            clean ? (
              <Link className={cx(s.btn, s.pri)} to="/review/$id" params={{ id: conversationId }}>
                Review and open PR
              </Link>
            ) : (
              <>
                {errLine}
                {can && (
                  <button type="button" className={cx(s.btn, s.pri)} disabled={!!doing || busy} onClick={() => void act('rebase')}>
                    <BusyLabel busy={doing === 'rebase' || running} busyText="Rebasing">
                      <Icon n="merge" />
                      Let the agents rebase and fix it
                    </BusyLabel>
                  </button>
                )}
                <Link className={cx(s.btn, s.ghost)} to="/review/$id" params={{ id: conversationId }}>
                  Resolve it myself
                </Link>
              </>
            )
          }
        >
          {!clean && (
            <ul className={s.files}>
              {(card.files ?? []).slice(0, 8).map((f) => (
                <li key={f}>
                  <span>{f}</span>
                  <span>conflict</span>
                </li>
              ))}
              {n > 8 && <li className={s.more}>+{n - 8} more files</li>}
            </ul>
          )}
        </StateCard>
      )
      break
    }
    case 'github':
      body = (
        <StateCard
          ok={!!card.resolved}
          badge={card.resolved ? <Badge tone="ok" icon={<Icon n="link" />} /> : <Badge tone="warn" icon={<Icon n="unlink" />} />}
          title={card.resolved ? 'GitHub is connected again' : card.cause === 'account' ? 'Your GitHub account is no longer linked' : `The GitHub app was removed from ${card.account ?? 'your organisation'}`}
          cause={
            card.resolved
              ? 'Pushes and pull requests work again. The agents carry on from where they were.'
              : card.cause === 'account'
                ? 'Pull requests are opened in your name, so this task waits until you link GitHub again. Other members are not affected.'
                : `${card.by ?? 'Someone'} ${card.action === 'suspend' ? 'suspended' : 'uninstalled'} it on GitHub at ${clockAt(card.at)}. The agents keep working in the sandbox; fetching, pushing and pull requests wait until it's back.`
          }
          foot={
            !card.resolved && (
              <>
                <small>{card.cause === 'account' ? 'Takes about 10 seconds.' : `Needs owner access to ${card.account ?? 'the organisation'} on GitHub.`}</small>
                <button type="button" className={cx(s.btn, s.pri)} disabled={!!doing} onClick={() => (setDoing('github'), void connectGitHub())}>
                  <BusyLabel busy={doing === 'github'} busyText="Waiting for GitHub">
                    <Icon n="gh" />
                    {card.cause === 'account' ? 'Reconnect GitHub' : 'Reinstall the GitHub app'}
                  </BusyLabel>
                </button>
              </>
            )
          }
        >
          {!card.resolved && <Kept>Nothing was lost: the work stays in this task's sandbox.</Kept>}
        </StateCard>
      )
      break
    case 'provider':
      body = (
        <StateCard
          ok={!!card.resolved}
          badge={card.resolved ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="warn" icon={<Icon n="key" />} />}
          title={card.resolved ? 'The agents are working again' : card.cause === 'credits' ? 'Your credits are used up' : card.cause === 'ours' ? 'This model is out of service right now' : card.cause === 'credit' ? 'Your key’s account has no balance left' : "Your provider isn't answering"}
          cause={
            card.resolved
              ? 'The provider answered again and the run carried on from where it stopped.'
              : card.cause === 'credits'
                ? sentence(card.detail?.replace(/^.*?error 402[^:]*: /, ''))
                : card.cause === 'ours'
                  ? 'It is a problem on lovecode’s side with the company behind this model, not your credits. Choose another model and retry, or try again later; the work so far is kept.'
                  : card.cause === 'credit'
                ? `The balance behind this model was used up at ${clockAt(card.at)}. Add balance with the provider or choose another model, then retry; the work so far is kept.`
                : `The provider kept returning server errors, and retrying with growing gaps didn't help (at ${clockAt(card.at)}). Retry once it's answering again.`
          }
          foot={
            !card.resolved && (
              <>
                {errLine}
                {retryButtons(false)}
                <span className={s.sp} />
                <Lnk to="/settings" search={{ section: 'providers' }}>
                  {card.cause?.startsWith('credit') || card.cause === 'ours' ? 'Choose another model' : 'Check provider settings'}
                </Lnk>
              </>
            )
          }
        >
          {!card.resolved && kept}
        </StateCard>
      )
      break
    case 'rate':
      body = (
        <StateCard
          badge={<Badge tone="grey" icon={<Icon n="clock" />} />}
          title="Stopped: the provider stayed at its limit"
          cause="It kept refusing requests after several waits. Retry in a few minutes or pick another model; nothing was lost."
          foot={<>{errLine}{retryButtons(false)}</>}
        >
          {kept}
        </StateCard>
      )
      break
    case 'restart':
      // Nothing to do about it: the thread says it in one line where it
      // happened (thread.tsx).
      break
  }
  return body ? (
    <div className="carded">
      <div className={s.root} style={{ background: 'transparent', margin: '14px 0' }}>
        {body}
      </div>
      {!busy && (
        <button
          type="button"
          className="iconbtn"
          aria-label="Hide this card"
          title="Hide"
          onClick={() => {
            hide(conversationId, card)
            setHidden(markOf(card))
          }}
        >
          <Close s={12} />
        </button>
      )}
    </div>
  ) : null
}
