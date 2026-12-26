// The compliance page's other sections: the summary strip, legal holds, how
// long things live, the reports and "Where we stand".
import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { route } from '@/app/org/routes'
import { daysBetween, LIFE, REPORTS, TICKS, TODAY, type DeletionRequest, type Hold, type ReportIcon } from './compliance.data'
import { Snow } from './icons'

const ul = { textDecoration: 'underline' } as const

export function Strip({ reqs, holds, live }: { reqs: DeletionRequest[]; holds: Hold[]; /** The live workspace's retention and audit count. */ live?: { days: number; groups: string; events: number } }) {
  const open = reqs.filter((r) => r.st !== 'done')
  const next = open
    .filter((r) => r.st !== 'held')
    .map((r) => r.days - daysBetween(r.on, TODAY))
    .sort((a, b) => a - b)[0]
  return (
    <div className="strip">
      <div className="st">
        <small>Open deletion requests</small>
        <b>{open.length}</b>
        <span>{next != null ? 'Next due in ' + next + ' days' : 'Nothing due'}</span>
      </div>
      <div className="st">
        <small>Legal holds</small>
        <b>{holds.length}</b>
        <span>{holds.length ? `${holds.filter((h) => h.kind === 'person').length} on people · ${holds.filter((h) => h.kind === 'repo').length} on repositories` : 'None in force'}</span>
      </div>
      <div className="st">
        <small>Transcripts kept</small>
        <b>
          {live ? live.days : 90} <em>days</em>
        </b>
        <span>
          {live ? (live.groups ? live.groups + ' · ' : '') : '30 for Security · '}
          <Link to={route('/admin/policies')} style={ul}>
            change
          </Link>
        </span>
      </div>
      <div className="st">
        <small>Audit log kept</small>
        <b>
          1 <em>year</em>
        </b>
        <span>{live ? live.events.toLocaleString('en-US') : '18,730'} events so far</span>
      </div>
    </div>
  )
}

export function Holds({ holds, onLift }: { holds: Hold[]; onLift: (id: string) => void }) {
  return (
    <div className="card">
      <div className="holds">
        {holds.length ? (
          holds.map((h) => (
            <div key={h.id} className="hold2" id={h.id}>
              <span className="hi">
                <Snow />
              </span>
              <div>
                <b>
                  {h.kind === 'repo' ? (
                    <code className="mono" style={{ fontSize: 13 }}>
                      {h.who}
                    </code>
                  ) : (
                    h.who
                  )}
                  <span className="tag">{h.kind === 'repo' ? 'Repository' : 'Person'}</span>
                </b>
                <p>{h.matter}</p>
                <small>
                  Placed by {h.by} on {h.on} · {h.review.startsWith('No') ? 'no review date' : 'review ' + h.review} · keeping {h.keeps}
                </small>
              </div>
              <div className="acts">
                <button type="button" className="btn sm" onClick={() => onLift(h.id)}>
                  Lift
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="empty">No legal holds. Retention and deletion run on their normal schedule.</div>
        )}
      </div>
    </div>
  )
}

export function Lifespans({ held }: { held: boolean }) {
  const max = 365
  return (
    <div className="card">
      <div className="ticks">
        <span />
        <span className="tk">
          {TICKS.map(([l, left]) => (
            <span key={l} style={{ left }}>
              {l}
            </span>
          ))}
        </span>
        <span />
      </div>
      <div className="life">
        {LIFE.map((x) => {
          const h = x.holdable && held
          return (
            <div key={x.n} className="lrow">
              <span>
                <b>{x.n}</b>
                <small>{x.d}</small>
              </span>
              <span className="lbar">
                <span className="ax" />
                {x.days > 0 ? (
                  <>
                    <span className={['sp', x.days < 30 ? 'short' : '', h ? 'held' : ''].filter(Boolean).join(' ')} style={{ width: Math.max(1.5, (x.days / max) * 100) + '%' }} />
                    <span className="end" style={{ left: (x.days / max) * 100 + '%' }} />
                  </>
                ) : x.days === 0 ? (
                  <span className="end" style={{ left: 0, background: 'var(--add)' }} />
                ) : (
                  <span className="sp ext" style={{ width: '100%' }} />
                )}
              </span>
              <span className="v">
                {x.to ? <Link to={route(x.to)}>{x.v}</Link> : x.v}
                <small style={{ fontFamily: 'var(--sans)' }}>
                  {x.note}
                  {h ? ' · held items kept' : ''}
                </small>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const REPORT_ICON: Record<ReportIcon, ReactNode> = {
  access: (
    <>
      <circle cx="5.5" cy="6" r="2.2" />
      <path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13" />
      <path d="M10.5 6.5l1.3 1.3 2.4-2.6" />
    </>
  ),
  audit: (
    <>
      <path d="M4 2.5h6l2.5 2.5v8.5H4z" />
      <path d="M6 7h4.5M6 9.5h4.5" />
    </>
  ),
  inventory: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </>
  ),
  holds: <path d="M8 1.5v13M2.4 4.8l11.2 6.4M2.4 11.2l11.2-6.4" />,
}

export function Reports({ onDownload }: { onDownload: (i: number) => void }) {
  return (
    <div className="card">
      {REPORTS.map((r, i) => (
        <div key={r.file} className="rep">
          <span className="ri">
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              {REPORT_ICON[r.icon]}
            </svg>
          </span>
          <span>
            <b>{r.n}</b>
            <small>{r.d}</small>
          </span>
          <button type="button" className="btn sm" onClick={() => onDownload(i)}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10" />
            </svg>
            CSV
          </button>
        </div>
      ))}
    </div>
  )
}

const Dash = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M4.5 8h7" />
  </svg>
)
const Yes = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="var(--add)" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)

export function Honest() {
  return (
    <div className="blk mt">
      <h2>Where we stand</h2>
      <div className="honest">
        <div>
          <h3>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <circle cx="8" cy="8" r="6" />
              <path d="M8 5v3.5M8 10.8v.1" />
            </svg>
            What we don't have yet
          </h3>
          <ul>
            <li>
              <Dash />
              No SOC 2 report and no ISO 27001 certificate. We haven't been audited, so we don't show any badges.
            </li>
            <li>
              <Dash />
              The reports on this page are made by us, from your data. They aren't an auditor's opinion.
            </li>
            <li>
              <Dash />
              We'll update this list the day that changes, not before.
            </li>
          </ul>
        </div>
        <div>
          <h3>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
            What you can hand your reviewer today
          </h3>
          <ul>
            <li>
              <Yes />
              How sandboxes, secrets and keys work: <Link to={route('/security')}>security overview</Link>
            </li>
            <li>
              <Yes />
              Our <Link to={route('/dpa')}>data processing agreement</Link> and who processes data for us
            </li>
            <li>
              <Yes />
              An access review and a year of audit log, from this page
            </li>
            <li>
              <Yes />
              A security questionnaire answered by a person: <Link to={route('/admin/support')}>ask support</Link>
            </li>
          </ul>
        </div>
      </div>
    </div>
  )
}
