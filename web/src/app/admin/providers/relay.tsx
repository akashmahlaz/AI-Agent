// "The relay", the page's special moment: the company keys in fallback order,
// each with a pool of the tasks running on it. A drill fails one provider and
// the dots fly to the next provider their group may use.
import type { ReactNode } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { G, fmt, money } from '@/app/org/data'
import { Glyph } from './glyph'
import { FAIL_HOW, FAIL_TEXT, PROVS, TASKS, keyName, type CompanyKey, type FailHow, type RunningTask } from './providers.data'
import type { LogLine, Places } from './use-relay'
import type { Mode } from './providers-page'

const Chevron = ({ d }: { d: string }) => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d={d} />
  </svg>
)

export function Relay(props: {
  mode: Mode
  keys: CompanyKey[]
  pins: string[]
  failed: string[]
  how: FailHow
  at: Places
  inPool: (id: string) => RunningTask[]
  log: LogLine[]
  drilling: boolean
  who: string
  onWho: (id: string) => void
  drillHow: FailHow
  onDrillHow: (h: FailHow) => void
  onRun: () => void
  onEnd: () => void
  onMove: (id: string, dir: -1 | 1) => void
  onAdd: () => void
  showNote: boolean
  dotRef: (i: number) => (el: HTMLElement | null) => void
}) {
  const { mode, keys, pins, failed, how, at, log, drilling, inPool } = props
  const loading = mode === 'loading'
  const waiting = TASKS.filter((t) => at[t.i] === 'wait')
  const trayDots = inPool('wait')
  const dotsIn = (id: string) =>
    inPool(id).map((t) => (
      <span key={t.i} ref={props.dotRef(t.i)} className={cx('dot', t.pin && 'pin')} title={[t.t, t.r, G[t.g]?.n].filter(Boolean).join(' · ')} />
    ))

  return (
    <section className="card relay" aria-labelledby="hRelay">
      <div className="rhead">
        <div className="tx">
          <h2 id="hRelay">The relay</h2>
          <p>
            Tasks start on the first provider. If it fails or runs out of credit, each running task picks up on the next provider its group may use, at its next step. Nobody restarts
            anything.
          </p>
        </div>
        <div className={cx('drill', (loading || !keys.length) && 'hidden')}>
          <select className="sel" aria-label="Which provider fails in the drill" value={props.who} onChange={(e) => props.onWho(e.target.value)}>
            {keys.map((k, i) => (
              <option key={k.id} value={k.id}>
                {i + 1}. {keyName(k)} fails
              </option>
            ))}
          </select>
          <select className="sel" aria-label="How it fails" value={props.drillHow} onChange={(e) => props.onDrillHow(e.target.value as FailHow)}>
            {FAIL_HOW.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <button type="button" className="btn" disabled={drilling || mode === 'error'} onClick={props.onRun}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <path d="M5 3.5v9l7-4.5z" />
            </svg>
            Run a drill
          </button>
        </div>
      </div>

      <div className="lane">
        {loading
          ? [0, 1, 2, 3].map((i) => (
              <Stage key={i} first={i === 0}>
                <div className="st">
                  <span className="sk" style={{ height: 10, width: 70 }} />
                  <span className="sk" style={{ height: 30, width: 150 }} />
                  <span className="sk" style={{ flex: 1, minHeight: 60 }} />
                </div>
              </Stage>
            ))
          : !keys.length
            ? ['Primary', 'Fallback', 'Fallback', 'Fallback'].map((l, i) => (
                <Stage key={i} first={i === 0}>
                  <div className="st ph">
                    <span className="o" style={{ justifyContent: 'center' }}>
                      {i + 1} · {l}
                    </span>
                    <span>{i ? 'Takes over when the one before it fails' : 'Your first key starts here'}</span>
                    {i === 0 && (
                      <button type="button" className="btn sm pri" style={{ marginTop: 4 }} onClick={props.onAdd}>
                        Add a key
                      </button>
                    )}
                  </div>
                </Stage>
              ))
            : keys.map((k, i) => {
                const down = failed.includes(k.id)
                const n = TASKS.filter((t) => at[t.i] === k.id).length
                return (
                  <Stage key={k.id} first={i === 0} hidden>
                    <div className={cx('st', down && 'fail')}>
                      <div className="o">
                        <span>
                          {i + 1} · {i ? 'Fallback' : 'Primary'}
                        </span>
                        <span className="sp" />
                        <button type="button" data-mv="-1" data-id={k.id} aria-label={`Move ${keyName(k)} earlier`} disabled={!i} onClick={() => props.onMove(k.id, -1)}>
                          <Chevron d="M10 3.5L5.5 8l4.5 4.5" />
                        </button>
                        <button type="button" data-mv="1" data-id={k.id} aria-label={`Move ${keyName(k)} later`} disabled={i >= keys.length - 1} onClick={() => props.onMove(k.id, 1)}>
                          <Chevron d="M6 3.5L10.5 8 6 12.5" />
                        </button>
                      </div>
                      <div className="nm">
                        <Glyph p={k.p} />
                        <span>
                          <b>{PROVS[k.p].n}</b>
                          <small>{k.p === 'kh' ? k.label : `${k.label} · ${k.groups.length === 6 ? 'all groups' : k.groups.map((g) => G[g].n).join(', ')}`}</small>
                        </span>
                      </div>
                      <div className="hl">
                        <i />
                        <span className="hs">{down ? FAIL_TEXT[how] : `Answering · ${fmt(k.lat)} ms`}</span>
                      </div>
                      <div className="pool" aria-label={`Tasks running on ${keyName(k)}`}>
                        {dotsIn(k.id)}
                      </div>
                      <div className="ft">
                        <span>
                          {k.p === 'kh'
                            ? pins.length
                              ? `${pins.length} repositories pinned`
                              : 'Nothing pinned'
                            : k.bud
                              ? `${money(k.bud - k.spend)} left this month`
                              : 'No budget'}
                        </span>
                        <b>{n} running</b>
                      </div>
                    </div>
                  </Stage>
                )
              })}
      </div>

      <div className={cx('tray', (loading || (!waiting.length && !trayDots.length)) && 'hidden')}>
        <div className="pool">
          {trayDots.map((t) => (
            <span key={t.i} ref={props.dotRef(t.i)} className={cx('dot', t.pin && 'pin')} title={[t.t, t.r, G[t.g]?.n].filter(Boolean).join(' · ')} />
          ))}
        </div>
        <span>
          {waiting.length > 0 && (
            <>
              <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{waiting.length} waiting.</b>{' '}
              {waiting.every((t) => t.pin)
                ? 'Pinned to your endpoint, so they never fall back outside. They resume when it answers.'
                : 'No healthy provider is open to their group. They resume as soon as one is.'}
            </>
          )}
        </span>
      </div>

      <div className="dlog" aria-live="polite">
        {log.map((l) => (
          <div key={l.id}>
            <time>{l.time}</time>
            <span className={l.cls}>{l.text}</span>
          </div>
        ))}
      </div>

      <div className="rfoot">
        <span className="lg">
          <span className="dot" aria-hidden />A running task
        </span>
        <span className="lg">
          <span className="dot pin" aria-hidden />
          Pinned to your endpoint
        </span>
        <span className="sp" />
        <span className={cx(!props.showNote && 'hidden')}>A drill moves nothing real. It replays what the relay would do with the tasks running now.</span>
        <button type="button" className={cx('btn sm', !drilling && 'hidden')} onClick={props.onEnd}>
          End drill
        </button>
      </div>
    </section>
  )
}

/** One stage of the lane, with the dashed link before it (but the first). */
function Stage({ first, hidden, children }: { first: boolean; hidden?: boolean; children: ReactNode }) {
  return (
    <>
      {!first && (
        <div className="link" aria-hidden={hidden || undefined}>
          <i />
        </div>
      )}
      {children}
    </>
  )
}
