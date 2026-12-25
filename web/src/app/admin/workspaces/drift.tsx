// The drift map, this page's special moment. One line per workspace is the
// company baseline; each of the ten rules sits on it as a dot. A rule the
// workspace loosened lifts above the line, a stricter one drops below. On
// load the dots rise from the line one after another; a dot brought back to
// the baseline lands on it with a small bounce.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { Lock, Svg, Square, Warn } from './bits'
import { DriftText } from './list'
import { looser, MODES, plain, RULES, type Mode, type RuleKey, type Workspace, type WsId } from './workspaces.data'

const tickId = (ws: WsId, k: RuleKey) => ws + ':' + k

export interface DriftProps {
  /** The workspaces as they are now (the dots). */
  wss: Workspace[]
  /** The same, a moment behind (the words), so a dot lands before the counts change. */
  lag: Workspace[]
  modes: Record<RuleKey, Mode>
  /** Changes each time the dots should rise again from the line. 0: no rise. */
  rise: number
  /** Dots just brought back to the baseline. */
  landed: Set<string>
  scroller: HTMLElement | null
  onFix: (ws: WsId, k: RuleKey) => void
  onAllBack: () => void
}

export function DriftMap({ wss, lag, modes, rise, landed, scroller, onFix, onAllBack }: DriftProps) {
  const L = looser(lag)
  const cols = useRef<HTMLDivElement>(null)
  const [small, setSmall] = useState(false)
  useEffect(() => {
    const el = cols.current
    if (!el) return
    const ro = new ResizeObserver(() => setSmall(el.offsetWidth < 520))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The rise: every drifted dot starts flat on the line and lifts in turn.
  const drifted = (list: Workspace[]) => list.flatMap((w) => RULES.filter((r) => w.d[r.k]).map((r) => tickId(w.id, r.k)))
  const [flat, setFlat] = useState<Set<string>>(() => new Set(rise ? drifted(wss) : []))
  const wssRef = useRef(wss)
  wssRef.current = wss
  useLayoutEffect(() => {
    if (!rise) return setFlat(new Set())
    const ids = drifted(wssRef.current)
    setFlat(new Set(ids))
    const rm = reducedMotion()
    const timers = ids.map((id, i) =>
      setTimeout(() => setFlat((f) => {
        const n = new Set(f)
        n.delete(id)
        return n
      }), rm ? 0 : 500 + i * 160),
    )
    return () => timers.forEach(clearTimeout)
  }, [rise])

  // The popover for one dot.
  const [pop, setPop] = useState<{ ws: WsId; k: RuleKey; el: HTMLElement } | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!pop || !popRef.current) return setPos(null)
    const b = pop.el.getBoundingClientRect()
    const W = 300
    const ph = popRef.current.offsetHeight
    setPos({
      left: Math.max(12, Math.min(innerWidth - W - 12, b.left + b.width / 2 - W / 2)),
      top: b.bottom + 10 + ph > innerHeight - 70 ? b.top - ph - 10 : b.bottom + 10,
    })
    popRef.current.querySelector<HTMLButtonElement>('.pri')?.focus()
  }, [pop])
  useEffect(() => {
    if (!pop) return
    const close = () => setPop(null)
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Element
      if (popRef.current?.contains(t) || t.closest?.('.pg-ws .tick')) return
      close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('click', onDoc)
    addEventListener('keydown', onKey)
    scroller?.addEventListener('scroll', close, { passive: true })
    return () => {
      document.removeEventListener('click', onDoc)
      removeEventListener('keydown', onKey)
      scroller?.removeEventListener('scroll', close)
    }
  }, [pop, scroller])

  const pw = pop && wss.find((w) => w.id === pop.ws)
  const pr = pop && RULES.find((r) => r.k === pop.k)
  const px = pw && pr ? pw.d[pr.k] : undefined

  return (
    <div className="card dmap">
      <div className="dhead">
        <div className="tx">
          <b>{L ? `${L} ${L > 1 ? 'rules have' : 'rule has'} drifted from the company baseline` : 'Every workspace is on the company baseline'}</b>
          <p>The line is the company baseline. Every rule a workspace follows sits on it. A rule that a workspace has loosened lifts above the line; a rule it has made stricter sits below. Click a dot to see why.</p>
        </div>
        <DriftKey />
      </div>
      <div className="grid10 dcols" ref={cols}>
        <span>Workspace</span>
        {RULES.map((r, i) => (
          <span key={r.k} title={r.short}>
            {modes[r.k] === 'locked' && <Lock size={10} sw={1.8} className="lk" />}
            <span className="tl">{r.short}</span>
            <span className="nb" style={small ? undefined : { display: 'none' }}>
              {i + 1}
            </span>
          </span>
        ))}
      </div>
      <div>
        {wss.map((w, wi) => (
          <div key={w.id} className="grid10 drow">
            <span className="line" aria-hidden />
            <span className="wn">
              <Square w={w} />
              <span>
                <b>{w.n}</b>
                <small>
                  <DriftText w={lag[wi] ?? w} />
                </small>
              </span>
            </span>
            {RULES.map((r) => {
              const x = w.d[r.k]
              const id = tickId(w.id, r.k)
              return (
                <span key={r.k} className="cell">
                  <button
                    type="button"
                    className={cx('tick', x?.dir, x && flat.has(id) && 'flat', !x && landed.has(id) && 'land')}
                    aria-label={`${w.n}, ${r.short}: ${x ? (x.dir === 'up' ? 'looser than baseline' : x.dir === 'down' ? 'stricter' : 'changed') : 'on baseline'}`}
                    onClick={(e) => {
                      const el = e.currentTarget
                      setPop((p) => (p && p.el === el ? null : { ws: w.id, k: r.k, el }))
                    }}
                  >
                    <span className="stem" />
                    <i />
                  </button>
                </span>
              )
            })}
          </div>
        ))}
      </div>
      <div className="dlegend">
        {RULES.map((r, i) => (
          <span key={r.k}>
            <b>{i + 1}</b>
            {r.short}
          </span>
        ))}
      </div>
      <div className="dfoot">
        {L ? (
          <>
            <Warn size={15} style={{ color: 'var(--warn)' }} />
            <span>Looser rules break the company baseline. Bring them back and the workspace's admins get a note saying why.</span>
            <span className="sp" />
            <button className="btn sm" type="button" onClick={onAllBack}>
              Bring all back to baseline
            </button>
          </>
        ) : (
          <>
            <Svg size={15} sw={2} style={{ color: 'var(--add)' }}>
              <path d="M3.5 8.5l3 3 6-7" />
            </Svg>
            <span>Nothing is looser than the company allows. Stricter rules stay; they are each workspace's choice.</span>
          </>
        )}
      </div>
      {pop && pw && pr && (
        <KitLayer>
          <div className="ws-pop on" role="dialog" aria-label="Rule details" ref={popRef} style={pos ?? { visibility: 'hidden' }}>
            <div className="pk">
              {pw.n} · {pr.short} · {MODES[modes[pr.k]]}
            </div>
            {px ? (
              <>
                <b>{px.t}</b>
                <p>{px.p}</p>
                <div className="why">{px.why}</div>
                {px.dir === 'up' && (
                  <div className="pa">
                    <button className="btn sm" type="button" onClick={() => setPop(null)}>
                      Leave it
                    </button>
                    <button
                      className="btn sm pri"
                      type="button"
                      onClick={() => {
                        setPop(null)
                        onFix(pw.id, pr.k)
                      }}
                    >
                      {px.fix}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <b>On the baseline</b>
                <p>{plain(pr.s)}</p>
                <div className="why">{pr.h}</div>
              </>
            )}
          </div>
        </KitLayer>
      )}
    </div>
  )
}

const DriftKey = () => (
  <div className="dkey" aria-hidden>
    <span>
      <i style={{ background: 'var(--warn)' }} />
      Looser than baseline
    </span>
    <span>
      <i style={{ background: 'var(--soft)' }} />
      Changed, allowed
    </span>
    <span>
      <i style={{ background: 'var(--blue)' }} />
      Stricter
    </span>
  </div>
)

/** The map while the account loads. */
export const DriftLoading = () => (
  <div className="card dmap">
    <div className="dhead">
      <div className="tx">
        <b>Drift from the company baseline</b>
        <p>The line is the company baseline. Every rule a workspace follows sits on it. A rule that a workspace has loosened lifts above the line; a rule it has made stricter sits below. Click a dot to see why.</p>
      </div>
      <DriftKey />
    </div>
    <div className="grid10 dcols" />
    <div>
      <div className="sk" style={{ height: 300, margin: '8px 18px 18px' }} />
    </div>
    <div className="dlegend" />
    <div className="dfoot">
      <span className="sk" style={{ width: 260 }}>
        Loading
      </span>
    </div>
  </div>
)
