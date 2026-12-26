// "Security alerts": what admins hear about and where, beside the last 7 days of alerts.
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { errText } from '@/app/org/api'
import { channelsOf, secApi, toAlerts, useLive } from './security.api'
import { CHANNELS, seedAlerts, type Alert, type FeedItem, type FeedKind } from './security.data'

const FEED_ICON: Record<FeedKind, React.JSX.Element> = {
  w: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M8 2l6.5 11.5h-13z" />
      <path d="M8 6.5v3M8 11.6v.1" />
    </svg>
  ),
  ok: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  ),
  r: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
      <path d="M6 3H3.5v10H6M10 5l3 3-3 3M13 8H6.5" />
    </svg>
  ),
}

export function Alerts({ loading, fresh, feed, toast }: { loading: boolean; fresh: boolean; feed: FeedItem[]; toast: (msg: string) => void }) {
  const live = useLive()
  const [alerts, setAlerts] = useState<Alert[]>(() => (live ? toAlerts(live.data) : seedAlerts(fresh)))
  // Live: the channel chips name the real number of admins; Slack and PagerDuty are saved for when they're connected.
  const channels = live ? [`Email ${live.data.alerts.admins} admins`, CHANNELS[1]!, CHANNELS[2]!] : CHANNELS
  const save = (i: number, body: { enabled?: boolean; channels?: string[] }, done: () => void) => {
    if (!live) return done()
    secApi.setAlert(live.ws, live.data.alerts.rules[i]!.rule, body).then(done, (e) => toast(errText(e)))
  }

  const flip = (i: number, j: number) => {
    const a = alerts[i]!
    const ch = a[2].map((c, k) => (k === j ? (c ? 0 : 1) : c)) as Alert[2]
    if (!ch.some(Boolean)) return toast('Keep at least one place, or turn the alert off')
    save(i, { channels: channelsOf(ch) }, () => setAlerts((l) => l.map((x, k) => (k === i ? [x[0], x[1], ch, x[3]] : x))))
  }
  const turn = (i: number, on: boolean) => {
    save(i, { enabled: on }, () => {
      setAlerts((l) => l.map((x, k) => (k === i ? [x[0], x[1], x[2], on ? 1 : 0] : x)))
      toast((on ? 'Alert on: ' : 'Alert off: ') + alerts[i]![0])
    })
  }

  return (
    <section className="sec" id="alerts" aria-labelledby="hAl">
      <div className="shead">
        <div className="tx">
          <h2 id="hAl">Security alerts</h2>
          <p>
            What admins hear about, and where. Every event is in the{' '}
            <Link to={route('/admin/audit')} style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
              audit log
            </Link>{' '}
            either way.
          </p>
        </div>
      </div>
      <div className="cols2">
        <div className="card">
          {loading
            ? [0, 1, 2, 3].map((i) => (
                <div key={i} className="al">
                  <span className="sk" style={{ height: 12, width: 220 }} />
                  <span className="sk" style={{ height: 20, width: 160 }} />
                  <span />
                </div>
              ))
            : alerts.map(([t, s, ch, on], i) => (
                <div key={t} className="al">
                  <span>
                    <b>{t}</b>
                    {s && <small>{s}</small>}
                  </span>
                  <span className="ch">
                    {channels.map((c, j) => (
                      <button key={c} type="button" className="chp" aria-pressed={!!ch[j]} disabled={!on} style={on ? undefined : { opacity: 0.45 }} onClick={() => flip(i, j)}>
                        {c}
                      </button>
                    ))}
                  </span>
                  <input type="checkbox" className="sw" role="switch" checked={!!on} aria-label={`Alert for ${t}`} onChange={(e) => turn(i, e.target.checked)} />
                </div>
              ))}
        </div>
        <div className="card">
          <div className="row" style={{ paddingBottom: 6 }}>
            <div className="rl">
              <b>Recent alerts</b>
              <small>Last 7 days</small>
            </div>
          </div>
          <div className="feed">
            {loading ? (
              [0, 1, 2].map((i) => (
                <div key={i} className="fi">
                  <span className="fic sk" />
                  <span style={{ display: 'grid', gap: 6 }}>
                    <span className="sk" style={{ height: 12, width: 180 }} />
                    <span className="sk" style={{ height: 10, width: 220 }} />
                  </span>
                  <span />
                </div>
              ))
            ) : feed.length ? (
              feed.map(([k, t, s, w], i) => (
                <div key={i + t} className="fi">
                  <span className={cx('fic', k === 'ok' && 'ok', k === 'r' && 'r')}>{FEED_ICON[k]}</span>
                  <span>
                    <b style={{ fontWeight: 500 }}>{t}</b>
                    <small>{s}</small>
                  </span>
                  <time>{w}</time>
                </div>
              ))
            ) : (
              <div className="empty">Nothing in the last 7 days. Quiet is good.</div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
