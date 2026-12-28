import { Logo } from '@/components/logo'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { CAUGHT, LOOP } from './second-reader.data'

/** Figure 1: the work, a second reader, then you; the reader's notes go back. */
export function LoopFigure() {
  return (
    <figure className="wide">
      <div className="figbox paint p3" role="img" aria-label="The work moves from the agent to a second reader to you. The reader's notes go back to the agent.">
        <div className="loop">
          <span className="packet" aria-hidden="true" />
          {LOOP.map((n) => (
            <div className="node" key={n.name}>
              {n.agent === 'main' ? <Logo size={34} /> : <span className="agent a-review">R</span>}
              <b>{n.name}</b>
              <small>{n.note}</small>
            </div>
          ))}
          <div className="node">
            <span className="you">You</span>
            <b>You</b>
            <small>Decide what ships</small>
          </div>
        </div>
      </div>
      <figcaption>
        <b>Figure 1.</b> One agent does the work, a second one reads it with fresh eyes, and you decide.
      </figcaption>
    </figure>
  )
}

/** Figure 2: the same change with the second reader on and off. */
export function ReaderSwitch() {
  const [on, setOn] = useState(true)
  return (
    <figure>
      <div className={on ? 'ab' : 'ab off'}>
        <div className="top">
          <b>Fix rounding on invoices</b>
          <label className="switch">
            <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
            <span className="tr" aria-hidden="true" />
            <span>{on ? 'Second reader on' : 'Second reader off'}</span>
          </label>
        </div>
        <div className="cols">
          <div className="code" aria-label="The proposed change">
            <div className="ln">
              <span>18</span>
              <span>export function lineTotal(qty, price) {'{'}</span>
            </div>
            <div className="ln d">
              <span>19</span>
              <span>-  return qty * price</span>
            </div>
            <div className="ln a">
              <span>19</span>
              <span>+  return Math.round(qty*price*100)/100</span>
            </div>
            <div className="cm">
              <span className="agent a-review">R</span>
              <div>
                <b style={{ fontWeight: 500 }}>Billing reader</b> · This rounds each line, but <code>invoiceTotal</code> sums the rounded lines. Long orders will drift from the quote. Sum raw values and round once.
              </div>
            </div>
            <div className="ln">
              <span>20</span>
              <span>{'}'}</span>
            </div>
          </div>
          <div className="out" aria-live="polite">
            <span className="stamp ok good">Caught, then fixed</span>
            <span className="stamp no bad">Merged without comments</span>
            <div className="inv">
              <div className="r">
                <span>Invoice #2291 · 40 lines</span>
                <span />
              </div>
              <div className="r">
                <span>Quoted to customer</span>
                <span>$1,204.38</span>
              </div>
              <div className="r t">
                <span>Charged</span>
                <span style={on ? undefined : { color: 'var(--del)' }}>{on ? '$1,204.38' : '$1,204.37'}</span>
              </div>
            </div>
            <div className="verdict good">
              <span aria-hidden="true">✓</span>
              <span>Totals match the quote. A new test has 40 lines at awkward prices and fails on the old code.</span>
            </div>
            <div className="verdict bad">
              <span aria-hidden="true">!</span>
              <span>One cent short on this invoice, and different on others. All tests pass, so nothing flags it until a customer or the finance team does.</span>
            </div>
          </div>
        </div>
      </div>
      <figcaption>
        <b>Figure 2.</b> The same change with and without a second reader. Example built from the case in this post; numbers are illustrative.
      </figcaption>
    </figure>
  )
}

/** Figure 3: bars that grow the first time the chart is seen. */
export function CaughtChart() {
  const chart = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = chart.current
    if (!el) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { threshold: 0.4 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <figure>
      <div className="figbox panel">
        <span className="tag sample">Sample data, internal testing, for illustration</span>
        <div ref={chart} className={seen ? 'chart in' : 'chart'} role="img" aria-label="Of 100 problems found, running tests caught 46, a second reader 31, the agent's own last look 15, and the human reviewer 8.">
          {CAUGHT.map((c) => (
            <div className="bar" key={c.who}>
              <span className="who">
                <span className={c.agent ? `agent ${c.agent}` : 'agent'} style={c.agent ? undefined : { background: 'var(--ink)', color: '#fff' }}>
                  {c.letter}
                </span>
                {c.who}
              </span>
              <span className="track">
                <span className="fill" style={{ '--w': `${c.value}%`, background: c.fill } as CSSProperties} />
              </span>
              <span className="v">{c.value}</span>
            </div>
          ))}
        </div>
      </div>
      <figcaption>
        <b>Figure 3.</b> Where problems were caught, out of every 100 found. The second reader's share is mostly problems with tests that pass: wrong behaviour, missed callers, changes that do not match the task.
      </figcaption>
    </figure>
  )
}
