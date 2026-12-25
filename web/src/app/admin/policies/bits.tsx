// Small pieces the policies page repeats: rich text, the design's icons and
// a toast that can carry a link.
import { Link } from '@tanstack/react-router'
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'
import { route } from '@/app/org/routes'
import type { Rich } from './policies.data'

/** Rich text from the data and the checker: words, monospaced names, links. */
export function RichText({ r, monoSize }: { r: Rich; monoSize?: number }) {
  return (
    <>
      {r.map((s, i) =>
        typeof s === 'string' ? (
          <Fragment key={i}>{s}</Fragment>
        ) : 'mono' in s ? (
          <span key={i} className="mono" style={monoSize ? { fontSize: monoSize } : undefined}>
            {s.mono}
          </span>
        ) : (
          <Link key={i} to={route(s.to)}>
            {s.text}
          </Link>
        ),
      )}
    </>
  )
}

export const ICON = {
  yes: (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  ),
  no: (
    <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  ),
  mid: (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
      <path d="M4 8h8" />
    </svg>
  ),
  lock: (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <rect x="3" y="7" width="10" height="7" rx="2" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
    </svg>
  ),
  chev: (
    <svg className="chev" width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  ),
  warn: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M8 2l6.5 11.5h-13z" />
      <path d="M8 6.5v3M8 11.6v.1" />
    </svg>
  ),
  shield: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
    </svg>
  ),
  plus: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M8 3v10M3 8h10" />
    </svg>
  ),
  arrow: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />
    </svg>
  ),
}

/** A skeleton bar (the design's .skel). */
export const Skel = ({ h, w }: { h: number; w: number | string }) => <span className="skel" style={{ height: h, width: w }} />

/**
 * The design's toast, here with room for a link after the words
 * ("Saved 2 changes. See it in the audit log"). Plain messages stay 2.6 s,
 * messages with a link 4.2 s, as designed.
 */
export function useRichToast() {
  const [msg, setMsg] = useState<ReactNode>(null)
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const toast = useCallback((m: ReactNode, ms = 2600) => {
    setMsg(m)
    requestAnimationFrame(() => requestAnimationFrame(() => setOn(true)))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOn(false), ms)
  }, [])
  const node = msg !== null && (
    <KitLayer>
      <div className={'toast pol-toast' + (on ? ' on' : '')} role="status" aria-live="polite">
        {typeof msg === 'string' ? <span>{msg}</span> : msg}
      </div>
    </KitLayer>
  )
  return [node, toast] as const
}
