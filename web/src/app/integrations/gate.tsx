import { Logo } from '@/components/logo'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { CLOCK0, GATE_IDLE, GATE_TOOLS, INT, REQ, SEED_LOG, type LogLine } from './integrations.data'
import { CHECK, CROSS13, Gl } from './glyphs'

// The page's special moment: every request an agent makes travels from the
// offline sandbox to the gate, which allows it on to the tool or sends it
// back, and the gate's log fills in below. Slowed down so you can follow it.

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))
const byId = (id: string) => INT.find((x) => x.id === id)

/** A request as the gate plays it. */
export type GateReq = (typeof REQ)[number]

/**
 * `script` and `seed`: the workspace's own requests (newest first) and log,
 * once the server has some; the design's script plays until then. `on`: the
 * tools that are connected (all of them in the design).
 */
export function Gate({ script, seed, on }: { script?: GateReq[]; seed?: LogLine[]; on?: Set<string> } = {}) {
  const [playing, setPlaying] = useState(() => !reducedMotion())
  // Outside development only the workspace's own requests are replayed; with none, the gate waits.
  const scriptRef = useRef<GateReq[]>(script?.length ? script : import.meta.env.DEV ? REQ : [])
  const real = !!script?.length || !import.meta.env.DEV
  useEffect(() => {
    if (script?.length) scriptRef.current = script
  }, [script])
  const [pill, setPill] = useState<{ who: string; txt: string; no: boolean }>({ who: '', txt: '', no: false })
  const [verdict, setVerdict] = useState<{ v: '' | 'ok' | 'no'; text: string }>({ v: '', text: GATE_IDLE })
  const [hit, setHit] = useState<string | null>(null)
  const [log, setLog] = useState<LogLine[]>(seed?.length ? seed : import.meta.env.DEV ? SEED_LOG : [])
  useEffect(() => {
    if (seed?.length) setLog(seed.slice(0, 4))
  }, [seed])
  const realRef = useRef(real)
  realRef.current = real
  const playRef = useRef(playing)
  const resume = useRef<(() => void) | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const sbx = useRef<HTMLDivElement>(null)
  const gate = useRef<HTMLDivElement>(null)
  const tools = useRef<Record<string, HTMLDivElement | null>>({})

  useEffect(() => {
    playRef.current = playing
    if (playing && resume.current) {
      resume.current()
      resume.current = null
    }
  }, [playing])

  useEffect(() => {
    let alive = true
    let gi = 0
    let clock = CLOCK0
    const hold = () => (playRef.current ? Promise.resolve() : new Promise<void>((r) => (resume.current = r)))
    const pos = (el: HTMLElement, above?: boolean) => {
      const s = stage.current!.getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return { x: r.left - s.left + r.width / 2, y: above ? r.top - s.top - 8 : r.top - s.top + r.height / 2 }
    }
    const place = (p: { x: number; y: number }, lift?: boolean) => {
      if (pillRef.current) pillRef.current.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, ${lift ? '-100%' : '-50%'})`
    }
    const opacity = (o: number) => {
      if (pillRef.current) pillRef.current.style.opacity = String(o)
    }
    const loop = async () => {
      await wait(500)
      while (alive) {
        await hold()
        if (!alive) return
        const S = scriptRef.current
        if (!S.length) {
          await wait(2000)
          continue
        }
        const q = S[gi++ % S.length]!
        const p = pillRef.current
        if (!p || !sbx.current || !gate.current) return
        setPill({ who: `${NAME} → ${byId(q.to)?.n ?? q.to}`, txt: q.txt, no: false })
        p.style.transition = 'none'
        place(pos(sbx.current, true), true)
        void p.offsetWidth
        p.style.transition = ''
        opacity(1)
        await wait(700)
        if (!alive) return
        place(pos(gate.current, true), true)
        await wait(1000)
        if (!alive) return
        setVerdict({ v: q.ok ? 'ok' : 'no', text: q.why })
        if (!q.ok) setPill((x) => ({ ...x, no: true }))
        await wait(1100)
        if (!alive) return
        const tool = tools.current[q.to]
        if (q.ok && tool) {
          place(pos(tool))
          await wait(650)
          opacity(0)
          setHit(q.to)
        } else {
          place(pos(sbx.current, true), true)
          await wait(800)
          opacity(0)
        }
        if (!alive) return
        // A replay of real requests leaves the real log as it is.
        if (!realRef.current) {
          clock += 1 + (gi % 3)
          const ts = `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`
          setLog((l) => [{ ts, ok: q.ok, text: q.log, key: gi }, ...l].slice(0, 4))
        }
        await wait(900)
        if (!alive) return
        setVerdict({ v: '', text: GATE_IDLE })
        setHit(null)
        await wait(500)
      }
    }
    void loop()
    return () => {
      alive = false
      resume.current?.()
    }
  }, [])

  return (
    <section className="card gate" aria-labelledby="ig-gTitle">
      <div className="gh2">
        <div className="rl">
          <b id="ig-gTitle">Every request passes one gate</b>
          <small>{real && !log.length ? 'Requests show here as the agent makes them.' : 'Real requests, slowed down so you can follow them.'}</small>
        </div>
        <span className="sp" />
        <button type="button" className="btn sm" aria-pressed={playing} onClick={() => setPlaying((p) => !p)}>
          {playing ? (
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <rect x="4" y="3" width="3" height="10" rx="1" />
              <rect x="9" y="3" width="3" height="10" rx="1" />
            </svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <path d="M4.5 2.8v10.4L13 8z" />
            </svg>
          )}
          <span>{playing ? 'Pause' : 'Play'}</span>
        </button>
        <Link className="btn sm" to={route('/admin/audit')}>
          Audit log
        </Link>
      </div>
      <div className="stage" ref={stage}>
        <div className="node sbx" ref={sbx}>
          <b>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <rect x="3" y="7" width="10" height="7" rx="1.6" />
              <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
            </svg>
            Task sandbox
          </b>
          <small>{real ? 'Offline. Every task runs in its own' : 'Offline. “Add UPI payments at checkout” · kirana-app'}</small>
          <span className="ags">
            <Logo size={20} />
          </span>
        </div>
        <div className="track" />
        <div className={cx('node gt', verdict.v)} ref={gate}>
          <span className="shield">
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
            </svg>
          </span>
          <b style={{ justifyContent: 'center' }}>
            <span>{NAME}</span>
          </b>
          <span className="verdict">{verdict.text}</span>
        </div>
        <div className="track" />
        <div className="tools2">
          {GATE_TOOLS.map((id) => {
            const x = byId(id)!
            return (
              <div
                key={id}
                className={cx('tn', hit === id && 'hit')}
                ref={(el) => {
                  tools.current[id] = el
                }}
              >
                <Gl id={x.gl} size={15} />
                {x.n}
                <small>{!on || on.has(id) ? 'Connected' : 'Not connected'}</small>
              </div>
            )
          })}
        </div>
        <div className={cx('pill', pill.no && 'no')} ref={pillRef} aria-hidden>
          <span className="who">{pill.who}</span>
          {pill.txt}
        </div>
      </div>
      <div className="glog" aria-live="polite">
        {!log.length && (
          <div className="none">
            <span>No requests yet. Each one the agents make to a tool shows up here, allowed or refused.</span>
          </div>
        )}
        {log.map((r) => (
          <div key={r.key}>
            <span className="ts">{r.ts}</span>
            <span className={'ic ' + (r.ok ? 'ok' : 'no')}>{r.ok ? CHECK : CROSS13}</span>
            <span>{r.text}</span>
            <span className={'v ' + (r.ok ? 'ok' : 'no')}>{r.ok ? 'Allowed' : 'Refused'}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
