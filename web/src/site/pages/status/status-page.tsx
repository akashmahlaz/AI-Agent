import { Link } from '@tanstack/react-router'
import { useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useReveal } from '@/site/use-reveal'
import { Heartbeat } from './heartbeat'
import { GROUPS, INCIDENTS, LEGEND, heartbeatPath, seeded, sparkPaths, type Update } from './status.data'
import { UptimeRow } from './uptime-row'
import './status.css'

const SEVERITY = { ok: 'Working', deg: 'Degraded', part: 'Partial outage', maj: 'Major outage', mnt: 'Maintenance' } as const
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/** Text with `code` in backticks. */
function WithCode({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>
}

/** The system status page. Every number on it is sample data for the preview, and says so. */
export function StatusPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  // One seeded sequence draws the heartbeat, the counter's first step and the sparkline, in that order;
  // the counter keeps drawing from it every 5 seconds.
  const [sample] = useState(() => {
    const rnd = seeded()
    const reduce = typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const ecg = heartbeatPath(rnd)
    const running = reduce ? 1284 : 1284 + Math.round((rnd() - 0.45) * 14)
    const spark = sparkPaths(rnd)
    return { rnd, reduce, ecg, running, spark }
  })
  return (
    <main className="pg-status" ref={root}>
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="preview" title="Numbers on this page are sample data for the website preview">
            <i style={{ width: 7, height: 7, borderRadius: '50%', background: '#e0a21b' }} />
            Preview data
          </span>
          <Heartbeat ecg={sample.ecg} running={sample.running} rnd={sample.rnd} reduce={sample.reduce} />
        </div>
        <div className="fade" />
      </section>

      <div className="wrap">
        <section className="sec" aria-labelledby="t-comp" style={{ marginTop: 24 }}>
          <div className="sechead">
            <h2 id="t-comp">Components</h2>
            <div className="legend" aria-label="Legend">
              {LEGEND.map((l) => (
                <span key={l.level}>
                  <i style={{ background: `var(--${l.level})` }} />
                  {l.label}
                </span>
              ))}
            </div>
          </div>
          <div className="comps">
            {GROUPS.map((g) => (
              <div className="grp" key={g.title}>
                <h3>{g.title}</h3>
                {g.components.map((c) => (
                  <UptimeRow key={c.name} c={c} />
                ))}
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 12 }}>
            Hover a day, or focus a row and use the arrow keys, to see what happened that day. Uptime counts minutes of degraded service or worse.
          </p>
        </section>

        <section className="sec" aria-label="Maintenance and response times">
          <div className="duo">
            <div className="card">
              <h3>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--mnt)' }} />
                Scheduled maintenance
              </h3>
              <div className="mntc">
                <div className="cal">
                  <small>Jan</small>
                  <b>7</b>
                </div>
                <div>
                  <b style={{ fontWeight: 500 }}>Database upgrade for the Tasks API</b>
                  <p>
                    Thursday 7 January 2027, 02:00 to 02:30 UTC. The API stays readable; creating tasks returns <code>503</code> with a <code>Retry-After</code> header. Running tasks and the web app are not affected.
                  </p>
                </div>
              </div>
            </div>
            <ResponseCard spark={sample.spark} />
          </div>
        </section>

        <section className="sec" aria-labelledby="t-inc">
          <div className="sechead">
            <h2 id="t-inc">Incident history</h2>
            <span className="muted" style={{ fontSize: 14 }}>
              Last 90 days · times in UTC
            </span>
          </div>
          <div className="inc">
            {INCIDENTS.map((m) => (
              <Month key={m.month} month={m} />
            ))}
          </div>
        </section>

        <Subscribe />
      </div>
    </main>
  )
}

function ResponseCard({ spark }: { spark: { line: string; area: string } }) {
  return (
    <div className="card">
      <h3>API response time, last 24 hours</h3>
      <div className="p50">
        <div>
          <b>142 ms</b>
          <span>median</span>
        </div>
        <div>
          <b>388 ms</b>
          <span>95th percentile</span>
        </div>
      </div>
      <svg className="spark" viewBox="0 0 400 90" preserveAspectRatio="none" role="img" aria-label="Median API response time stayed between 120 and 170 milliseconds over the last 24 hours">
        <defs>
          <linearGradient id="sparkFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" style={{ stopColor: '#7a8cff', stopOpacity: 0.28 }} />
            <stop offset="1" style={{ stopColor: '#7a8cff', stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <path className="a" d={spark.area} />
        <path className="l" d={spark.line} />
      </svg>
      <div className="sparkrow">
        <span>24h ago</span>
        <span>12h</span>
        <span>now</span>
      </div>
    </div>
  )
}

function UpdateText({ u }: { u: Update }) {
  return (
    <p>
      <WithCode text={u.text} />
      {u.link && (
        <>
          <Link to="/changelog" hash={u.link.hash} style={{ textDecoration: 'underline' }}>
            {u.link.text}
          </Link>
          {u.link.after}
        </>
      )}
    </p>
  )
}

function Month({ month }: { month: (typeof INCIDENTS)[number] }) {
  return (
    <>
      <p className="month">{month.month}</p>
      {month.incidents.map((inc) => (
        <details key={inc.title} style={{ '--c': `var(--${inc.level})` } as CSSProperties} open={inc.open}>
          <summary>
            <b>{inc.title}</b>
            <span className="when">{inc.when}</span>
            <span className="sev">
              <i />
              {SEVERITY[inc.level]}
            </span>
          </summary>
          <div className="ups">
            {inc.updates.map((u) => (
              <div className="up" key={u.label + u.time}>
                <span>
                  <b>{u.label}</b>
                  {u.time}
                </span>
                <UpdateText u={u} />
              </div>
            ))}
          </div>
        </details>
      ))}
      {month.none && (
        <p className="muted" style={{ fontSize: 14.5 }}>
          {month.none}
        </p>
      )}
    </>
  )
}

function Subscribe() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [follow, setFollow] = useState({ agents: true, github: true, api: false })
  const input = useRef<HTMLInputElement>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!EMAIL.test(email.trim())) {
      setError('Please enter a valid email address.')
      input.current?.focus()
      return
    }
    setDone(true)
  }
  const opts = [
    ['agents', 'Agents and workspaces'],
    ['github', 'GitHub App'],
    ['api', 'API only'],
  ] as const
  // The section was faded in by useReveal before anyone can submit, so it keeps `in` when it changes class.
  return (
    <section className={done ? 'subs paint p3 reveal in done' : 'subs paint p3 reveal'} id="subscribe">
      <div>
        <h2 className="h3">Hear about incidents first</h2>
        <p className="muted" style={{ marginTop: 10 }}>
          We email when an incident starts, when it changes, and when it is resolved. Nothing else.
        </p>
      </div>
      <div>
        <form noValidate onSubmit={submit}>
          <label htmlFor="sEmail" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            Email
          </label>
          <input ref={input} className="input" id="sEmail" type="email" placeholder="you@company.com" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn" type="submit">
            Subscribe
          </button>
        </form>
        <div className="opts" role="group" aria-label="Components to follow">
          {opts.map(([k, label]) => (
            <label key={k}>
              <input type="checkbox" checked={follow[k]} onChange={(e) => setFollow((f) => ({ ...f, [k]: e.target.checked }))} /> {label}
            </label>
          ))}
        </div>
        <p className="err" role="alert">
          {error}
        </p>
        <p className="ok" role="status">
          ✓ Subscribed. You will hear from us only when something changes here.
        </p>
      </div>
    </section>
  )
}
