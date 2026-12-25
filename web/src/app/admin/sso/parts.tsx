// Small pieces the single sign-on page repeats: timers for its step-by-step
// moments, and the read-only field with a Copy button.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'

/**
 * Timers that stop when the component goes away (or on clear()).
 * `wait(ms)` resolves after ms (at most 60ms with reduced motion, as the
 * design does); a cleared wait never resolves, so a sequence just stops.
 */
export function useTimers() {
  const ids = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const set = ids.current
    return () => {
      set.forEach(clearTimeout)
      set.clear()
    }
  }, [])
  return useMemo(() => {
    const later = (fn: () => void, ms: number) => {
      const t = setTimeout(() => {
        ids.current.delete(t)
        fn()
      }, ms)
      ids.current.add(t)
    }
    const wait = (ms: number) => new Promise<void>((r) => later(r, reducedMotion() ? Math.min(ms, 60) : ms))
    const clear = () => {
      ids.current.forEach(clearTimeout)
      ids.current.clear()
    }
    return { later, wait, clear }
  }, [])
}

/** A value in a mono box with a Copy button that says Copied for a moment. */
export function CopyField({ value, style }: { value: string; style?: CSSProperties }) {
  const [ok, setOk] = useState(false)
  const { later, clear } = useTimers()
  const copy = () => {
    navigator.clipboard?.writeText(value).catch(() => {})
    clear()
    setOk(true)
    later(() => setOk(false), 1400)
  }
  return (
    <div className="copyf" style={style}>
      <code>{value}</code>
      <button type="button" className={ok ? 'ok' : undefined} onClick={copy}>
        {ok ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
