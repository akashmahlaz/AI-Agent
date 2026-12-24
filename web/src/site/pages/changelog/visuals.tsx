import { useEffect, useRef, useState, type ComponentType } from 'react'
import { NAME } from '@/lib/brand'
import { highlight } from '../docs/code'
import { FAILED_RUNS, NIGHTLY_SH, type Visual } from './changelog.data'

const Line = ({ n, cls, children }: { n: number; cls?: 'a' | 'd'; children: string }) => (
  <div className={cls ? `ln ${cls}` : 'ln'}>
    <span>{n}</span>
    <span>{children}</span>
  </div>
)

function ReviewVisual() {
  return (
    <div className="card glass" role="img" aria-label="A diff with a blocking comment from the Reviewer">
      <div className="block">
        <b>billing/rounding.ts</b>
        <span className="tag">Blocked · 1 comment</span>
      </div>
      <Line n={18}>{'export function lineTotal(qty, price) {'}</Line>
      <Line n={19} cls="d">
        {'-  return Math.round(qty * price)'}
      </Line>
      <Line n={19} cls="a">
        {'+  return Math.round(qty * price * 100) / 100'}
      </Line>
      <div className="cmt">
        <span className="agent a-review">R</span>
        <div>
          <b style={{ fontWeight: 500 }}>Reviewer</b> · This still rounds each line. Invoices total the lines first, so a 40-line order can drift by a cent. Round once at the end.
        </div>
      </div>
      <Line n={20}>{'}'}</Line>
    </div>
  )
}

function PhoneVisual() {
  return (
    <div className="phone" role="img" aria-label="A lock screen notification asking for a decision, with a reply field">
      <div className="scr">
        <div className="clock">9:41</div>
        <div className="notif">
          <div className="h">
            <i />
            <span>{NAME}</span> · now
          </div>
          <b>Add UPI payments needs you</b>Planner: keep cards first for returning users outside India?
          <div className="rep">
            <span>Yes, keep cards first</span>
            <span>↑</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function RestartVisual() {
  return (
    <div className="card glass" role="img" aria-label="A six hour task bar with one restart, restored in nine seconds">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5 }}>
        <b style={{ fontWeight: 500 }}>Upgrade to React 19</b>
        <span className="mono" style={{ fontSize: 12, color: 'var(--soft)' }}>
          5h 12m active
        </span>
      </div>
      <div className="runbar">
        <span className="seg" style={{ left: '1%', width: '47%', background: 'linear-gradient(90deg,#cfdcff,#b9caff)' }} />
        <span className="blip" style={{ left: '48.5%' }} />
        <span className="seg" style={{ left: '49.5%', width: '49.5%', background: 'linear-gradient(90deg,#b9caff,#cfdcff)' }} />
      </div>
      <div className="legend">
        <span>09:02 start</span>
        <span style={{ color: '#c63d3d' }}>11:34 host restart · restored in 9 s</span>
        <span>14:14 ready</span>
      </div>
    </div>
  )
}

function ProvidersVisual() {
  return (
    <div className="card glass" role="img" aria-label="A three-way choice of Auto, Fast and Deep with two connected providers">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <b style={{ fontWeight: 500 }}>Reviewer runs on</b>
        <span className="seg3">
          <span>Auto</span>
          <span>Fast</span>
          <span className="on">Deep</span>
        </span>
      </div>
      <div className="prov">
        <div>
          <span className="k" />
          Primary provider<small>key ···· 4f2a</small>
        </div>
        <div>
          <span className="k" />
          Self-hosted endpoint<small>internal</small>
        </div>
        <div style={{ color: 'var(--soft)' }}>
          <span className="k" style={{ background: '#d9d7d3' }} />
          Add a provider<small>＋</small>
        </div>
      </div>
    </div>
  )
}

function TeamVisual() {
  return (
    <div className="card glass" role="img" aria-label="Four agents and what each is doing">
      <div className="ag">
        <span className="agent a-plan">P</span>
        <span>Planner · split the work into 3 parts</span>
        <small>done</small>
      </div>
      <div className="ag">
        <span className="agent a-code">C</span>
        <span>Coder · writing the VPA validation</span>
        <small>
          <span className="spin" />
        </small>
      </div>
      <div className="ag">
        <span className="agent a-test">T</span>
        <span>Tester · 14 tests, 2 edge cases found</span>
        <small>
          <span className="spin" style={{ borderTopColor: '#ff5c8a' }} />
        </small>
      </div>
      <div className="ag">
        <span className="agent a-review">R</span>
        <span>Reviewer · waiting for the first draft</span>
        <small>queued</small>
      </div>
    </div>
  )
}

function BranchVisual() {
  return (
    <div className="card glass" role="img" aria-label="A branch picker offering to create a new branch">
      <b style={{ fontWeight: 500 }}>Branch</b>
      <div className="bp">
        <div>
          ⑂ main <span style={{ marginLeft: 'auto', color: 'var(--faint)' }}>default</span>
        </div>
        <div>⑂ release/4.2</div>
        <div className="new">
          ＋ <span>agents/search-index</span>
          <span style={{ marginLeft: 'auto', fontFamily: 'var(--sans)', fontSize: 12.5 }}>Create branch</span>
        </div>
      </div>
    </div>
  )
}

function ApiVisual() {
  return (
    <div className="card glass" role="img" aria-label="Example request to create a task">
      <pre>{highlight(NIGHTLY_SH)}</pre>
    </div>
  )
}

/** 200 test runs; three fail until the fix is applied, which happens by itself once they are seen. */
function RunsVisual() {
  const [fixed, setFixed] = useState(false)
  const runs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = runs.current
    if (!el || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let t = 0
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        t = window.setTimeout(() => setFixed(true), 1400)
        io.disconnect()
      },
      { threshold: 0.6 },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      window.clearTimeout(t)
    }
  }, [])
  return (
    <div className="card glass" role="img" aria-label="Two hundred test runs. Three failed before the fix and all pass after it">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13.5, alignItems: 'center' }}>
        <b style={{ fontWeight: 500 }}>tests/login.test.ts × 200</b>
        <button type="button" className="tag" style={{ cursor: 'pointer' }} onClick={() => setFixed((f) => !f)}>
          {fixed ? 'Show before' : 'Apply the fix'}
        </button>
      </div>
      <div className={fixed ? 'runs fixed' : 'runs'} ref={runs}>
        {Array.from({ length: 200 }, (_, i) => (
          <i key={i} className={FAILED_RUNS.includes(i) ? 'f' : undefined} />
        ))}
      </div>
      <div className="legend">
        <span>{fixed ? '200 passed · 0 failed' : '197 passed · 3 failed'}</span>
        <span>race in session refresh</span>
      </div>
    </div>
  )
}

const VISUALS: Record<Visual, ComponentType> = {
  review: ReviewVisual,
  phone: PhoneVisual,
  restart: RestartVisual,
  providers: ProvidersVisual,
  team: TeamVisual,
  branch: BranchVisual,
  api: ApiVisual,
  runs: RunsVisual,
}

export function ReleaseVisual({ kind }: { kind: Visual }) {
  const V = VISUALS[kind]
  return <V />
}
