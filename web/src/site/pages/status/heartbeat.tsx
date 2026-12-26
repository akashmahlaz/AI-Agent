import { useEffect, useRef, useState } from 'react'

import type { Summary } from '@/site/live'

/** The banner: overall state, live counters and the heartbeat line. */
type Props = { ecg: string; running: number; rnd: () => number; reduce: boolean; status?: Summary }

export function Heartbeat({ ecg, running: first, rnd, reduce, status }: Props) {
  // "Checked n seconds ago" counts to 30, and the running workspaces drift a little every 5 seconds.
  const [tick, setTick] = useState<{ since: number; running: number; clock: Date | null }>({ since: 5, running: first, clock: null })
  const live = useRef({ since: 5, running: first })
  useEffect(() => {
    // The clock starts on mount, so a server-rendered page and the browser agree on first paint.
    setTick((s) => ({ ...s, clock: new Date() }))
    const t = window.setInterval(() => {
      const l = live.current
      l.since = (l.since + 1) % 30
      if (!reduce && l.since % 5 === 0) l.running += Math.round((rnd() - 0.45) * 14)
      setTick({ ...l, clock: new Date() })
    }, 1000)
    return () => window.clearInterval(t)
  }, [rnd, reduce])
  const clock = tick.clock
  // Live: seconds since the checker's last round, from the server's own time stamp.
  const since = status?.checkedAt && clock ? Math.max(0, Math.floor((clock.getTime() - status.checkedAt) / 1000)) : tick.since
  const checked = since < 2 ? 'Checked just now' : `Checked ${since} seconds ago`

  return (
    <div className="beat glass" aria-labelledby="t-now" data-level={status?.state ?? 'ok'}>
      <div className="row">
        <span className="orb" aria-hidden="true" />
        <div>
          <h1 id="t-now">{status?.text ?? 'All systems working'}</h1>
          <p className="sub">
            <span>{status && !status.checkedAt ? 'Checks start in a moment' : checked}</span> · {status ? `every ${status.every} seconds` : 'every 30 seconds from 3 regions'}
          </p>
        </div>
        <div className="right">
          <div className="kpi">
            <b>{(status ? status.running : tick.running).toLocaleString('en-US')}</b>
            <span>workspaces running</span>
          </div>
          <div className="kpi">
            <b>{status ? (status.uptime ? `${status.uptime}%` : '—') : '99.98%'}</b>
            <span>uptime, 90 days</span>
          </div>
        </div>
      </div>
      <div className="ecg" aria-hidden="true">
        <div className="grid" />
        <svg viewBox="0 0 2000 96" preserveAspectRatio="none">
          <defs>
            <linearGradient id="ecgGrad" x1="0" x2="1">
              <stop offset="0" style={{ stopColor: '#ff8a5c' }} />
              <stop offset=".35" style={{ stopColor: '#ff5c8a' }} />
              <stop offset=".7" style={{ stopColor: '#7a8cff' }} />
              <stop offset="1" style={{ stopColor: '#22a861' }} />
            </linearGradient>
          </defs>
          <path d={ecg} />
        </svg>
      </div>
      <div className="foot">
        <span>agent runtime heartbeat · one beat per completed agent step</span>
        <span>{clock ? `${clock.toISOString().slice(11, 19)} UTC` : 'UTC'}</span>
      </div>
    </div>
  )
}
