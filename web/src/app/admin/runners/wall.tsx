// "What crosses your wall": the page's special moment. One real task is
// replayed step by step across a map of GitHub, the company network and the
// outside, and two ledgers fill with what stayed inside and what left.
// A replay only: nothing is sent anywhere.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { Seg } from '@/app/ui-kit/controls'
import { route } from '@/app/org/routes'
import { NAME } from '@/lib/brand'
import { size, traceSteps, type Entry, type Mode, type NodeId, type WireId } from './runners.data'

const IN_ICON = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#3fae84" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const OUT_ICON = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--warn)" strokeWidth="1.8" aria-hidden>
    <path d="M9.5 3H13v3.5M13 3L7.5 8.5" />
  </svg>
)
const IDLE = 'Press Trace the task to replay it. Nothing is sent anywhere.'

interface Shot {
  cls: 'go' | 'back'
  n: number
}

export function Wall({ empty, loading }: { empty: boolean; loading: boolean }) {
  const [mode, setMode] = useState<Mode>('out')
  const [tracing, setTracing] = useState(false)
  const [on, setOn] = useState<NodeId[]>([])
  const [step, setStep] = useState(IDLE)
  const [wires, setWires] = useState<Partial<Record<WireId, Shot>>>({})
  const [ins, setIns] = useState<Entry[] | null>(null)
  const [outs, setOuts] = useState<Entry[] | null>(null)
  const [done, setDone] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const reset = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setTracing(false)
    setOn([])
    setStep(IDLE)
    setWires({})
    setIns(null)
    setOuts(null)
    setDone(false)
  }
  // A new preview state starts the wall over, as the design's setState does.
  useEffect(() => {
    reset()
    return () => timers.current.forEach(clearTimeout)
  }, [empty, loading])

  const pickMode = (m: Mode) => {
    if (tracing) return
    setMode(m)
    reset()
  }

  const trace = () => {
    reset()
    setTracing(true)
    setIns([])
    setOuts([])
    const S = traceSteps(mode)
    const gap = reducedMotion() ? 30 : 1250
    S.forEach((s, i) =>
      timers.current.push(
        setTimeout(() => {
          setOn(s.n)
          setStep(`${i + 1}/${S.length}  ${s.t}`)
          if (s.w) setWires((w) => ({ ...w, [s.w!]: { cls: s.d ?? 'go', n: (w[s.w!]?.n ?? 0) + 1 } }))
          if (s.in) setIns((l) => [...(l ?? []), s.in!])
          if (s.out) setOuts((l) => [...(l ?? []), s.out!])
          if (i === S.length - 1)
            timers.current.push(
              setTimeout(() => {
                setOn([])
                setTracing(false)
                setStep('Done. Pull request #412 opened by Meera.')
                setDone(true)
              }, gap),
            )
        }, i * gap),
      ),
    )
  }

  const node = (id: NodeId, extra?: string) => cx('node', extra, on.includes(id) && 'on')
  const wire = (id: WireId, v: boolean, extra: string, label: string) => {
    const w = wires[id]
    return (
      <div className={cx('wire', v && 'v', extra, w?.cls)}>
        <i key={w?.n ?? 0} />
        <small>{label}</small>
      </div>
    )
  }
  const opDim = mode === 'in' ? { opacity: '.45' } : undefined
  const mdDim = mode === 'in' ? undefined : { opacity: '.45' }

  return (
    <section className="card wall" aria-labelledby="hWall">
      <div className="whead">
        <div className="tx">
          <h2 id="hWall">What crosses your wall</h2>
          <p>
            {empty ? (
              'This is what a task looks like once a company runner is connected. Today every sandbox runs on our cloud, in Mumbai; replay it to see the difference.'
            ) : (
              <>
                Follow one real task, <b style={{ fontWeight: 500 }}>Hindi language menu</b> in <span className="mono">kirana-app</span>, from clone to pull request, and see exactly
                what stayed inside the Kirana Labs network and what left it.
              </>
            )}
          </p>
        </div>
        <div className="wctl">
          <Seg
            label="Where model requests go"
            options={[
              ['out', 'Outside provider'],
              ['in', 'Company endpoint'],
            ]}
            value={mode}
            onChange={pickMode}
          />
          <button type="button" className="btn pri" disabled={tracing || loading} onClick={trace}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <path d="M5 3.5v9l7-4.5z" />
            </svg>
            Trace the task
          </button>
        </div>
      </div>

      <div className="map">
        <div className={node('gh')}>
          <span className="ni">
            <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <circle cx="4" cy="3.5" r="1.6" />
              <circle cx="4" cy="12.5" r="1.6" />
              <circle cx="12" cy="5" r="1.6" />
              <path d="M4 5v6M12 6.6c0 3-4.5 2.2-7.4 4.6" />
            </svg>
          </span>
          <span>
            <b>GitHub</b>
            <small>github.com/kirana-labs</small>
          </span>
        </div>
        {wire('w1', false, 'code', 'code')}
        {wire('w1', true, 'code', 'code, both ways')}
        <div className="inside">
          <span className="lab">
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <rect x="3" y="7" width="10" height="7" rx="2" />
              <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
            </svg>
            {empty ? 'Once connected: your network' : 'Kirana Labs network · AWS ap-south-1'}
          </span>
          <div className={node('sb', 'sbx')}>
            <span className="ni">
              <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <rect x="2" y="2.5" width="12" height="11" rx="2.5" />
                <path d="M5 6.5l2 1.5-2 1.5M8.5 10h2.5" />
              </svg>
            </span>
            <span>
              <b>Sandbox on runner mum-07</b>
              <small>pool mumbai-prod · no network while code runs</small>
            </span>
            <span className="ag">
              <span className="p1">P</span>
              <span className="p2">C</span>
              <span className="p3">T</span>
              <span className="p4">R</span>
            </span>
          </div>
          <div className={node('s3')}>
            <span className="ni">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <ellipse cx="8" cy="4" rx="5" ry="2" />
                <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
              </svg>
            </span>
            <span>
              <b>Your bucket</b>
              <small>kirana-lc-artifacts</small>
            </span>
          </div>
          <div className={node('md')} style={mdDim}>
            <span className="ni">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <rect x="2" y="2.5" width="12" height="4.5" rx="1.4" />
                <rect x="2" y="9" width="12" height="4.5" rx="1.4" />
              </svg>
            </span>
            <span>
              <b>Company endpoint</b>
              <small>{mode === 'in' ? 'inference.kirana.example' : 'not used for this repository'}</small>
            </span>
          </div>
        </div>
        {wire('w2', false, 'cross', 'leaves')}
        {wire('w2', true, 'cross', 'leaves the network')}
        <div className="right">
          <div className={node('lc')}>
            <span className="ni">
              <span className="mark" />
            </span>
            <span>
              <b>{NAME}</b>
              <small>status only, no code</small>
            </span>
          </div>
          <div className={node('op')} style={opDim}>
            <span className="ni">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <circle cx="8" cy="8" r="5.5" />
                <path d="M2.5 8h11M8 2.5c1.6 1.6 2.4 3.4 2.4 5.5S9.6 11.9 8 13.5C6.4 11.9 5.6 10.1 5.6 8S6.4 4.1 8 2.5z" />
              </svg>
            </span>
            <span>
              <b>Model provider</b>
              <small>{mode === 'in' ? 'not used for this repository' : 'Anthropic, via company key'}</small>
            </span>
          </div>
        </div>
      </div>

      <div className="step" aria-live="polite">
        {step}
      </div>
      <div className="ledger">
        <Ledger dot="#3fae84" title="Stayed inside" items={ins} icon={IN_ICON} done={done} />
        <Ledger dot="var(--warn)" title="Left the network" items={outs} icon={OUT_ICON} done={done} />
      </div>
      {done && (
        <div className="verdict">
          <span className="big">0 B</span>
          <span className="sp">
            of code reached {NAME}.{' '}
            {mode === 'in' ? (
              <>
                Model requests stayed on your endpoint too, so <b style={{ fontWeight: 500 }}>no code left the Kirana Labs network at all</b>.
              </>
            ) : (
              <>
                The only code that left went to Anthropic in model requests, through your company key. Pin <span className="mono">kirana-app</span> to your endpoint to keep that
                inside too.
              </>
            )}
          </span>
          {mode === 'out' && (
            <Link className="btn sm" to={route('/admin/providers')}>
              Model providers
            </Link>
          )}
        </div>
      )}
    </section>
  )
}

function Ledger({ dot, title, items, icon, done }: { dot: string; title: string; items: Entry[] | null; icon: ReactNode; done: boolean }) {
  const total = (items ?? []).reduce((a, e) => a + e[2], 0)
  return (
    <div className="lcol">
      <h3>
        <i style={{ background: dot }} />
        {title}
        <span className="sp" />
        <b>{size(total)}</b>
      </h3>
      <ul>
        {items === null ? (
          <li className="none" style={{ display: 'block' }}>
            Waiting for the trace.
          </li>
        ) : items.length === 0 && done ? (
          <li className="none" style={{ display: 'block' }}>
            Nothing else.
          </li>
        ) : (
          items.map(([a, b, n, label]) => (
            <li key={a}>
              {icon}
              <span>
                {a}
                <small>{b}</small>
              </span>
              <span className="sz">{label || size(n)}</span>
            </li>
          ))
        )}
      </ul>
    </div>
  )
}
