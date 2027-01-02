// The cards a turn can hold besides tool rows: thinking, the diff card, the
// pull request, a question to confirm, the compaction summary, errors and
// the copy and retry buttons.
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { Markdown } from '@/components/markdown'
import * as Ic from '@/components/icons'
import type { Block } from '@/lib/stream'
import { duration } from '@/lib/time'
import { Elapsed } from './elapsed'
import type { Edit, PrInfo } from './reply'

export function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="errline">
      <Ic.Alert s={14} /> {text} <MoreCredits text={text} />
    </p>
  )
}

/** The way out when credits ran out (the server's words, credits::used_up). */
const MoreCredits = ({ text }: { text: string }) =>
  /^Waiting for credits|credits are used\./.test(text) ? (
    <Link to="/settings" search={{ section: 'billing' }}>
      Add credits
    </Link>
  ) : null

export function WarnLine({ text }: { text: string }) {
  return (
    <p className="warnline">
      <Ic.Alert s={14} /> {text} <MoreCredits text={text} />
    </p>
  )
}

// How long thinking took is known only while it streams. This keeps it for
// the visit, so a finished reply still says "Thought for 6s".
const reasonMs = new Map<string, number>()
const reasonKey = (t: string) => `${t.length}:${t.slice(0, 160)}`

/** The end of a thought while it is being written: enough to read along. */
const recent = (t: string) => {
  if (t.length <= 900) return t.trim()
  const cut = t.slice(-900)
  return cut.slice(cut.search(/\s/) + 1)
}

/** One step of the trace: a mark on the rail and what happened beside it. */
export function Step({ icon, live, children }: { icon: ReactNode; live?: boolean; children: ReactNode }) {
  return (
    <div className={live ? 'step now' : 'step'}>
      <span className="mk" aria-hidden>
        {icon}
      </span>
      <div className="bd">{children}</div>
    </div>
  )
}

export function Reasoning({ block, live }: { block: Extract<Block, { kind: 'reasoning' }>; live?: boolean }) {
  const [open, setOpen] = useState(false)
  if (live && !block.done)
    return (
      <Step live icon={<Ic.Spark />}>
        <span className="think shimmer">
          Thinking <Elapsed since={block.start} />
        </span>
        {block.text.trim() && (
          <div className="reason flow">
            <div>{recent(block.text)}</div>
          </div>
        )}
      </Step>
    )
  const key = reasonKey(block.text)
  if (live && block.ms !== undefined) reasonMs.set(key, block.ms)
  const ms = live ? block.ms : reasonMs.get(key)
  const label = ms === undefined || ms < 1000 ? 'Thought' : `Thought for ${duration(ms)}`
  if (!block.text.trim())
    return ms === undefined ? null : (
      <Step icon={<Ic.Spark />}>
        <span className="think">{label}</span>
      </Step>
    )
  return (
    <Step icon={<Ic.Spark />}>
      <button type="button" className="think" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label} <Ic.ChevR />
      </button>
      {open ? <div className="reason">{block.text.trim()}</div> : <p className="gist">{block.text.trim().slice(0, 240)}</p>}
    </Step>
  )
}

/** The agent is at work and nothing else moves. */
export function Waiting({ label }: { label?: string | null }) {
  const [since] = useState(Date.now)
  return (
    <Step live icon={<Ic.Spark />}>
      <span className="think shimmer">
        {label ?? 'Working'} <Elapsed since={since} />
      </span>
    </Step>
  )
}

/** "Edited 9 files +412 −88" with the first three files and a Review button. */
export function DiffCard({ edits, onReview }: { edits: Edit[]; onReview?: (path?: string) => void }) {
  const added = edits.reduce((n, e) => n + (e.added ?? 0), 0)
  const removed = edits.reduce((n, e) => n + (e.removed ?? 0), 0)
  const more = edits.length - 3
  return (
    <div className="diffcard">
      <div className="h">
        <Ic.Doc />
        <b>
          Edited {edits.length} {edits.length === 1 ? 'file' : 'files'}
        </b>
        {added > 0 && <span className="a">+{added}</span>}
        {removed > 0 && <span className="d">−{removed}</span>}
        {onReview && (
          <button type="button" onClick={() => onReview(edits[0]?.path)}>
            Review
          </button>
        )}
      </div>
      <ul className="files">
        {edits.slice(0, 3).map((e) => (
          <li key={e.path}>
            <span>{e.path}</span>
            {e.added === undefined ? (
              <span className="n">written</span>
            ) : (
              <>
                {e.added > 0 && <span className="a">+{e.added}</span>}
                {(e.removed ?? 0) > 0 && <span className="d">−{e.removed}</span>}
              </>
            )}
          </li>
        ))}
        {more > 0 && (
          <li className="more">
            +{more} more {more === 1 ? 'file' : 'files'}
          </li>
        )}
      </ul>
    </div>
  )
}

