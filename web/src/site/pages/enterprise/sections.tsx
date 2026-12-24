import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { NAME } from '@/lib/brand'
import {
  AUDIT,
  AUDIT_FILTERS,
  AUDIT_NOTES,
  KIND_LABEL,
  type Kind,
  LAYERS,
  NEXT_STEPS,
  NUMS,
  PHASES,
  REGIONS,
  ROLES,
  type Region,
  SSO_POINTS,
  ZONE,
} from './enterprise.data'

const Check = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="#178a4c" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

function SecHead({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  return (
    <div className="sec-head reveal">
      <span className="eyebrow">{eyebrow}</span>
      <h2 className="h2">{title}</h2>
      <p className="lead">{lead}</p>
    </div>
  )
}

export function Layers() {
  const [layer, setLayer] = useState(1)
  // Rings are drawn outside-in: the human gate is the outer wall, the sealed workspace the inner one.
  const rings = [...LAYERS].reverse()
  return (
    <section className="sec wrap" id="security">
      <SecHead
        eyebrow="Security model"
        title="Your code sits inside four walls"
        lead="Each layer works on its own. If one were ever wrong, the next still holds. Select a layer to see what it does."
      />
      <div className="layers">
        <div className="paint p3 rings reveal" aria-hidden="true">
          {rings.map((l, i) => {
            const n = LAYERS.length - i
            return (
              <div key={l.n} className={`wall r${i + 1}${n === layer ? ' on' : ''}`}>
                <span>{l.ring}</span>
              </div>
            )
          })}
          <div className="core">
            <div>
              <b>Your code</b>a copy of one branch
            </div>
          </div>
        </div>
        <div className="layer-list reveal" role="group" aria-label="Security layers">
          {LAYERS.map((l, i) => (
            <button key={l.n} aria-pressed={i + 1 === layer} onClick={() => setLayer(i + 1)} onMouseEnter={() => setLayer(i + 1)}>
              <span className="n">{l.n}</span>
              <span>
                <b>{l.title}</b>
                <p>{l.text}</p>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

export function Identity() {
  return (
    <section className="sec wrap" id="identity">
      <SecHead
        eyebrow="Identity and access"
        title="Your identity provider decides who's in"
        lead="People sign in the way they already do at work. When someone joins or leaves in your directory, their access follows within minutes."
      />
      <div className="idgrid">
        <div className="paint p1 sso reveal">
          <ul>
            {SSO_POINTS.map(([b, t]) => (
              <li key={b}>
                <Check />
                <span>
                  <b style={{ fontWeight: 500 }}>{b}</b> {t}
                </span>
              </li>
            ))}
          </ul>
          <div className="glass" aria-hidden="true">
            <div className="t">Sign in to {NAME}</div>
            <div className="sub">Your organization uses single sign-on</div>
            <div className="fakein">name@yourcompany.com</div>
            <div className="fakebtn">Continue with SSO</div>
          </div>
        </div>
        <div className="panel roles reveal">
          <table>
            <caption className="eyebrow" style={{ textAlign: 'left', padding: '8px 16px 4px' }}>
              Roles
            </caption>
            <thead>
              <tr>
                {['What they can do', 'Owner', 'Admin', 'Member', 'Viewer'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROLES.map(([what, ...can]) => (
                <tr key={what}>
                  <td>{what}</td>
                  {can.map((yes, i) => (
                    <td key={i} className={yes ? 'yes' : 'no'}>
                      {yes ? '●' : '○'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="foot">Repository access can also be limited by group, so each team only sees the repositories it owns.</p>
        </div>
      </div>
    </section>
  )
}

export function Audit() {
  const [filter, setFilter] = useState<Kind | 'all'>('all')
  const rows = AUDIT.filter((r) => filter === 'all' || r[1] === filter)
  return (
    <section className="sec wrap" id="audit">
      <SecHead
        eyebrow="Audit log"
        title="Every action, written down"
        lead="Who started which task, on which repository, what the agents ran, who opened the pull request, and who changed a policy. Search it here, or stream it to the tools your security team already uses."
      />
      <div className="panel audit reveal">
        <div className="audit-h">
          <b>Audit log · example</b>
          <div role="group" aria-label="Filter events" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {AUDIT_FILTERS.map(([f, label]) => (
              <button key={f} className="chipf" aria-pressed={f === filter} onClick={() => setFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          <span className="exp">
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M3 13h10" />
            </svg>
            CSV · JSON
          </span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="atable">
            <thead>
              <tr>
                <th scope="col">Time (UTC)</th>
                <th scope="col">Event</th>
                <th scope="col" className="hide-s">
                  Actor
                </th>
                <th scope="col" className="hide-s">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([time, kind, event, actor, detail]) => (
                <tr key={time + event}>
                  <td className="t">{time}</td>
                  <td>
                    <span className={`kind k-${kind}`}>{KIND_LABEL[kind]}</span> <span className="a">{event}</span>
                    <small className="show-s">{actor}</small>
                  </td>
                  <td className="hide-s">{actor}</td>
                  <td className="hide-s" style={{ color: 'var(--soft)' }}>
                    {detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="audit-note reveal">
        {AUDIT_NOTES.map(([b, p]) => (
          <div key={b}>
            <b>{b}</b>
            <p>{p}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

export function Residency({ region, onPick }: { region: Region; onPick: (r: Region) => void }) {
  const [zoneName, city] = ZONE[region]
  return (
    <section className="sec wrap" id="residency">
      <div className="res">
        <div className="reveal">
          <span className="eyebrow">Data residency</span>
          <h2 className="h2" style={{ marginTop: 14 }}>
            Pick where the work happens
          </h2>
          <p className="lead" style={{ marginTop: 18 }}>
            Workspaces run, and task data is stored, in the region you choose. The only traffic that leaves it goes to the model provider you approved, on your
            own keys.
          </p>
          <div className="regions" role="group" aria-label="Choose a region">
            {REGIONS.map((r) => (
              <button key={r.r} aria-pressed={r.r === region} onClick={() => onPick(r.r)}>
                <span className="code">{r.code}</span>
                <span>
                  <b>{r.name}</b>
                  <small>{r.cities}</small>
                </span>
                <svg className="ck" width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="#178a4c" strokeWidth="2" aria-hidden="true">
                  <path d="M3.5 8.5l3 3 6-7" />
                </svg>
              </button>
            ))}
          </div>
        </div>
        <div className="paint p4 route reveal">
          <div className="zone">
            <span>{zoneName}</span>
            <div className="hops">
              <div className="hop">
                <b>Your branch</b>
                <small>copied from GitHub</small>
              </div>
              <i className="arrow" aria-hidden="true" />
              <div className="hop">
                <b>Workspace</b>
                <small>{city}</small>
              </div>
              <i className="arrow" aria-hidden="true" />
              <div className="hop">
                <b>Task history</b>
                <small>stored, encrypted</small>
              </div>
            </div>
          </div>
          <div className="out">
            <span>Leaves the region only for</span>
            <div className="hop">
              <b>Your model provider</b>
              <small>your keys, your endpoint</small>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function Scale() {
  return (
    <section className="sec wrap" id="scale">
      <SecHead
        eyebrow="Scale and reliability"
        title="Built for hundreds of tasks at once"
        lead="Workspaces start quickly, run in parallel and keep going through restarts, so a busy Monday morning feels the same as a quiet Friday."
      />
      <div className="nums reveal">
        {NUMS.map(([b, s]) => (
          <div key={b}>
            <b>{b}</b>
            <span>{s}</span>
          </div>
        ))}
      </div>
      <p className="fine reveal">
        Figures describe the Enterprise plan and are confirmed in your agreement. Live service health is on the{' '}
        <Link to="/status" style={{ textDecoration: 'underline' }}>
          status page
        </Link>
        .
      </p>
    </section>
  )
}

export function Rollout() {
  return (
    <section className="sec wrap" id="rollout">
      <SecHead
        eyebrow="Rollout"
        title="Start with one team, grow at your pace"
        lead="Most organizations begin with a small pilot on real work, then widen access once security has signed off."
      />
      <div className="roll reveal">
        {PHASES.map((ph, i) => (
          <div key={ph.title} className="phase">
            <span className="dot">{i + 1}</span>
            <div className="when">{ph.when}</div>
            <h3>{ph.title}</h3>
            <p>{ph.text}</p>
            <ul>
              {ph.items.map((it) => (
                <li key={it}>{it}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

const DOC_ICON = {
  shield: <path d="M8 1.5l5.5 2v4c0 3.5-2.4 6-5.5 7-3.1-1-5.5-3.5-5.5-7v-4z" />,
  doc: (
    <>
      <path d="M3 2.5h6l4 4v7H3z" />
      <path d="M9 2.5v4h4" />
    </>
  ),
  person: (
    <>
      <circle cx="8" cy="6" r="2.5" />
      <path d="M3 14c.7-2.6 2.7-4 5-4s4.3 1.4 5 4" />
    </>
  ),
  check: <path d="M3.5 8.5l3 3 6-7" />,
}

const DOCS = [
  { to: '/security', label: 'Security overview', icon: DOC_ICON.shield },
  { to: '/dpa', label: 'Data processing agreement', icon: DOC_ICON.doc },
  { to: '/privacy', label: 'Privacy policy', icon: DOC_ICON.person },
  { to: '/acceptable-use', label: 'Acceptable use', icon: DOC_ICON.check },
] as const

export function Pack() {
  return (
    <section className="sec wrap" id="contact">
      <div className="pack">
        <div className="paint p2 reveal">
          <span className="eyebrow">For your security team</span>
          <h3 className="h3">Everything they'll ask for, in one place</h3>
          <p style={{ color: '#3a3b44' }}>We'll walk through the architecture with your reviewers and answer the questionnaire you already use.</p>
          <div className="docs">
            {DOCS.map((d) => (
              <Link key={d.to} to={d.to}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  {d.icon}
                </svg>
                {d.label}
                <small>{d.to}</small>
              </Link>
            ))}
          </div>
        </div>
        <div className="paint p1 reveal">
          <span className="eyebrow">Talk to sales</span>
          <h3 className="h3">What happens after you get in touch</h3>
          <ol className="next">
            {NEXT_STEPS.map(([b, t]) => (
              <li key={b}>
                <span>
                  <b>{b}</b> {t}
                </span>
              </li>
            ))}
          </ol>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
            <Link className="btn" to="/contact">
              Talk to sales
            </Link>
            <Link className="btn ghost" to="/pricing">
              Compare plans
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
