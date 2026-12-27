// The pull request editor: base branch, title, description with preview,
// reviewers and options, then Open pull request and its success state.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, post } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { Branch, Check, Copy, Down, GitHub, PullIc, Warn } from './icons'
import { sample } from './review.data'
import s from './review.module.css'
import type { Reviewer, ReviewModel } from './source'
import { MarkdownPreview } from './text'
import { reducedMotion } from './toast'
import type { ReviewState } from './use-review'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export interface Opened {
  number: number
  url: string
  base: string
  draft: boolean
  reviewers: string[]
  notes: string
}

/** A note on a line of the diff, posted with the pull request. */
export interface PrComment {
  path: string
  line: number
  side: 'LEFT' | 'RIGHT'
  body: string
}

/** What the page sends when you open the pull request on a real task. */
export interface PrRequest {
  base: string
  title: string
  body: string
  draft: boolean
  reviewers: string[]
  comments: PrComment[]
}

/** What the server says once the pull request is open on GitHub. */
export interface PrOpened {
  number: number
  url: string
  base: string
  draft: boolean
  /** The reviewers GitHub accepted. */
  reviewers: string[]
  comments_posted: number
  warnings: string[]
}

type Phase = { kind: 'idle' } | { kind: 'opening' } | { kind: 'error'; text: string }

