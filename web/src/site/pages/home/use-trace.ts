import { useEffect, useState } from 'react'
import { type Step, TRACE } from './home.data'

export type FeedItem = { key: number; who: Step; text?: string; time?: string }

const MAX_POSTS = 7
const now = () => new Date().toTimeString().slice(0, 5)

/**
 * Plays the agent's work in the hero window: a typing indicator, then the
 * line, one step after another, then a pause and the whole thing again.
 */
export function useTrace() {
  const [items, setItems] = useState<FeedItem[]>([])
  const [progress, setProgress] = useState(0)
  const [minutes, setMinutes] = useState(12)

  useEffect(() => {
    let key = 0
    const n = TRACE.length
    const line = (k: number) => TRACE[k % n] as readonly [Step, string]
    const timers: number[] = []
    const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
    const post = (who: Step, text: string) =>
      setItems((cur) => [...cur.filter((x) => x.text !== undefined), { key: ++key, who, text, time: now() }].slice(-MAX_POSTS))

    const clock = window.setInterval(() => setMinutes((m) => m + 1), 9000)

    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      TRACE.slice(0, 6).forEach(([who, text]) => post(who, text))
      return () => clearInterval(clock)
    }

    let i = 0
    const tick = () => {
      const [who, text] = line(i)
      post(who, text)
      setProgress(((i % n) + 1) / n)
      i++
      if (i % n === 0) {
        later(() => {
          setItems([])
          setProgress(0)
          tick()
        }, 3200)
        return
      }
      const next = line(i)[0]
      later(() => setItems((cur) => [...cur, { key: ++key, who: next }]), 700)
      later(tick, 2100)
    }
    later(tick, 900)

    return () => {
      timers.forEach(clearTimeout)
      clearInterval(clock)
    }
  }, [])

  return { items, progress, minutes }
}
