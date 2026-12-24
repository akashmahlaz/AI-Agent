import { useCallback, useEffect, useRef, useState } from 'react'
import { reducedMotion } from '../util'

/**
 * A counter per highlighted element of the preview. Bumping it remounts the
 * element (as its key) with the `hl` class, which replays the glow. With
 * reduced motion nothing is bumped, as in the design.
 */
export function useBumps<K extends string>() {
  const [counts, setCounts] = useState<Partial<Record<K, number>>>({})
  const bump = useCallback((k: K) => {
    if (reducedMotion()) return
    setCounts((c) => ({ ...c, [k]: (c[k] ?? 0) + 1 }))
  }, [])
  return [counts, bump] as const
}

/**
 * The Planner "reading" a picked repository: its tags appear one by one,
 * then it's done. Starts again whenever `key` changes.
 */
export function useScan(key: string | null, tags: number) {
  const [state, setState] = useState({ shown: 0, done: false })
  useEffect(() => {
    if (!key) return
    if (reducedMotion()) {
      setState({ shown: tags, done: true })
      return
    }
    setState({ shown: 0, done: false })
    const ts = Array.from({ length: tags }, (_, i) => setTimeout(() => setState((s) => ({ ...s, shown: i + 1 })), 400 + i * 260))
    ts.push(setTimeout(() => setState((s) => ({ ...s, done: true })), 600 + tags * 260))
    return () => ts.forEach(clearTimeout)
  }, [key, tags])
  return state
}

/** Seconds since `on` turned true, counting from 1, for the "Thinking… 1s" line. */
export function useSeconds(on: boolean) {
  const [s, setS] = useState(1)
  const t = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  useEffect(() => {
    if (!on) return
    setS(1)
    t.current = setInterval(() => setS((x) => x + 1), 1000)
    return () => clearInterval(t.current)
  }, [on])
  return s
}