export function PullRequest({
  model,
  st,
  base,
  setBase,
  opened,
  setOpened,
  toast,
  focusTitle,
  send,
}: {
  model: ReviewModel
  st: ReviewState
  base: string
  setBase: (b: string) => void
  opened: Opened | null
  setOpened: (o: Opened) => void
  toast: (t: string) => void
  /** Bumped by the top bar's button to focus the title. */
  focusTitle: number
  /** Real task: opens it on GitHub through the server. */
  send?: (req: PrRequest) => Promise<PrOpened>
}) {
  const [title, setTitle] = useState(model.title)
  const [desc, setDesc] = useState(model.description)
  const [descEdited, setDescEdited] = useState(false)
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  const [bad, setBad] = useState({ title: false, desc: false })
  const [reviewers, setReviewers] = useState<Reviewer[]>(model.reviewers)
  const [newReviewer, setNewReviewer] = useState('')
  const [draft, setDraft] = useState(false)
  const [postNotes, setPostNotes] = useState(true)
  const [keepAgents, setKeepAgents] = useState(true)
  const [rebased, setRebased] = useState<Record<string, boolean>>({})
  const [rebasing, setRebasing] = useState(false)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const titleRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  useEffect(() => () => void (alive.current = false), [])

  // The agents rewrite the description when they push a fix, unless you edited it.
  useEffect(() => {
    if (!descEdited && model.sample) setDesc(sample.description(st.tests ?? sample.tests, NAME))
  }, [st.descVersion]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (focusTitle) titleRef.current?.focus({ preventScroll: true })
  }, [focusTitle])
  useEffect(() => {
    if (opened) doneRef.current?.focus({ preventScroll: true })
  }, [opened])

  // A real task: has its base branch moved under the same files on GitHub?
  const qc = useQueryClient()
  const live = !model.sample && !!model.repo && base === model.defaultBase && !opened
  const cq = useQuery({
    queryKey: ['conflicts', model.id],
    queryFn: () => api<{ conflict: { files: string[]; base: string; behind: number } | null }>(`/agent/conversations/${model.id}/conflicts`),
    enabled: live,
    retry: false,
    staleTime: 30_000,
  })
  const found = live ? cq.data?.conflict : null
  const merge = live
    ? cq.isPending
      ? { ok: true, text: `Checking ${base} on GitHub for conflicts…` }
      : cq.isError
        ? { ok: true, text: `Couldn't check ${base} just now. The agent checks again when it opens the pull request.` }
        : found
          ? { ok: false, text: `${found.files.length} file${found.files.length === 1 ? '' : 's'} changed on ${base} since this task started:` }
          : { ok: true, text: `Able to merge. No conflicts with ${base}.` }
    : model.merge(base)
  const conflict = (model.sample || !!found) && !merge.ok && !rebased[base]
  const mine = st.notes.filter((n) => n.state === 'pending')
  const notesLine = `${st.counts.open} open note${st.counts.open === 1 ? '' : 's'}` + (st.counts.mine ? ` · ${st.counts.mine} comment${st.counts.mine === 1 ? '' : 's'} to post` : '')

  const rebase = async () => {
    setRebasing(true)
    if (!model.sample) {
      try {
        await post(`/agent/conversations/${model.id}/rebase`, {})
        toast(`The agents are putting the latest ${base} under this work. Checks run again when they're done.`)
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Couldn’t start the rebase')
        if (alive.current) setRebasing(false)
        return
      }
      if (!alive.current) return
      setRebasing(false)
      setRebased((r) => ({ ...r, [base]: true }))
      void qc.invalidateQueries({ queryKey: ['conflicts', model.id] })
      return
    }
    await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 2600))
    if (!alive.current) return
    setRebasing(false)
    setRebased((r) => ({ ...r, [base]: true }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const t = !title.trim()
    const d = !desc.trim()
    setBad({ title: t, desc: d })
    if (conflict) toast(`Resolve the conflict with ${base} first`)
    if (t || d || conflict) {
      if (t) {
        titleRef.current?.scrollIntoView({ block: 'center' })
        titleRef.current?.focus()
      }
      return
    }
    const revs = reviewers.filter((r) => r.on).map((r) => r.login)
    const notesText = (n: number) => (postNotes ? `${n} review comment${n === 1 ? '' : 's'} posted` : 'Notes kept in this task')
    setPhase({ kind: 'opening' })
    if (!send) {
      await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 1500))
      if (alive.current)
        setOpened({
          number: sample.prNumber,
          url: `https://github.com/${model.repo}/pull/${sample.prNumber}`,
          base,
          draft,
          reviewers: revs,
          notes: notesText(st.counts.open + st.counts.mine),
        })
      return
    }
    const comments: PrComment[] = postNotes
      ? mine.flatMap((n) => {
          const where = st.files.flatMap((f) => f.hunks.flatMap((h) => h.lines.map((l) => ({ f, l })))).find((x) => x.l.id === n.lineId)
          const body = n.msgs[0]?.text ?? ''
          if (!where || !body.trim()) return []
          const removed = where.l.t === '-'
          const line = removed ? where.l.o : (where.l.n ?? where.l.o)
          return line ? [{ path: where.f.path, line, side: removed ? ('LEFT' as const) : ('RIGHT' as const), body }] : []
        })
      : []
    try {
      const pr = await send({ base, title: title.trim(), body: desc, draft, reviewers: revs, comments })
      if (!alive.current) return
      setOpened({
        number: pr.number,
        url: pr.url,
        base: pr.base,
        draft: pr.draft,
        reviewers: pr.reviewers,
        notes: notesText(pr.comments_posted),
      })
      for (const w of pr.warnings) toast(w)
    } catch (err) {
      if (alive.current) setPhase({ kind: 'error', text: err instanceof Error ? err.message : 'Could not open the pull request.' })
    }
  }

  const busy = phase.kind === 'opening'
  const copy = () => {
    const u = opened?.url ?? ''
    ;(navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(
      () => toast('Link copied'),
      () => toast(u),
    )
  }

  return (
    <section id="open" aria-labelledby="h-open">
      <div className={s.kicker}>Pull request</div>
      <h2 className={s.sh} id="h-open">
        Open the pull request
      </h2>
      <p className={s.sub}>
        {model.repo ? (
          <>
            {model.sample ? 'The agents wrote this from the work above.' : 'Written from the work above.'} Edit anything. Until you press the button,
            nothing has reached <span className="mono">{model.repo}</span>.
          </>
        ) : (
          'This task has no repository, so there is nothing to open a pull request on.'
        )}
      </p>
      {model.repo && (
        <div className={cx(s.prwrap, opened && s.ok)} style={{ marginTop: 20 }}>
          <form className={s.prform} id="prform" noValidate onSubmit={submit}>
            <div className={s.compare}>
              <span>Merge</span>
              <span className={s.bchip}>
                <Branch />
                {model.branch}
              </span>
              <span>into</span>
              <span className={s.selwrap}>
                <select aria-label="Base branch" value={base} onChange={(e) => setBase(e.target.value)}>
                  {model.bases.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
                <Down />
              </span>
            </div>
            <div className={cx(s.mergeable, (conflict || rebasing) && s.warn)} aria-live="polite">
              {rebasing ? (
                <>
                  <span className={s.spin} />
                  <span className={s.shimmer}>
                    {model.sample ? `Coder is rebasing onto ${base} and resolving create.ts…` : `Putting the latest ${base} under this work…`}
                  </span>
                </>
              ) : conflict ? (
                <>
                  <Warn />
                  <span>
                    {merge.text} <span className="mono">{found ? found.files.slice(0, 3).join(', ') + (found.files.length > 3 ? ` and ${found.files.length - 3} more` : '') : 'api/orders/create.ts'}</span>.
                  </span>
                  <button type="button" onClick={() => void rebase()}>
                    Ask agents to rebase
                  </button>
                </>
              ) : (
                <>
                  <Check s={15} w={2} />
                  <span>
                    {rebased[base]
                      ? model.sample
                        ? `Rebased onto ${base}. No conflicts, and all checks pass again.`
                        : `The agents are on the latest ${base}. Open the pull request once they hand back.`
                      : merge.text}
                  </span>
                </>
              )}
            </div>
            <div className={s.fl}>
              <label htmlFor="prTitle">
                Title <small className={title.length > 72 ? s.over : undefined}>{title.length}/72</small>
              </label>
              <input
                ref={titleRef}
                className={cx(s.inp, bad.title && s.bad)}
                id="prTitle"
                maxLength={120}
                autoComplete="off"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  if (e.target.value) setBad((b) => ({ ...b, title: false }))
                }}
              />
              {bad.title && <span className={s.ferr}>Give the pull request a title.</span>}
            </div>
            <div className={s.fl}>
              <span className={s.lb}>
                Description <small>Markdown</small>
              </span>
              <div className={cx(s.ed, bad.desc && s.bad)}>
                <div className={s.tabs} role="tablist">
                  <button type="button" role="tab" aria-selected={tab === 'write'} onClick={() => setTab('write')}>
                    Write
                  </button>
                  <button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>
                    Preview
                  </button>
                  <small>{model.sample ? 'Written by the agents' : 'Written from the task'}</small>
                </div>
                {tab === 'write' ? (
                  <textarea
                    aria-label="Description"
                    value={desc}
                    onChange={(e) => {
                      setDesc(e.target.value)
                      setDescEdited(true)
                      setBad((b) => ({ ...b, desc: false }))
                    }}
                  />
                ) : (
                  <div className={s.preview}>
                    <MarkdownPreview text={desc} />
                  </div>
                )}
              </div>
              {bad.desc && <span className={s.ferr}>Add a short description so reviewers know what changed.</span>}
            </div>
            <div className={s.fl}>
              <span className={s.lb}>Ask for review on GitHub</span>
              <div className={s.revs}>
                {reviewers.map((r) => (
                  <button
                    key={r.login}
                    type="button"
                    className={s.rev}
                    aria-pressed={r.on}
                    onClick={() => setReviewers((rs) => rs.map((x) => (x.login === r.login ? { ...x, on: !x.on } : x)))}
                  >
                    <span className={cx(s.av, r.cls && s[r.cls])}>{r.initial}</span>
                    {r.login}
                  </button>
                ))}
                {!model.sample && (
                  <input
                    className={s.rev}
                    style={{ paddingLeft: 12, outline: 0, background: 'none', width: 190 }}
                    placeholder="Add a GitHub username"
                    aria-label="Add a reviewer by GitHub username"
                    value={newReviewer}
                    onChange={(e) => setNewReviewer(e.target.value.replace(/[^\w-]/g, ''))}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      const login = newReviewer.trim()
                      if (login && !reviewers.some((r) => r.login === login))
                        setReviewers((rs) => [...rs, { login, initial: login.slice(0, 1).toUpperCase(), cls: ['g2', 'g3', ''][rs.length % 3]!, on: true }])
                      setNewReviewer('')
                    }}
                  />
                )}
              </div>
            </div>
            <div className={s.opts}>
              <label>
                <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
                Open as a draft
              </label>
              <label>
                <input type="checkbox" checked={postNotes} onChange={(e) => setPostNotes(e.target.checked)} />
                Post open notes and my comments as review comments
              </label>
              <label>
                <input type="checkbox" checked={keepAgents} onChange={(e) => setKeepAgents(e.target.checked)} />
                Keep the agents on this pull request
              </label>
            </div>
          </form>
          <div className={s.prfoot}>
            <span className={s.summ}>
              <span>
                <span className={s.a}>+{st.add}</span> <span className={s.d}>−{st.del}</span>
              </span>
              {st.tests !== null && (
                <>
                  <span>·</span>
                  <span>{st.tests} tests passed</span>
                </>
              )}
              <span>·</span>
              <span>{notesLine}</span>
              {phase.kind === 'error' && <span style={{ color: 'var(--del)' }}>{phase.text}</span>}
            </span>
            <button className={s['open-btn']} type="submit" form="prform" disabled={busy}>
              {busy ? <span className={s.spin} /> : <PullIc s={15} />}
              <span>{phase.kind === 'opening' ? 'Opening on GitHub…' : 'Open pull request'}</span>
            </button>
          </div>
          <Done model={model} opened={opened} doneRef={doneRef} onCopy={copy} />
        </div>
      )}
    </section>
  )
}

