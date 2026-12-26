import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { DAYS, LEVEL_COLOR, LEVEL_LABEL, dayLabel, history, type Component } from './status.data'

const STATE = { ok: 'Working', deg: 'Degraded', part: 'Partial outage', maj: 'Major outage', mnt: 'Maintenance' } as const

/** One component: its state, 90 days of uptime bars with a tooltip per day, and the uptime figure. */
export function UptimeRow({ c }: { c: Component }) {
  const { days, uptime } = useMemo(() => history(c), [c])
  const bars = useRef<HTMLDivElement>(null)
  const spans = useRef<(HTMLSpanElement | null)[]>([])
  const [cur, setCur] = useState(-1)
  // The tooltip keeps the last day it showed while it fades out.
  const [tip, setTip] = useState({ day: -1, left: 0 })

  const show = (i: number) => {
    setCur(i)
    const box = bars.current, s = spans.current[i]
    if (i < 0 || !box || !s) return
    const r = s.getBoundingClientRect(), br = box.getBoundingClientRect()
    setTip({ day: i, left: Math.max(120, Math.min(br.width - 120, r.left - br.left + r.width / 2)) })
  }
  const onKey = (e: KeyboardEvent) => {
    // On phones only the last 45 days are drawn.
    const first = spans.current[0]
    const min = first && getComputedStyle(first).display === 'none' ? 45 : 0
    const from = cur < 0 ? DAYS - 1 : cur
    const k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (k) {
      e.preventDefault()
      show(Math.max(min, Math.min(DAYS - 1, from + k)))
    }
    if (e.key === 'Home') {
      e.preventDefault()
      show(min)
    }
    if (e.key === 'End') {
      e.preventDefault()
      show(DAYS - 1)
    }
  }
  const day = tip.day >= 0 ? days[tip.day] : undefined

  return (
    <div className="comp">
      <div className="top">
        <b>{c.name}</b>
        <small>{c.about}</small>
        <span className="st">
          <i style={c.state && c.state !== 'ok' ? { background: `var(--${c.state})` } : undefined} />
          {STATE[c.state ?? 'ok']}
        </span>
      </div>
      <div
        ref={bars}
        className="bars"
        tabIndex={0}
        role="group"
        aria-label={`${c.name}: 90 days, ${uptime === null ? 'no data yet' : `${uptime}% uptime`}. Use left and right arrow keys to read each day.`}
        onMouseLeave={() => document.activeElement !== bars.current && show(-1)}
        onFocus={() => show(cur < 0 ? DAYS - 1 : cur)}
        onBlur={() => show(-1)}
        onKeyDown={onKey}
      >
        {days.map((d, i) => (
          <span
            key={i}
            ref={(el) => {
              spans.current[i] = el
            }}
            className={[d.level === 'ok' ? '' : d.level, i === cur ? 'hot' : ''].filter(Boolean).join(' ') || undefined}
            onMouseEnter={() => show(i)}
          />
        ))}
        <div className={cur >= 0 ? 'tip on' : 'tip'} role="status" aria-live="polite" style={{ left: tip.left }}>
          {day && (
            <>
              <b>{dayLabel(tip.day, c.end)}</b>
              <em>
                <i style={{ background: LEVEL_COLOR[day.level] }} />
                {LEVEL_LABEL[day.level]}
              </em>
              <small>{day.level === 'none' ? 'Checks started later' : day.title ? `${day.title} · ${day.minutes} min` : 'Every check passed'}</small>
            </>
          )}
        </div>
      </div>
      <div className="scale">
        <span className="from90">90 days ago</span>
        <span className="from45">45 days ago</span>
        <span className="line" />
        <b>{uptime === null ? 'No data yet' : `${uptime}% uptime`}</b>
        <span className="line" />
        <span>Today</span>
      </div>
    </div>
  )
}
