// Small pieces the audit log repeats: highlighted text, an event's sentence
// and the badge of whoever did it (a person, an agent or a system).
import { Fragment, type ReactNode } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import type { Actor, AuditEvent, Seg } from './audit.data'

/** Text with the search words marked. */
export function Hl({ text, re }: { text: string; re: RegExp | null }) {
  if (!re) return <>{text}</>
  const parts = text.split(re)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}

function SegNode({ seg, re }: { seg: Seg; re: RegExp | null }) {
  if (typeof seg === 'string') return <Hl text={seg} re={re} />
  if ('b' in seg)
    return (
      <b>
        <Hl text={seg.b} re={re} />
      </b>
    )
  return (
    <code>
      <Hl text={seg.code} re={re} />
    </code>
  )
}

/** "<b>Meera Iyer</b> changed <b>Rohan Das</b> from Member to Admin". */
export function Sentence({ e, re = null }: { e: AuditEvent; re?: RegExp | null }) {
  return (
    <>
      <b>
        <Hl text={e.actor.n} re={re} />
      </b>{' '}
      {e.s.map((x, i) => (
        <SegNode key={i} seg={x} re={re} />
      ))}
    </>
  )
}

export function ActorBadge({ actor }: { actor: Actor }) {
  if (actor.kind === 'person') return <Avatar name={actor.n} />
  if (actor.kind === 'agent')
    return (
      <span className={cx('agt', actor.cls)} aria-hidden>
        {actor.l}
      </span>
    )
  return (
    <span className="sys" aria-hidden>
      {actor.tag}
    </span>
  )
}

export const Svg = ({ size = 16, sw = 1.6, children }: { size?: number; sw?: number; children: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden>
    {children}
  </svg>
)

export const Skel = ({ w, h, r }: { w?: number | string; h: number; r?: string }) => <span className="skel" style={{ width: w, height: h, borderRadius: r }} />