export function PullRequestCard({ url, number, updated }: PrInfo) {
  return (
    <a className="diffcard prcard" href={url} target="_blank" rel="noopener noreferrer">
      <div className="h">
        <Ic.PrIcon s={15} />
        <b>{updated ? 'Pull request updated' : 'Pull request opened'}</b>
        {number !== undefined && <span className="muted">#{number}</span>}
        <span className="btn">
          View <Ic.Out s={12} />
        </span>
      </div>
    </a>
  )
}

export function ConfirmCard({
  block,
  onChoose,
}: {
  block: Extract<Block, { kind: 'confirm' }>
  onChoose?: (id: string, choice: string) => void
}) {
  return (
    <div className="ccard">
      <div>
        <b>{block.title}</b>
        {block.message && <p>{block.message}</p>}
      </div>
      {onChoose && (
        <div className="acts">
          {block.buttons.map((label, i) => (
            <button key={label} type="button" className={'btn' + (i === 0 ? ' primary' : '')} onClick={() => onChoose(block.id, label)}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The agent's plan: done steps get the green check, the rest are grey. */
export function PlanList({ block }: { block: Extract<Block, { kind: 'plan' }> }) {
  return (
    <ul className="plan">
      {block.steps.map((st, i) => (
        <li key={i} className={st.status === 'done' ? undefined : 'wait'}>
          <svg className="ok" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
          {st.text}
        </li>
      ))}
    </ul>
  )
}

/**
 * A question an agent asked the person (the confirm card's look): the
 * question, the facts that help, and its answers as buttons, or a short
 * reply box when it offered none. Once answered it says what was chosen.
 */
export function QuestionCard({
  block,
  onAnswer,
}: {
  block: Extract<Block, { kind: 'question' }>
  onAnswer?: (q: { id: string; runId: string }, answer: string) => Promise<void>
}) {
  const [sent, setSent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const answered = block.answer ?? sent
  const send = (a: string) => {
    if (!onAnswer || busy || !a.trim()) return
    setBusy(true)
    setErr(null)
    onAnswer(block, a.trim()).then(
      () => setSent(a.trim()),
      (e: unknown) => setErr(e instanceof Error ? e.message : 'Could not send your answer'),
    ).finally(() => setBusy(false))
  }
  return (
    <div className="ccard">
      <div>
        <b>{block.question}</b>
        {block.context.length > 0 && <p>{block.context.join(' ')}</p>}
        {answered && <p>You answered: {answered}</p>}
        {err && <p role="alert">{err}</p>}
      </div>
      {!answered && onAnswer && (
        <>
          {block.options.length > 0 && (
            <div className="acts">
              {block.options.map((label, i) => (
                <button key={`${i}:${label}`} type="button" disabled={busy} className={'btn' + (i === 0 ? ' primary' : '')} onClick={() => send(label)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <form
            className={block.options.length > 0 ? 'acts qcustom' : 'acts'}
            onSubmit={(e) => {
              e.preventDefault()
              send(text)
            }}
          >
            <input
              className="qin"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={block.options.length > 0 ? 'Or type your own answer…' : 'Your answer'}
              aria-label="Your answer"
              maxLength={4000}
            />
            <button type="submit" className={block.options.length > 0 ? 'btn' : 'btn primary'} disabled={busy || !text.trim()}>
              Send
            </button>
          </form>
        </>
      )}
    </div>
  )
}

/** A compacted chat keeps a summary in place of its earlier messages. */
export function SummaryCard({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="summ">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="think">
        <Ic.ChevR />
        Summary of earlier messages
      </button>
      {open && (
        <div className="turn">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}

/** Copy and retry, in the gap under a turn. Retry stays in view after a failed reply. */
export function MessageActions({ text, onRetry, failed }: { text: string; onRetry?: () => void; failed?: boolean }) {
  const [copied, setCopied] = useState(false)
  if (!text && !onRetry) return null
  return (
    <div className={'acts-row' + (onRetry && failed ? ' keep' : '')}>
      {text && (
        <button
          type="button"
          className="iconbtn"
          aria-label={copied ? 'Copied' : 'Copy reply'}
          onClick={() => {
            navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              },
              () => {}, // the browser refused clipboard access; nothing to undo
            )
          }}
        >
          {copied ? <Ic.Check /> : <Ic.Copy />}
        </button>
      )}
      {onRetry && (
        <button type="button" className="iconbtn" aria-label="Retry" onClick={onRetry}>
          <Ic.Retry />
        </button>
      )}
    </div>
  )
}