type PrStatus = { open: boolean; url?: string | null; state?: string | null; checks?: { passed: number; failed: number; pending: number } | null; reviewers?: string[] | null }

/** The CI line: GitHub's checks on the pull request's head. */
function ciLine(st: PrStatus | undefined) {
  const c = st?.checks
  if (!st || (!c && !st.state)) return { spin: true, text: 'CI on GitHub: running' }
  if (st.state === 'merged') return { spin: false, text: 'Merged on GitHub' }
  if (st.state === 'closed') return { spin: false, text: 'Closed on GitHub' }
  if (!c) return { spin: true, text: 'CI on GitHub: running' }
  if (c.failed) return { spin: false, text: `CI on GitHub: ${c.failed} failed` }
  if (c.pending) return { spin: true, text: 'CI on GitHub: running' }
  return { spin: false, text: c.passed ? 'CI on GitHub: passed' : 'No CI checks on GitHub' }
}

function Done({ model, opened, doneRef, onCopy }: { model: ReviewModel; opened: Opened | null; doneRef: React.RefObject<HTMLDivElement | null>; onCopy: () => void }) {
  // GitHub's view of the pull request, read again every 15 s while checks run.
  const prQ = useQuery({
    queryKey: ['pr-status', model.id],
    queryFn: () => api<PrStatus>(`/agent/conversations/${model.id}/pull-request`),
    enabled: !model.sample && !!opened,
    refetchInterval: (q) => {
      const d = q.state.data
      return d && (d.state === 'merged' || d.state === 'closed' || (d.checks && !d.checks.pending)) ? false : 15_000
    },
  })
  const ci = ciLine(prQ.data)
  const asked = prQ.data?.reviewers ?? opened?.reviewers ?? []
  const grad = 'brg' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const o = opened
  return (
    <div className={s.done} role="status" tabIndex={-1} ref={doneRef}>
      <svg className={s.graph} viewBox="0 0 620 150" aria-hidden>
        <defs>
          <linearGradient id={grad} x1="0" x2="1">
            <stop offset="0" style={{ stopColor: "#ff9a76" }} />
            <stop offset=".5" style={{ stopColor: "#ff7aa2" }} />
            <stop offset="1" style={{ stopColor: "#7a8cff" }} />
          </linearGradient>
        </defs>
        <path className={s.mainl} d="M20 112H600" strokeWidth="3" strokeLinecap="round" />
        <circle cx="70" cy="112" r="6" fill="var(--card)" stroke="var(--line2)" strokeWidth="3" />
        <circle cx="130" cy="112" r="6" fill="var(--card)" stroke="var(--line2)" strokeWidth="3" />
        <text x="20" y="138">
          main
        </text>
        <path className={s.br} d="M130 112C180 112 170 48 220 48H480" fill="none" stroke={`url(#${grad})`} strokeWidth="3" strokeLinecap="round" />
        <text x="222" y="28">
          {model.branch}
        </text>
        {(
          [
            ['.55s', 250, '#ffd9c7'],
            ['.75s', 305, '#cfdcff'],
            ['.95s', 360, '#ffd1e2'],
            ['1.15s', 415, '#d4f0de'],
          ] as const
        ).map(([delay, cx_, fill]) => (
          <circle key={cx_} className={s['cm-dot']} style={{ animationDelay: delay }} cx={cx_} cy="48" r="8" fill={fill} stroke="var(--card)" strokeWidth="3" />
        ))}
        <path className={s.future} d="M480 48C530 48 520 112 570 112" fill="none" strokeWidth="2" />
        <circle className={s.ring} cx="480" cy="48" r="13" strokeWidth="2" />
        <g className={s['cm-dot']} style={{ animationDelay: '1.5s' }}>
          <circle cx="480" cy="48" r="13" fill="var(--merged)" />
          <path d="M475 43.5v9M485 52.5v-4.5c0-2.5-1.5-3.5-3.5-3.5h-2.5" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </g>
        <text className={s.lbl} x="500" y="30">
          #{o?.number ?? sample.prNumber}
        </text>
        <text x="520" y="138">
          {o?.base ?? 'merge when ready'}
        </text>
      </svg>
      <h2>{o ? `${o.draft ? 'Draft pull request' : 'Pull request'} #${o.number} is open` : 'Pull request is open'}</h2>
      <p>
        The team stays on it. If a check fails on GitHub or a reviewer asks for changes there, the agents pick it up in this task and push the fix to
        the same branch.
      </p>
      <span className={s.meta}>
        <GitHub />
        <span>
          {model.repo} · {model.branch} → {o?.base}
          {o?.draft ? ' · draft' : ''}
        </span>
      </span>
      <div className={s.acts}>
        {model.sample ? (
          <Link className={s['go-main']} to="/chat">
            Back to the task
          </Link>
        ) : (
          <Link className={s['go-main']} to="/chat/$id" params={{ id: model.id }}>
            Back to the task
          </Link>
        )}
        <button type="button" onClick={onCopy}>
          <Copy />
          Copy link
        </button>
      </div>
      <div className={s.after}>
        {model.sample ? (
          <span>
            <span className={s.spin} />
            CI on GitHub: running
          </span>
        ) : (
          <a href={prQ.data?.url ?? o?.url} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>
            {ci.spin && <span className={s.spin} />}
            {ci.text}
          </a>
        )}
        <span>{asked.length ? 'Review asked from ' + asked.join(', ') : 'No reviewers asked yet'}</span>
        <span>{o?.notes}</span>
      </div>
    </div>
  )
}
