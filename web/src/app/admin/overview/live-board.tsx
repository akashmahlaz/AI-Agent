// The overview's special moment: every task running in Kirana Labs, one box
// per sealed sandbox, in a lane per group, with a live ticker underneath.
import { Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { cx } from '@/app/ui-kit/cx'
import { fmt, G, GROUPS, groupHours } from '@/app/org/data'
import { route } from '@/app/org/routes'
import type { LiveTask, Tick, useLiveBoard } from './use-live-board'
import type { View } from './overview-page'

const HOURS = Object.fromEntries(GROUPS.map((g) => [g.id, groupHours(g.id)]))
const MAX_H = Math.max(...Object.values(HOURS))

const Lock = ({ s = 11, w = 1.8 }: { s?: number; w?: number }) => (
  <svg className="lk" width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={w} aria-hidden>
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

const Warn = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <path d="M8 2l6.5 11.5h-13z" />
    <path d="M8 6.5v3M8 11.6v.1" />
  </svg>
)

function TickText({ msg }: { msg: Tick }) {
  return msg.map((p, i) => (typeof p === 'string' ? p : 'b' in p ? <b key={i}>{p.b}</b> : <span key={i} className="mono">{p.mono}</span>))
}

type Board = ReturnType<typeof useLiveBoard>

export function LiveBoard({ view, board, run, onRetry }: { view: View; board: Board; run: number; onRetry: () => void }) {
  const [tip, setTip] = useState<{ k: LiveTask; rect: DOMRect } | null>(null)
  const [tipOn, setTipOn] = useState(false)
  const byId = new Map(board.tasks.map((k) => [k.id, k]))
  const over = (e: MouseEvent) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.box')
    if (!b) return
    const k = byId.get(Number(b.dataset.id))
    if (!k) return
    setTip({ k, rect: b.getBoundingClientRect() })
    setTipOn(true)
  }
  const out = (e: MouseEvent) => {
    const to = e.relatedTarget as Element | null
    if (!to?.closest?.('.box')) setTipOn(false)
  }
  return (
    <div className="blk mt">
      <div className="card live" aria-labelledby="liveH">
        <div className="lhead">
          <div className="big" id="liveH">
            <span className="spin" aria-hidden />
            <span>
              <span className="num">{run}</span> tasks running in <span className="num">{run}</span> private sandboxes
            </span>
          </div>
          <p>Each task gets its own sealed sandbox with no network. Work leaves only when a person opens the pull request.</p>
          <div className="legend" aria-hidden>
            <span>
              <svg width="16" height="12" viewBox="0 0 16 12">
                <rect x=".5" y=".5" width="15" height="11" rx="3" fill="none" stroke="currentColor" />
              </svg>
              Working
            </span>
            <span>
              <svg width="12" height="12" viewBox="0 0 12 12">
                <rect width="12" height="12" rx="3" fill="var(--addbg)" />
                <path d="M3.5 6.2l1.8 1.8L8.6 4.3" stroke="var(--add)" strokeWidth="1.5" fill="none" />
              </svg>
              Ready for review
            </span>
            <span>
              <Lock s={12} w={1.6} />
              No network
            </span>
          </div>
        </div>
        <div className={cx('lanes', view === 'loading' && 'sk')} aria-live="off" onMouseOver={over} onMouseOut={out}>
          {view === 'loading' && <div style={{ height: 330 }} />}
          {view === 'empty' && (
            <div className="emptylive">
              <div className="ghost" aria-hidden>
                <i />
                <i />
                <i />
              </div>
              <b>No tasks running yet</b>
              <small>When your team hands work to the agents, every task appears here in its own sealed sandbox, grouped by team.</small>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <Link className="btn pri" to={route('/admin/members')} search={{ invite: 1 } as never}>
                  Invite your team
                </Link>
                <Link className="btn" to="/chat">
                  Start a task
                </Link>
              </div>
            </div>
          )}
          {view === 'error' && <FeedError onRetry={onRetry} />}
          {view === 'filled' && GROUPS.map((g) => <Lane key={g.id} g={g.id} ids={board.lanes[g.id]} byId={byId} />)}
        </div>
        <div className="ticker">
          <span className="pz">
            <span className="dotg" style={{ margin: 0 }} />
            Live
          </span>
          <span key={board.tick.n} className={cx('tw', board.tick.n > 0 && 'in')} aria-live="polite">
            <TickText msg={board.tick.msg} />
          </span>
          <button type="button" className="btn sm ghost" aria-pressed={board.paused} onClick={() => board.setPaused((p) => !p)}>
            {board.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      </div>
      <SandboxTip tip={tip} on={tipOn && view === 'filled'} />
    </div>
  )
}

function FeedError({ onRetry }: { onRetry: () => void }) {
  const [retrying, setRetrying] = useState(false)
  useEffect(() => {
    if (!retrying) return
    const t = setTimeout(onRetry, 900)
    return () => clearTimeout(t)
  }, [retrying, onRetry])
  return (
    <div style={{ padding: 8 }}>
      <div className="errbox">
        <Warn />
        <span>We couldn't reach the live task feed. Tasks keep running; this view is just out of date.</span>
        <span className="sp" />
        <button type="button" className="btn sm" onClick={() => setRetrying(true)}>
          {retrying ? (
            <>
              <span className="spin" />
              Connecting
            </>
          ) : (
            'Try again'
          )}
        </button>
      </div>
    </div>
  )
}

function Lane({ g, ids, byId }: { g: LiveTask['g']; ids: number[]; byId: Map<number, LiveTask> }) {
  const group = G[g]
  const ks = ids.map((id) => byId.get(id)).filter((k): k is LiveTask => !!k)
  const r = ks.filter((k) => k.st === 'run').length
  const d = ks.filter((k) => k.st === 'ready').length
  const h = HOURS[g]!
  return (
    <div className="lane">
      <div className="gn">
        <span className="gdot" style={{ background: group.c }} />
        <span>
          <b>{group.n}</b>
          <small className="lc">
            {r} running{d ? ` · ${d} ready` : ''}
          </small>
        </span>
      </div>
      <div className="track">
        {ks.map((k) => (
          <Box key={k.id} k={k} />
        ))}
      </div>
      <div className="hrs">
        <span>
          <b>{fmt(h)} h</b> this month
        </span>
        <span className="bar">
          <i style={{ width: (h / MAX_H) * 100 + '%', background: group.c }} />
        </span>
      </div>
    </div>
  )
}

function Box({ k }: { k: LiveTask }) {
  const ready = k.st === 'ready'
  const firstName = k.by.split(' ')[0]
  return (
    <Link
      className={cx('box', ready && 'ready', k.phase)}
      {...(ready ? { to: '/review/$id' as const, params: { id: 'sample' } } : { to: '/chat' as const })}
      data-id={k.id}
      aria-label={`${k.t}, ${k.r}, ${ready ? 'ready for review' : 'running'}, started by ${k.by}`}
    >
      <span className="bt">{k.t}</span>
      <span className="bs">
        {k.r} · {firstName}
      </span>
      <span className="ag">
        <Lock />
        <span className="dots">
          {[1, 2, 3, 4].map((i) => (
            <i key={i} className={cx(`d${i}`, (i === k.busy + 1 || i === ((k.busy + 2) % 4) + 1) && 'on')} />
          ))}
        </span>
      </span>
      <svg className="tick" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
    </Link>
  )
}

/** The card that follows the pointer over a sandbox. Fixed to the window, so it lives in the body layer. */
function SandboxTip({ tip, on }: { tip: { k: LiveTask; rect: DOMRect } | null; on: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!tip || !el) return
    const r = tip.rect
    setPos({
      left: Math.min(innerWidth - 262, Math.max(12, r.left)),
      top: r.bottom + 8 + 180 > innerHeight ? r.top - 8 - el.offsetHeight : r.bottom + 8,
    })
  }, [tip])
  const k = tip?.k
  return (
    <KitLayer>
      <div ref={ref} className={cx('org-tip', on && 'on')} role="tooltip" style={pos}>
        {k && (
          <>
            <b>{k.t}</b>
            <span style={{ color: `var(--${k.st === 'ready' ? 'add' : 'soft'})` }}>{k.st === 'ready' ? 'Ready for review' : `Working · ${k.m || 1} min`}</span>
            <div className="k">
              <span>Repository</span>
              <span className="mono" style={{ fontSize: '11.5px' }}>
                {k.r}
              </span>
              <span>Started by</span>
              <span>{k.by}</span>
              <span>Group</span>
              <span>{G[k.g].n}</span>
              <span>Agents</span>
              <span>Planner, Coder, Tester, Reviewer</span>
            </div>
            <div className="lockline">
              <Lock />
              Sealed sandbox · no network · wiped after the PR
            </div>
          </>
        )}
      </div>
    </KitLayer>
  )
}
