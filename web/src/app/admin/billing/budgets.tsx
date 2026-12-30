// Budgets by group, the page's special moment: run the rest of December
// forward (play, or drag the day) at a chosen pace and watch who reaches
// their budget and what happens to their next task. Approve more hours for a
// waiting group, or edit a group's budget, alerts and rule.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { fmt, money, type GroupId } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { DAYS, EXTRA, G2, GRANTED, MON, nextFirst, POOLH, PRICE, RULE, SEATS, TODAY, dayShort, sim, type BGroup, type Budget, type Budgets, type Rule } from './billing.data'
import { BudgetDialog } from './budget-dialog'
import { Skel, Svg, type Toast } from './bits'

const PACES: [number, string][] = [
  [1, 'Usual pace'],
  [1.6, 'Busy week'],
  [2.4, 'Launch rush'],
]
const paceWords = (p: number) => (p === 1 ? 'today’s pace' : p === 1.6 ? 'a busy week’s pace' : 'launch-rush pace')

const PLAY = (
  <Svg size={12} fill>
    <path d="M4.5 2.5v11l9-5.5z" />
  </Svg>
)
const PAUSE = (
  <Svg size={12} fill>
    <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
    <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
  </Svg>
)

export function Budgets({
  B,
  setB,
  capUsd,
  mode,
  toast,
  live,
}: {
  B: Budgets
  setB: (b: Budgets) => void
  capUsd: number
  /** The live workspace: saving a budget and approving hours reach the server. */
  live?: { save: (id: GroupId, b: Budget) => Promise<void>; grant: (id: GroupId, hours: number) => Promise<void> }
  /** filled, loading (skeleton lanes) or empty (no groups yet). */
  mode: 'filled' | 'loading' | 'empty'
  toast: Toast
}) {
  // A real workspace's seats are paid at PayPal; its invoices hold extra hours only.
  const seatBill = live ? 0 : SEATS * PRICE
  // The run: kept in a ref and redrawn on demand, as the month plays per frame.
  const m = useRef({ day: TODAY, pace: 1, approved: {} as Partial<Record<GroupId, number>>, playing: false, lastHits: new Set<GroupId>(), B, capUsd })
  m.current.B = B
  m.current.capUsd = capUsd
  const [, redraw] = useReducer((x: number) => x + 1, 0)
  const [story, setStoryState] = useState<{ node: ReactNode; n: number }>({ node: `It’s ${MON[1]} ${TODAY}. Press play to run the rest of the month at today’s pace.`, n: 0 })
  const setStory = useCallback((node: ReactNode) => setStoryState((s) => ({ node, n: s.n + 1 })), [])
  const [flash, setFlash] = useState<Partial<Record<GroupId, boolean>>>({})
  const flashLane = useCallback((id: GroupId) => {
    setFlash((f) => ({ ...f, [id]: false }))
    requestAnimationFrame(() => requestAnimationFrame(() => setFlash((f) => ({ ...f, [id]: true }))))
  }, [])
  const [editing, setEditing] = useState<GroupId | null>(null)

  /** The design's update(): redraw, and tell the story when a lane reaches its budget. */
  const update = useCallback(
    (say?: false) => {
      const c = m.current
      const S = sim(c.day, c.B, c.approved, c.pace, c.capUsd)
      for (const g of G2) {
        const r = S.out[g.id]
        const reached = r.hit !== null && c.day >= r.hit
        if (reached && !c.lastHits.has(g.id) && say !== false) {
          c.lastHits.add(g.id)
          flashLane(g.id)
          const d = dayShort(r.hit!)
          const lead = g.lead.split(' ')[0]
          const rule = c.B[g.id].rule
          setStory(
            rule === 'ask' ? (
              <>
                <b>{d}:</b> {g.n} reaches {fmt(r.b)} hours. {lead}’s next task waits in the admins’ inbox for a yes. Running tasks finish.
              </>
            ) : rule === 'pause' ? (
              <>
                <b>{d}:</b> {g.n} reaches {fmt(r.b)} hours. New tasks pause until {nextFirst('long')}, and {lead} gets an email saying why.
              </>
            ) : (
              <>
                <b>{d}:</b> {g.n} passes {fmt(r.b)} hours and keeps going on hours other groups haven’t used. Nothing extra is billed while the pool lasts.
              </>
            ),
          )
        }
        if (!reached) c.lastHits.delete(g.id)
      }
      if (c.day === TODAY && say !== false) setStory(`It’s ${MON[1]} ${TODAY}. Press play to run the rest of the month at ${paceWords(c.pace)}.`)
      if (c.day >= DAYS && say !== false && !c.playing) {
        const hits = G2.filter((g) => S.out[g.id].hit !== null && S.out[g.id].hit! <= DAYS)
        setStory(
          hits.length ? (
            <>
              By {MON[1]} {DAYS}, <b>{hits.map((g) => g.n).join(', ')}</b> {hits.length > 1 ? 'reach their budgets' : 'reaches its budget'}. The invoice{' '}
              {S.extra > 0 ? (
                <>
                  grows by <b>{money(S.extra * EXTRA)}</b>
                </>
              ) : (
                <>
                  stays at <b>{money(seatBill)}</b>, because the pool still has room
                </>
              )}
              .
            </>
          ) : (
            <>
              Every group stays under budget. The invoice stays at <b>{money(seatBill)}</b>.
            </>
          ),
        )
      }
      redraw()
    },
    [flashLane, setStory, seatBill],
  )

  // ---------- play ----------
  const raf = useRef(0)
  const stop = useCallback(() => {
    m.current.playing = false
    cancelAnimationFrame(raf.current)
  }, [])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  const play = () => {
    const c = m.current
    if (c.playing) {
      stop()
      redraw()
      return
    }
    if (c.day >= DAYS) {
      c.day = TODAY
      c.lastHits.clear()
      update()
    }
    c.playing = true
    let t0: number | null = null
    const d0 = c.day
    const dur = reducedMotion() ? 1 : (5200 * (DAYS - d0)) / (DAYS - TODAY)
    const step = (ts: number) => {
      if (!c.playing) return
      if (t0 === null) t0 = ts
      const k = Math.min(1, (ts - t0) / dur)
      c.day = d0 + (DAYS - d0) * k
      update()
      if (k < 1) raf.current = requestAnimationFrame(step)
      else {
        stop()
        update()
      }
    }
    raf.current = requestAnimationFrame(step)
    redraw()
  }

  // A preview state starts the month over.
  useLayoutEffect(() => {
    stop()
    const c = m.current
    c.day = TODAY
    c.pace = 1
    c.approved = { ...GRANTED }
    c.lastHits.clear()
    if (mode === 'filled') update()
    else if (mode === 'empty') setStory('Budgets appear here once your workspace has groups.')
    else setStory(`It’s ${MON[1]} ${TODAY}. Press play to run the rest of the month at today’s pace.`)
  }, [mode, stop, update])
  // A new cap or budget redraws the run without telling a story.
  useEffect(() => {
    if (mode === 'filled') update(false)
  }, [B, capUsd, mode, update])

  const c = m.current
  const S = sim(c.day, B, c.approved, c.pace, capUsd)
  const empty = mode === 'empty'
  const used = S.total
  const left = POOLH - Math.min(used, POOLH)
  const inv = seatBill + S.extra * EXTRA

  const save = async (id: GroupId, b: Budget) => {
    if (live) {
      try {
        await live.save(id, b)
      } catch (e) {
        toast(e instanceof Error ? e.message : 'The budget didn’t save. Try again.')
        return
      }
    }
    setB({ ...B, [id]: b })
    c.approved[id] = 0
    c.lastHits.delete(id)
    flashLane(id)
    const g = G2.find((x) => x.id === id)!
    toast(
      <>
        {g.n}: {fmt(b.budget)} hours a month, then {RULE[b.rule].toLowerCase()}.{' '}
        <Link to={route('/admin/audit')} search={{ type: 'ws' } as never}>
          Logged in the audit log
        </Link>
      </>,
      4200,
    )
  }

  return (
    <section className="card sim" aria-labelledby="bil-simT">
      <div className="simh">
        <div className="tx">
          <h3 id="bil-simT">Budgets by group</h3>
          <p>Each group gets a slice of the pooled hours. Run the month forward to see who reaches their budget, and what happens to their next task when they do.</p>
        </div>
        <div className="runner">
          <div className="scrub">
            <button type="button" className="play" aria-label={c.playing ? 'Pause' : `Play the rest of ${MON[1]}`} onClick={() => mode === 'filled' && play()}>
              {c.playing ? PAUSE : PLAY}
            </button>
            <label htmlFor="bil-day">Run to</label>
            <input
              type="range"
              id="bil-day"
              min={TODAY}
              max={DAYS}
              step={0.25}
              value={c.day}
              style={{ ['--p' as string]: ((c.day - TODAY) / (DAYS - TODAY)) * 100 + '%' }}
              onChange={(e) => {
                stop()
                c.day = +e.target.value
                update()
              }}
            />
            <output htmlFor="bil-day">{MON[0]} {Math.floor(c.day)}</output>
          </div>
          <div className="seg" role="group" aria-label="Pace for the rest of the month">
            {PACES.map(([p, l]) => (
              <button
                key={p}
                type="button"
                aria-pressed={c.pace === p}
                onClick={() => {
                  c.pace = p
                  c.lastHits.clear()
                  c.approved = { ...GRANTED }
                  update()
                }}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="legend" aria-hidden>
        <span>
          <i className="sw2" style={{ background: 'var(--soft)' }} />
          Used so far
        </span>
        <span>
          <i className="sw2" style={{ background: 'var(--soft)', opacity: 0.38 }} />
          Still to come at this pace
        </span>
        <span>
          <i className="sw2" style={{ background: 'repeating-linear-gradient(135deg,var(--warn) 0 3px,transparent 3px 5px)' }} />
          Past the budget
        </span>
        <span>
          <svg width="10" height="12" viewBox="0 0 10 12">
            <rect x="4" y="0" width="2" height="12" rx="1" fill="var(--ink)" />
          </svg>
          Budget
        </span>
      </div>
      <div className="lanes">
        {mode === 'loading' ? (
          <div style={{ padding: 8, display: 'grid', gap: 14 }}>
            {Array.from({ length: 6 }, (_, i) => (
              <Skel key={i} h={30} />
            ))}
          </div>
        ) : empty || !G2.length ? (
          <div className="newbox">
            <div className="ghost" aria-hidden>
              <i />
              <i style={{ width: 70 }} />
              <i style={{ width: 140 }} />
            </div>
            <b>No groups to budget yet</b>
            <small>Once you add groups on Members, give each one a slice of the pooled hours and decide what happens when it runs out: ask an admin, keep going, or pause.</small>
            <Link className="btn sm" to={route('/admin/members')}>
              Add groups
            </Link>
          </div>
        ) : (
          G2.map((g) => (
            <Lane
              key={g.id}
              g={g}
              b={B[g.id]}
              r={S.out[g.id]}
              day={c.day}
              flash={!!flash[g.id]}
              onEdit={() => setEditing(g.id)}
              onApprove={async () => {
                // On the live workspace, a group already at its budget today gets the hours for real.
                const now = S.out[g.id]
                if (live && now.hit !== null && now.hit <= TODAY) {
                  try {
                    await live.grant(g.id, 300)
                    GRANTED[g.id] = (GRANTED[g.id] || 0) + 300
                  } catch (e) {
                    toast(e instanceof Error ? e.message : 'The hours weren’t approved. Try again.')
                    return
                  }
                }
                c.approved[g.id] = (c.approved[g.id] || 0) + 300
                c.lastHits.delete(g.id)
                update(false)
                setStory(
                  <>
                    You approved 300 more hours for <b>{g.n}</b> this month. Their waiting task starts now.
                  </>,
                )
              }}
            />
          ))
        )}
      </div>
      <div className="simf">
        <div>
          <small>Workspace pool</small>
          <b>{empty ? '6 of 250 h' : `${fmt(Math.round(Math.min(used, POOLH)))} of ${fmt(POOLH)} h`}</b>
          <span>{empty ? '244 hours left' : left > 0 ? `${fmt(Math.round(left))} hours left to share` : 'The pool is used up'}</span>
        </div>
        <div>
          <small>Extra hours</small>
          <b className={cx(!empty && S.extra > 0 && 'up')}>{empty ? '0 h · $0' : `${fmt(Math.round(S.extra))} h · ${money(S.extra * EXTRA)}`}</b>
          <span>{!empty && S.capped ? `Cap of ${money(capUsd)} reached. New tasks wait until ${nextFirst()}.` : !empty && S.extra > 0 ? '$0.25 an hour past the pool' : 'Billed only once the whole pool is used'}</span>
        </div>
        <div>
          <small>Projected invoice, {nextFirst()}</small>
          <b className={cx(!empty && S.extra > 0 && 'up')}>{empty ? '$40' : money(inv)}</b>
          <span>{empty ? '1 seat, no extra hours' : live ? (S.extra > 0 ? 'Extra hours. Seats are paid with the plan' : 'No extra hours') : `${SEATS} seats${S.extra > 0 ? ' + ' + money(S.extra * EXTRA) + ' in extra hours' : ', no extra hours'}`}</span>
        </div>
      </div>
      <div className="story in" key={story.n} aria-live="polite">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: 'var(--faint)', flex: 'none' }} aria-hidden>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3.2l2 1.3" />
        </svg>
        <span>{story.node}</span>
      </div>
      {editing && <BudgetDialog g={G2.find((x) => x.id === editing)!} B={B} onClose={() => setEditing(null)} onSave={(b) => save(editing, b)} />}
    </section>
  )
}

function Lane({ g, b, r, day, flash, onEdit, onApprove }: { g: BGroup; b: Budget; r: ReturnType<typeof sim>['out'][GroupId]; day: number; flash: boolean; onEdit: () => void; onApprove: () => void }) {
  const sc = Math.max(r.b * 1.25, r.full * 1.05, g.used * 1.1)
  const pct = (v: number) => Math.min(100, (v / sc) * 100)
  const usedW = pct(g.used)
  const hW = pct(r.h)
  const bW = pct(r.b)
  const al = Math.max(...b.alerts.filter((a) => a < 100), 0)
  const reached = r.hit !== null && day >= r.hit
  const what: ReactNode = reached ? (
    b.rule === 'ask' ? (
      <>
        <span className="tag warn">
          <i />
          Waiting for an admin
        </span>
        <button type="button" className="btn sm" style={{ height: 24, padding: '0 8px' }} onClick={onApprove}>
          Approve 300 h
        </button>
      </>
    ) : b.rule === 'pause' ? (
      <span className="tag red">
        <i />
        New tasks paused
      </span>
    ) : (
      <span className="tag blue">
        <i />
        Drawing on the shared hours
      </span>
    )
  ) : r.hit !== null && r.hit <= DAYS ? (
    <span className="tag">
      Reaches it {dayShort(r.hit)} · {RULE[b.rule as Rule].toLowerCase()}
    </span>
  ) : (
    <span className="tag ok">
      <i />
      Stays under · {fmt(Math.round(r.b - r.full))} h spare
    </span>
  )
  return (
    <div className={cx('lane', flash && 'flash')}>
      <div className="gn">
        <span className="gdot" style={{ background: g.col }} />
        <span>
          <b>{g.n}</b>
          <small>
            {g.lead} ·{' '}
            <button type="button" className="edl" aria-label={`Edit the ${g.n} budget`} onClick={onEdit}>
              Edit
            </button>
          </small>
        </span>
      </div>
      <div className="trk" aria-hidden>
        <span className="bg" />
        <span className="used" style={{ background: g.col, width: usedW + '%', borderRadius: hW <= usedW + 0.1 ? '6px' : '6px 0 0 6px' }} />
        <span className="proj striped" style={{ backgroundColor: g.col, left: usedW + '%', width: Math.max(0, Math.min(hW, bW) - usedW) + '%' }} />
        <span className="over" style={{ left: bW + '%', width: Math.max(0, hW - bW) + '%' }} />
        <span className="alert" style={{ display: al ? undefined : 'none', left: pct((r.b * al) / 100) + '%' }} />
        <span className="cap" data-l={fmt(r.b) + ' h'} style={{ left: bW + '%' }} />
        <span className={cx('stop', r.stopped && day >= (r.hit ?? Infinity) && 'on')} style={{ left: bW + '%' }}>
          <svg width="9" height="9" viewBox="0 0 16 16" fill="currentColor">
            <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
          </svg>
        </span>
      </div>
      <div className="st">
        <span>
          <b className="hh">{fmt(Math.round(r.h))} h</b> <span className="ofb">of {fmt(r.b) + ' · ' + Math.round((r.h / r.b) * 100) + '%'}</span>
        </span>
        <span className="what">
          {what}
        </span>
      </div>
    </div>
  )
}

