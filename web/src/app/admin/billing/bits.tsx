// Small pieces the billing page repeats: icons, skeleton bars and a toast
// that can carry a link.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { KitLayer } from '@/app/ui-kit/layer'

export const Svg = ({ size = 16, sw = 1.6, fill, children }: { size?: number; sw?: number; fill?: boolean; children: ReactNode }) =>
  fill ? (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      {children}
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={sw} aria-hidden>
      {children}
    </svg>
  )

export const Skel = ({ w, h }: { w?: number | string; h: number }) => <span className="skel" style={{ width: w, height: h }} />

/** The design's toast; a message can hold a link (shown 4.2 s then). */
export function useBillingToast() {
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
      <div className={'toast bil-toast' + (on ? ' on' : '')} role="status" aria-live="polite">
        {typeof msg === 'string' ? <span>{msg}</span> : msg}
      </div>
    </KitLayer>
  )
  return [node, toast] as const
}
export type Toast = ReturnType<typeof useBillingToast>[1]
