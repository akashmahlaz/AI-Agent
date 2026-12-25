// The relay's moving parts: where each running task is (and where its dot is
// drawn, which can lag behind while it flies over), which providers are
// failing, the drill and its log. Dots fly with a FLIP animation: the old
// position is measured just before the move and played back from there.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import { TASKS, type CompanyKey, type RunningTask } from './providers.data'

/** A key id, or 'wait' for the tray of tasks with nowhere to go. */
export type Place = string
export type Places = Record<number, Place>

export interface LogLine {
  id: number
  time: ReactNode
  cls?: 'r' | 'g'
  text: ReactNode
}

/** Where a task runs: the first healthy key open to its group, or its pinned endpoint. */
export function home(t: RunningTask, keys: CompanyKey[], failed: string[]): Place {
  if (t.pin) {
    const k = keys.find((x) => x.p === 'kh')
    return k && !failed.includes(k.id) ? k.id : 'wait'
  }
  const k = keys.find((x) => !failed.includes(x.id) && x.groups.includes(t.g))
  return k ? k.id : 'wait'
}

/** Every task's place; with no company keys nothing runs on them, so nothing is placed. */
export const placeAll = (keys: CompanyKey[], failed: string[]): Places => (keys.length ? Object.fromEntries(TASKS.map((t) => [t.i, home(t, keys, failed)])) : {})

let lineId = 0
export const logLine = (time: ReactNode, text: ReactNode, cls?: 'r' | 'g'): LogLine => ({ id: ++lineId, time, text, cls })

export function useRelay() {
  // at: where each task is now (counts follow it); vis: where its dot is drawn.
  const [at, setAt] = useState<Places>({})
  const [vis, setVis] = useState<Places>({})
  const [log, setLog] = useState<LogLine[]>([])
  const dots = useRef(new Map<number, HTMLElement>())
  const flying = useRef(new Map<number, DOMRect>())
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  // Drawing order inside a pool: a dot that arrives goes to the end, as an
  // appended element does in the design.
  const seq = useRef(new Map<number, number>())
  const nextSeq = useRef(TASKS.length)
  const atRef = useRef(at)
  atRef.current = at

  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  /** Run f after ms (at once when motion is reduced); cleared by clear(). */
  const later = useCallback((ms: number, f: () => void, keepDelay = false) => {
    timers.current.push(setTimeout(f, reducedMotion() && !keepDelay ? 0 : ms))
  }, [])
  const clear = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }, [])

  const dotRef = useCallback((i: number) => (el: HTMLElement | null) => {
    if (el) dots.current.set(i, el)
    else dots.current.delete(i)
  }, [])

  // Play each moved dot back from where it was.
  useLayoutEffect(() => {
    if (!flying.current.size) return
    for (const [i, a] of flying.current) {
      const d = dots.current.get(i)
      if (!d) continue
      const b = d.getBoundingClientRect()
      d.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scale(1.4)` }, { transform: 'none' }], { duration: 760, easing: 'cubic-bezier(.5,0,.2,1)' })
    }
    flying.current.clear()
  }, [vis])

  /** Put every task where it belongs, without animation. */
  const place = useCallback((next: Places) => {
    seq.current = new Map(TASKS.map((t) => [t.i, t.i]))
    setAt(next)
    setVis(next)
  }, [])

  /** Move the tasks whose home changed; dots fly one after another when animate. Returns the moves. */
  const reroute = useCallback(
    (keys: CompanyKey[], failed: string[], animate: boolean) => {
      if (!keys.length) {
        atRef.current = {}
        setAt({})
        setVis({})
        return []
      }
      const cur = atRef.current
      const moved: [RunningTask, Place, Place][] = []
      const next: Places = { ...cur }
      for (const t of TASKS) {
        const h = home(t, keys, failed)
        if (h !== cur[t.i]) {
          moved.push([t, cur[t.i] ?? 'wait', h])
          next[t.i] = h
        }
      }
      atRef.current = next
      setAt(next)
      if (!animate) {
        moved.forEach(([t]) => seq.current.set(t.i, nextSeq.current++))
        setVis(next)
      } else
        moved.forEach(([t, , h], i) =>
          later(
            i * 55,
            () => {
              const d = dots.current.get(t.i)
              if (d && !reducedMotion()) flying.current.set(t.i, d.getBoundingClientRect())
              seq.current.set(t.i, nextSeq.current++)
              setVis((v) => ({ ...v, [t.i]: h }))
            },
            true,
          ),
        )
      return moved
    },
    [later],
  )

  /** The tasks drawn in a pool, in arrival order. */
  const inPool = useCallback((id: Place) => TASKS.filter((t) => vis[t.i] === id).sort((a, b) => (seq.current.get(a.i) ?? a.i) - (seq.current.get(b.i) ?? b.i)), [vis])

  return { at, vis, log, setLog, place, reroute, later, clear, dotRef, inPool }
}
