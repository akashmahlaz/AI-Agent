// The stream of events, grouped by day under sticky day headers, newest first.
import { Link } from '@tanstack/react-router'
import { forwardRef, Fragment } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { T, type AuditEvent } from './audit.data'
import { dayKey, dayLabel, hm, type Tz } from './audit.logic'
import { ActorBadge, Hl, Sentence, Skel, Svg } from './bits'

const SEARCH = (
  <Svg size={18}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5L14 14" />
  </Svg>
)

function Row({ e, tz, re, on, fresh, onOpen }: { e: AuditEvent; tz: Tz; re: RegExp | null; on: boolean; fresh: boolean; onOpen: (id: string) => void }) {
  const t = T[e.type]
  const where = e.repo ?? e.ip
  return (
    <button type="button" className={cx('ev2', on && 'on', fresh && 'fresh')} onClick={() => onOpen(e.id)}>
      <span className="tm">{hm(tz, e.t)}</span>
      <ActorBadge actor={e.actor} />
      <span>
        <span className="sx">
          <Sentence e={e} re={re} />
        </span>
        <span className="sub">
          <span className="tmm">{hm(tz, e.t)}</span>
          <span className="k">
            <i style={{ background: t.c }} />
            {t.n}
          </span>
          {where && (
            <>
              {'\u00b7 '}
              <span className="mono">
                <Hl text={where} re={re} />
              </span>
            </>
          )}
          {e.city && e.type === 'signin' ? ' \u00b7 ' + e.city : ''}
        </span>
      </span>
      <span className="out">
        {e.fail ? (
          <span className="tag red">
            <i />
            Failed
          </span>
        ) : e.ch.length ? (
          <span className="tag">
            {e.ch.length} change{e.ch.length > 1 ? 's' : ''}
          </span>
        ) : null}
      </span>
      <svg className="chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <path d="M6 3.5L10.5 8 6 12.5" />
      </svg>
    </button>
  )
}

export const Stream = forwardRef<
  HTMLElement,
  {
    list: AuditEvent[]
    shown: number
    tz: Tz
    now: number
    re: RegExp | null
    q: string
    selId: string | null
    fresh: Set<string>
    loading: boolean
    /** The "New workspace" preview adds its story card at the end. */
    story: boolean
    onOpen: (id: string) => void
    onClearAll: () => void
  }
>(function Stream({ list, shown, tz, now, re, q, selId, fresh, loading, story, onOpen, onClearAll }, ref) {
  let body
  if (loading) {
    body = (
      <>
        <div className="dayh">
          <Skel w={160} h={12} />
        </div>
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="skrow">
            <Skel h={11} />
            <Skel w={26} h={26} r="50%" />
            <Skel w="70%" h={12} />
          </div>
        ))}
      </>
    )
  } else if (!list.length) {
    body = (
      <div className="none">
        <span className="nring">{SEARCH}</span>
        <b>No events match</b>
        <small>{q ? `Nothing for \u201c${q}\u201d with these filters.` : 'Nothing happened in this stretch with these filters.'} Try a wider time range, or clear a filter.</small>
        <button type="button" className="btn sm" onClick={onClearAll}>
          Clear all filters
        </button>
      </div>
    )
  } else {
    const today = dayKey(tz, now)
    const perDay = new Map<string, number>()
    for (const e of list) {
      const k = dayKey(tz, e.t)
      perDay.set(k, (perDay.get(k) ?? 0) + 1)
    }
    let last = ''
    body = list.slice(0, shown).map((e) => {
      const k = dayKey(tz, e.t)
      const head = k !== last
      last = k
      const n = perDay.get(k)!
      return (
        <Fragment key={e.id}>
          {head && (
            <div className="dayh">
              {k === today ? 'Today \u00b7 ' : ''}
              {dayLabel(tz, e.t)}
              <small>
                {n} event{n > 1 ? 's' : ''}
              </small>
            </div>
          )}
          <Row e={e} tz={tz} re={re} on={e.id === selId} fresh={fresh.has(e.id)} onOpen={onOpen} />
        </Fragment>
      )
    })
  }
  return (
    <section className="card stream" aria-label="Events" aria-live="off" ref={ref}>
      {body}
      {story && (
        <div className="none" style={{ borderTop: '1px solid var(--line)' }}>
          <span className="nring">
            <Svg size={18} sw={1.5}>
              <path d="M4 2.5h6l2.5 2.5v8.5H4z" />
              <path d="M6 7h4.5M6 9.5h4.5M6 12h2.5" />
            </Svg>
          </span>
          <b>That’s the whole story so far</b>
          <small>As your team signs in, invites people and hands work to the agents, every step lands here. Nobody can edit or delete it, owners included.</small>
          <Link className="btn sm" to={route('/admin/members')} search={{ invite: 1 } as never}>
            Invite your team
          </Link>
        </div>
      )}
    </section>
  )
})

/** Below the stream: how many are shown, and "Show older events". */
export function More({ total, shown, loading, onMore }: { total: number; shown: number; loading: boolean; onMore: () => void }) {
  if (!total) return <div className="more" />
  return (
    <div className="more">
      {total > shown ? (
        <>
          <span>
            Showing {shown} of {total}
          </span>
          <button type="button" className="btn sm" onClick={() => !loading && onMore()}>
            {loading ? (
              <>
                <span className="spin" />
                Loading
              </>
            ) : (
              'Show older events'
            )}
          </button>
        </>
      ) : (
        <span>
          {total} event{total > 1 ? 's' : ''} · that’s everything in this range
        </span>
      )}
    </div>
  )
}
