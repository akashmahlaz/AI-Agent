import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { DAYS, WEEK } from './careers.data'

const pct = (h: number) => `${(h / 24) * 100}%`
const fmt = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`

/** "A typical week, in your own time zone", with a line at the visitor's current time. */
export function Week() {
  const [now] = useState(() => new Date())
  const today = (now.getDay() + 6) % 7
  const hour = now.getHours() + now.getMinutes() / 60
  const gridRef = useRef<HTMLDivElement>(null)
  const todayRef = useRef<HTMLDivElement>(null)
  const [line, setLine] = useState<CSSProperties>({})

  // The line is placed over today's row by measuring it, as rows change height with the screen.
  useLayoutEffect(() => {
    const place = () => {
      const g = gridRef.current?.getBoundingClientRect()
      const r = todayRef.current?.getBoundingClientRect()
      if (!g || !r) return
      setLine({ left: r.left - g.left + (r.width * hour) / 24 - 1, top: r.top - g.top - 6, height: r.height + 12, bottom: 'auto' })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [hour])

  // Rows finish laying out once fonts load; place the line again then.
  useEffect(() => {
    document.fonts?.ready.then(() => window.dispatchEvent(new Event('resize')))
  }, [])

  const day = WEEK[today]!
  const running = day.runs.filter((x) => hour >= x.s && hour < x.e).length
  const working = day.blocks.some((x) => x.k !== 'off' && hour >= x.s && hour < x.e)

  return (
    <div className="glass week reveal" aria-labelledby="wk-h">
      <div className="wk-head">
        <h2 id="wk-h">A typical week, in your own time zone</h2>
        <span className="now">
          <i />
          {DAYS[today]} {fmt(hour)} · {working ? 'people at work' : 'people off'}
          {running ? ` · ${running} task${running > 1 ? 's' : ''} running` : ''}
        </span>
      </div>
      <div
        className="grid"
        ref={gridRef}
        role="img"
        aria-label="A week calendar. People work roughly 10:00 to 18:00 on weekdays with Wednesday free of meetings and weekends off. Agent tasks run overnight while people rest."
      >
        {WEEK.map((d, i) => [
          <span key={`l${i}`} className={i === today ? 'day today' : 'day'}>
            {DAYS[i]}
          </span>,
          <div key={`r${i}`} className="row night" ref={i === today ? todayRef : undefined}>
            {d.blocks.map((x, k) => (
              <span
                key={`b${k}`}
                className={`blk ${x.k}`}
                style={{ left: pct(x.s), width: `calc(${pct(x.e - x.s)} - 2px)` }}
                title={x.t ? `${x.t}, ${fmt(x.s)}–${fmt(x.e)}` : ''}
              >
                {x.e - x.s >= 1.6 || x.k === 'off' ? x.t : ''}
              </span>
            ))}
            {d.runs.map((x, k) => (
              <span key={`a${k}`} className={`bar ${x.k}${x.low ? ' b2' : ''}`} style={{ left: pct(x.s), width: pct(x.e - x.s) }} />
            ))}
          </div>,
        ])}
        <div className="axis">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
        <span className="nowline" style={line} />
      </div>
      <div className="legend" aria-hidden="true">
        <span>
          <i style={{ background: '#ffd9c7' }} />
          Focus time
        </span>
        <span>
          <i style={{ background: '#e3dcff' }} />
          Together: pairing, review, demos
        </span>
        <span>
          <i style={{ background: 'linear-gradient(90deg,#8fa8ff,#ff9cc0,#7fd1a0)' }} />
          Agent tasks running in the cloud
        </span>
        <span>
          <i style={{ background: '#6f7fff1f' }} />
          Night
        </span>
      </div>
      <div className="caption">
        <div>
          <b>The tasks run overnight. People don't.</b>We start work before we log off and review it in the morning. Nobody is paid to watch a progress bar.
        </div>
        <div>
          <b>Wednesdays have no meetings</b>One full day each week belongs to deep work, across every team.
        </div>
        <div>
          <b>Weekends are off</b>On-call rotates weekly, is paid, and comes with a day off afterwards.
        </div>
      </div>
    </div>
  )
}
