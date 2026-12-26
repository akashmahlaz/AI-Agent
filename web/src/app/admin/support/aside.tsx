// The support page's side column: your support engineer and who is on
// call, the first reply targets (the chosen severity lit), and the links to
// status and docs.
import { Link } from '@tanstack/react-router'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import { TARGETS, TUNDE_BG, type Sev } from './support.data'

/** The live workspace: who answers, the hours and the on-time record. */
export interface LiveAside {
  engineer: string | null
  oncall: string | null
  hours: string
  record: string
}
const ini = (n: string) =>
  n
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')

export function Aside({ sev, live }: { sev: Sev; live?: LiveAside }) {
  return (
    <div className="aside">
      <div className="contact">
        <small>Your support engineer</small>
        <div className="top2" style={{ marginTop: 8 }}>
          <span className="av sup">{live ? ini(live.engineer ?? 'Support') : 'LH'}</span>
          <div>
            <b>{live ? (live.engineer ?? 'Our support team') : 'Lena Hoffmann'}</b>
            <small>{live ? (live.engineer ? 'Answers your Sev 3 and 4 tickets' : 'No engineer assigned yet') : 'Knows Kirana Labs since September'}</small>
          </div>
        </div>
        <div className="kv">
          <span>Hours</span>
          <span>{live ? live.hours : 'Mon to Fri, 09:00 to 18:00 IST'}</span>
          {!live && (
            <>
              <span>Today</span>
              <span>Off for the holiday, back Monday</span>
              <span>Local time</span>
              <span>06:10 in Berlin</span>
            </>
          )}
        </div>
        <div className="oncall">
          <span className="av sup" style={{ background: TUNDE_BG }}>
            {live ? ini(live.oncall ?? 'On call') : 'TA'}
          </span>
          <span>
            <b style={{ fontSize: 12.5 }}>{live ? `${live.oncall ?? 'Our on-call engineer'} is on call` : 'Tunde Adeyemi is on call'}</b>
            <span className="muted">Sev 1 and 2, around the clock</span>
          </span>
          <span className="live" title="On call now" />
        </div>
      </div>
      <div className="card targets">
        <div style={{ padding: '14px 16px 8px', display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <b style={{ fontWeight: 500 }}>First reply targets</b>
          <small className="muted" style={{ fontSize: 12 }}>
            Team plan
          </small>
        </div>
        <div>
          {TARGETS.map(([n, d, t]) => (
            <div key={n} className={cx('trg', n === sev && 'on')}>
              <span className={'sv s' + n}>S{n}</span>
              <span>{d}</span>
              <span className="t">{t}</span>
            </div>
          ))}
        </div>
        <div className="cfoot">
          <small>Targets, not promises. {live ? live.record : 'Your last 90 days: 11 of 12 first replies on time.'}</small>
        </div>
      </div>
      <div className="lnks" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Link className="lnk" to={route('/status')}>
          <span className="ok" />
          <span>
            <b>Status</b>
            <small>All systems normal · last incident Dec 11</small>
          </span>
          <span className="go">→</span>
        </Link>
        <Link className="lnk" to={route('/docs')}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: 'var(--soft)' }} aria-hidden>
            <path d="M3 2.5h7l3 3v8H3z" />
            <path d="M5.5 7.5h5M5.5 10h5" />
          </svg>
          <span>
            <b>Docs</b>
            <small>Setup, policies and the API, answered</small>
          </span>
          <span className="go">→</span>
        </Link>
      </div>
    </div>
  )
}
