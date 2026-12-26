// One event in full: what happened, before and after, details, the rest of
// the same task, and the raw event. Copy as JSON, copy a link, or narrow the
// log to whoever did it.
import { Drawer } from '@/app/ui-kit/drawer'
import { cx } from '@/app/ui-kit/cx'
import { T, plain, type AuditEvent } from './audit.data'
import { agoS, eventJson, fmtT, hm, type Tz, LOCAL_TZ, zoneShort } from './audit.logic'
import { ActorBadge, Sentence, Svg } from './bits'

const dt = (tz: string, t: number) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'medium' }).format(t)
const short = (x: string) => (x.length > 90 ? x.slice(0, 90) + '\u2026' : x)

export function EventDrawer({
  e,
  all,
  now,
  tz,
  wide,
  onClose,
  onGo,
  onCopy,
  onOnly,
}: {
  e: AuditEvent | null
  all: AuditEvent[]
  now: number
  tz: Tz
  /** The window is 1100px or wider: no scrim. */
  wide: boolean
  onClose: () => void
  onGo: (id: string) => void
  onCopy: (what: 'json' | 'link', json: string) => void
  onOnly: (e: AuditEvent) => void
}) {
  const json = e ? JSON.stringify(eventJson(e), null, 2) : ''
  return (
    <Drawer open={e != null} onClose={onClose} label="Event details" variant="overlay" scrim={!wide} className="pg-audit-layer">
      <div className="drh">
        <b>Event</b>
        <span className="mono">{e?.id}</span>
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          <Svg>
            <path d="M4 4l8 8M12 4l-8 8" />
          </Svg>
        </button>
      </div>
      <div className="dr" key={e?.id}>
        {e && <Body e={e} all={all} now={now} tz={tz} json={json} onGo={onGo} />}
      </div>
      <div className="drf">
        <button type="button" className="btn sm" onClick={() => onCopy('json', json)}>
          Copy as JSON
        </button>
        <button type="button" className="btn sm" onClick={() => onCopy('link', json)}>
          Copy link
        </button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn sm ghost" onClick={() => e && onOnly(e)}>
          {e?.actor.kind === 'person' ? `Only ${e.actor.n.split(' ')[0]}` : 'Only agents and systems'}
        </button>
      </div>
    </Drawer>
  )
}

function Body({ e, all, now, tz, json, onGo }: { e: AuditEvent; all: AuditEvent[]; now: number; tz: Tz; json: string; onGo: (id: string) => void }) {
  const t = T[e.type]
  const a = e.actor
  const rel = e.th ? all.filter((x) => x.th === e.th).sort((p, q) => p.t - q.t) : []
  return (
    <>
      <div className="lead">
        <ActorBadge actor={a} />
        <p>
          <Sentence e={e} />
        </p>
      </div>
      <div style={{ display: 'flex', gap: 6, margin: '12px 0 0 46px', flexWrap: 'wrap' }}>
        <span className="tag">
          <i style={{ color: t.c }} />
          {t.n}
        </span>
        {e.fail ? (
          <span className="tag red">
            <i />
            Failed
          </span>
        ) : (
          <span className="tag ok">
            <i />
            Succeeded
          </span>
        )}
        {e.repo && (
          <span className="tag mono" style={{ fontSize: 11.5 }}>
            {e.repo}
          </span>
        )}
      </div>
      {e.why && (
        <>
          <h4>Reason given</h4>
          <p style={{ fontSize: 13.5, color: 'var(--soft)' }}>“{e.why}”</p>
        </>
      )}
      {e.ch.length > 0 && (
        <>
          <h4>Before and after</h4>
          <table className="chg">
            <thead>
              <tr>
                <th>Field</th>
                <th>Before</th>
                <th>After</th>
              </tr>
            </thead>
            <tbody>
              {e.ch.map(([f, b, af]) => (
                <tr key={f}>
                  <td>{f}</td>
                  <td>{b === null ? <span className="nil">Nothing</span> : b === 'hidden' ? <span className="nil">Redacted</span> : <span className="b4">{b}</span>}</td>
                  <td>{af === 'hidden' ? <span className="nil">Redacted</span> : <span className="af">{af}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h4>Details</h4>
      <div className="kv">
        <span>When</span>
        <span>
          {dt(LOCAL_TZ, e.t)} {zoneShort(LOCAL_TZ)}
          <br />
          <span style={{ color: 'var(--faint)' }}>
            {dt('UTC', e.t)} UTC · {agoS(now, e.t)}
          </span>
        </span>
        <span>Who</span>
        <span>
          {a.kind === 'person' ? (
            <>
              {a.n} · {a.role}
              <br />
              <span className="mono">{a.e}</span>
            </>
          ) : (
            <>
              {a.n}
              <br />
              <span style={{ color: 'var(--faint)' }}>{a.kind === 'agent' ? `Acting for ${e.on}` : a.sub}</span>
            </>
          )}
        </span>
        <span>Through</span>
        <span>{e.via || 'Web app'}</span>
        {e.ip && (
          <>
            <span>From</span>
            <span>
              <span className="mono">{e.ip}</span> · {e.city}
              <br />
              <span style={{ color: 'var(--faint)' }}>{e.dev}</span>
            </span>
          </>
        )}
        <span>Request</span>
        <span className="mono">req_{e.id.slice(4, 12)}</span>
      </div>
      {rel.length > 1 && (
        <>
          <h4>Same task, start to finish</h4>
          <ol className="rel">
            {rel.map((x) => (
              <li key={x.id} className={cx(x.id === e.id && 'me')}>
                <button type="button" onClick={() => onGo(x.id)}>
                  <span className="t">
                    <b>{x.actor.n}</b> {short(plain(x.s))}
                  </span>
                  <small>
                    {fmtT(tz, x.t, { weekday: 'short', day: 'numeric', month: 'short' })}, {hm(tz, x.t)}
                  </small>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <h4>Raw event</h4>
      <div className="json">{json}</div>
    </>
  )
}
