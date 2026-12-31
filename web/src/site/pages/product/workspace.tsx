import { useEffect, useState } from 'react'
import { Lock } from './bits'
import { WORKSPACE_FACTS, WORKSPACE_LOG } from './product.data'

type LogLine = { key: number; text: string; blocked?: boolean }

/** Plays the workspace log: a few commands run, and the ones that try to get out are blocked. */
function useWorkspaceLog() {
  const [lines, setLines] = useState<LogLine[]>([])
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLines(WORKSPACE_LOG.map((l, key) => ({ key, ...l })))
      return
    }
    let li = 0
    let key = 0
    const tick = () => {
      const restart = li >= WORKSPACE_LOG.length
      if (restart) li = 0
      const line = { key: ++key, ...WORKSPACE_LOG[li++]! }
      setLines((cur) => [...(restart ? [] : cur), line].slice(-4))
    }
    tick()
    tick()
    const id = window.setInterval(tick, 1500)
    return () => clearInterval(id)
  }, [])
  return lines
}

const Cross = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="#c63d3d" strokeWidth="2" aria-hidden="true">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
)

export function Workspace() {
  const lines = useWorkspaceLog()
  return (
    <section className="sec wrap" id="workspace">
      <div className="sec-head reveal">
        <span className="eyebrow">The private workspace</span>
        <h2 className="h2">Every task gets its own sealed room</h2>
        <p className="lead">
          Each task runs in a fresh cloud workspace with a copy of your branch, your tools and your tests. It can reach the public internet for packages and docs, and nothing else: not our servers, and not your other tasks.
        </p>
      </div>
      <div className="ws">
        <div className="paint p2 box-wrap reveal">
          <div className="sandbox">
            <span className="lbl">
              <Lock size={12} width={1.8} />
              Workspace · Add UPI payments
            </span>
            <div className="inside">
              <div>
                <b>Your branch</b>
                <span>kirana-app @ lc/upi-checkout</span>
              </div>
              <div>
                <b>Your tools</b>
                <span>pnpm, node, your scripts</span>
              </div>
              <div>
                <b>Your tests</b>
                <span>212 tests, run on every change</span>
              </div>
            </div>
            <div className="log" aria-live="polite">
              {lines.map((l) => (
                <div key={l.key} className={l.blocked ? 'no' : undefined}>
                  {l.text}
                </div>
              ))}
            </div>
          </div>
          <div className="outside" aria-label="What the workspace cannot reach">
            {['Our servers and keys', 'Your other tasks', 'Your repository, directly'].map((t) => (
              <span key={t}>
                <Cross />
                <s>{t}</s>
              </span>
            ))}
          </div>
        </div>
        <div className="facts reveal">
          {WORKSPACE_FACTS.map(([h, p]) => (
            <div key={h}>
              <h3>{h}</h3>
              <p>{p}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
