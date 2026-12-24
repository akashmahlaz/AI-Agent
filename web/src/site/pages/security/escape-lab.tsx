import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ATTEMPTS, type Attempt, type LogLine, type Target } from './security.data'

type Entry = LogLine | { k: 'why'; head: string; text: string }

const INTRO: Entry[] = [
  { k: 'dim', t: "# You're an agent inside task T-48213." },
  { k: 'dim', t: '# Choose an action above.' },
]

const icon = (d: ReactNode) => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
    {d}
  </svg>
)
const lock = (
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="3" y="7" width="10" height="7" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
  </svg>
)

/** Replays a CSS animation on an element by taking its class off and back on. */
function replay(el: HTMLElement | null, cls: string) {
  if (!el) return
  el.classList.remove(cls)
  void el.offsetWidth
  el.classList.add(cls)
}

/** "Go on, try to get out": a diagram of the sandbox and a terminal inside it. */
export function EscapeLab() {
  const [log, setLog] = useState<Entry[]>(INTRO)
  const [tried, setTried] = useState<Set<Attempt['id']>>(new Set())
  const [pressed, setPressed] = useState<Attempt['id'] | null>(null)
  const [hits, setHits] = useState<Set<Target>>(new Set())
  const [probe, setProbe] = useState({ dx: '0px', dy: '0px' })
  const busy = useRef(false)
  const alive = useRef(true)
  const wsRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLSpanElement>(null)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // Keep the newest line in view.
  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  async function attempt(a: Attempt) {
    if (busy.current) return
    busy.current = true
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const next = new Set(tried).add(a.id)
    setPressed(a.id)
    setHits(new Set(a.hit))
    if (tried.size === 0) setLog([])
    setTried(next)
    setProbe({ dx: a.dx, dy: a.dy })
    if (!reduce) requestAnimationFrame(() => replay(probeRef.current, 'go'))
    for (const line of a.lines) {
      setLog((l) => [...l, line])
      if (line.k === 'no' && !reduce) replay(wsRef.current, 'shake')
      await new Promise((r) => setTimeout(r, reduce ? 0 : 380))
      if (!alive.current) return
    }
    setLog((l) => [
      ...l,
      { k: 'why', head: a.why.head, text: a.why.text },
      ...(next.size === ATTEMPTS.length ? [{ k: 'dim' as const, t: '# 5 attempts, 0 escapes. That is the point.' }] : []),
    ])
    busy.current = false
  }

  const hit = (t: Target) => (hits.has(t) ? ' hit' : '')

  return (
    <div className="lab">
      <div className="paint p3 world" aria-label="Diagram of the isolation model">
        <div className="ext">
          <div className={'n' + hit('github')}>
            <i>
              {icon(
                <>
                  <circle cx="4" cy="3.5" r="1.6" />
                  <circle cx="4" cy="12.5" r="1.6" />
                  <circle cx="12" cy="8" r="1.6" />
                  <path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" />
                </>,
              )}
            </i>
            <div>
              <b>Your GitHub</b>
              <small>Reached only by our server</small>
            </div>
          </div>
          <div className={'n' + hit('model')}>
            <i>
              {icon(
                <>
                  <circle cx="8" cy="8" r="5.5" />
                  <path d="M5.5 8h5M8 5.5v5" />
                </>,
              )}
            </i>
            <div>
              <b>Model providers</b>
              <small>Called with your key, from outside</small>
            </div>
          </div>
          <div className={'n' + hit('net')}>
            <i>
              {icon(
                <>
                  <circle cx="8" cy="8" r="5.5" />
                  <path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11" />
                </>,
              )}
            </i>
            <div>
              <b>The internet</b>
              <small>Not reachable from a task</small>
            </div>
          </div>
        </div>
        <div className="wires" aria-hidden="true">
          <span>
            <em>token stays here</em>
          </span>
          <span>
            <em>your key, used here</em>
          </span>
          <span className="blocked" />
        </div>
        <div className="plane">
          <div className="hd">
            <b>Our server</b>
            <div className="vaults">
              <span className={'vault' + hit('token')}>{lock}GitHub token · 1 h</span>
              <span className={'vault' + hit('key')}>{lock}Model keys</span>
              <span className={'vault' + hit('push')}>Push and PR</span>
            </div>
          </div>
          <div className="ws dark-window" ref={wsRef}>
            <div className="top">
              <b>Sandbox · T-48213</b>
              <span className="seal">
                <i />
                sealed · no network
              </span>
            </div>
            <div className="inner">
              <div className="files">
                kirana-app/
                <br />
                <span>├</span> src/checkout/
                <br />
                <span>├</span> tests/
                <br />
                <span>├</span> package.json
                <br />
                <span>└</span> README.md
              </div>
              <div className="crew">
                <div>
                  <span className="agent a-plan">P</span>Planner
                </div>
                <div>
                  <span className="agent a-code">C</span>Coder
                </div>
                <div>
                  <span className="agent a-test">T</span>Tester
                </div>
                <div>
                  <span className="agent a-review">R</span>Reviewer
                </div>
              </div>
            </div>
            <span className="probe" ref={probeRef} aria-hidden="true" style={{ '--dx': probe.dx, '--dy': probe.dy } as React.CSSProperties} />
          </div>
          <div className="egress">
            <span>↓ Your branch cloned in, at the start</span>
            <span>↑ Commits out, pushed by the server</span>
          </div>
        </div>
        <div className="wires" aria-hidden="true" style={{ gridTemplateColumns: '1fr' }}>
          <span className="blocked">
            <em>other tasks and customers</em>
          </span>
        </div>
        <div className="ext" style={{ gridTemplateColumns: '1fr' }}>
          <div className={'n' + hit('other')}>
            <i>
              {icon(
                <>
                  <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
                  <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
                  <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
                  <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
                </>,
              )}
            </i>
            <div>
              <b>Every other task</b>
              <small>Not mounted in this sandbox</small>
            </div>
          </div>
        </div>
      </div>

      <div className="dark-window term">
        <div className="bar">
          <div className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <b>Inside the sandbox</b>
        </div>
        <div className="tries" role="group" aria-label="Try to break out">
          {ATTEMPTS.map((a) => (
            <button key={a.id} type="button" aria-pressed={pressed === null ? undefined : pressed === a.id} onClick={() => attempt(a)}>
              {a.label}
            </button>
          ))}
        </div>
        <div className="log" ref={logRef} aria-live="polite">
          {log.map((e, i) =>
            e.k === 'why' ? (
              <div key={i} className="why">
                <b>{e.head}</b> {e.text}
              </div>
            ) : (
              <div key={i} className={e.k}>
                {e.t}
              </div>
            ),
          )}
        </div>
        <div className="score">
          <span>
            Attempts <b>{tried.size}</b> / {ATTEMPTS.length}
          </span>
          <span>
            Escapes <b>0</b>
          </span>
        </div>
      </div>
    </div>
  )
}
