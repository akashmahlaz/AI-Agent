// The cards a turn can hold besides tool rows: thinking, the diff card, the
// pull request, a question to confirm, the compaction summary, errors and
// the copy and retry buttons.
import { useState } from 'react'
import { Markdown } from '@/components/markdown'
import * as Ic from '@/components/icons'
import type { Block } from '@/lib/stream'
import { duration } from '@/lib/time'
import { Elapsed } from './elapsed'
import type { Edit, PrInfo } from './reply'

export function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="errline">
      <Ic.Alert s={14} /> {text}
    </p>
  )
}

export function WarnLine({ text }: { text: string }) {
  return (
    <p className="warnline">
      <Ic.Alert s={14} /> {text}
    </p>
  )
}

// How long thinking took is known only while it streams. This keeps it for
// the visit, so a finished reply still says "Thought for 6s".
const reasonMs = new Map<string, number>()
const reasonKey = (t: string) => `${t.length}:${t.slice(0, 160)}`

export function Reasoning({ block, live }: { block: Extract<Block, { kind: 'reasoning' }>; live?: boolean }) {
  const [open, setOpen] = useState(false)
  if (live && !block.done)
    return (
      <span className="think shimmer">
        Thinking… <Elapsed since={block.start} />
      </span>
    )
  const key = reasonKey(block.text)
  if (live && block.ms !== undefined) reasonMs.set(key, block.ms)
  const ms = live ? block.ms : reasonMs.get(key)
  if (!block.text.trim()) return ms === undefined ? null : <span className="think">Thought for {duration(ms)}</span>
  return (
    <>
      <button type="button" className="think" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {ms === undefined ? 'Thought' : `Thought for ${duration(ms)}`} <Ic.ChevR />
      </button>
      {open && <div className="reason">{block.text}</div>}
    </>
  )
}

/** "Thinking… 3s" while the agent is at work and nothing else moves. */
export function Waiting({ label }: { label?: string | null }) {
  const [since] = useState(Date.now)
  return <span className="think shimmer">{label ?? <>Thinking… <Elapsed since={since} /></>}</span>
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
