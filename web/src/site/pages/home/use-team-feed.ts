import { useEffect, useState } from 'react'
import { type Agent, TEAM_SCRIPT } from './home.data'

export type FeedItem = { key: number; who: Agent; text?: string; time?: string }

const MAX_POSTS = 7
const now = () => new Date().toTimeString().slice(0, 5)

/**
 * Plays the team conversation in the hero window: a typing indicator, then the
 * message, one agent after another, then a pause and the whole thing again.
 */
export function useTeamFeed() {
  const [items, setItems] = useState<FeedItem[]>([])
  const [progress, setProgress] = useState(0)
  const [minutes, setMinutes] = useState(12)

  useEffect(() => {
    let key = 0
    const n = TEAM_SCRIPT.length
    const line = (k: number) => TEAM_SCRIPT[k % n] as readonly [Agent, string]
    const timers: number[] = []
    const later = (f: () => void, ms: number) => timers.push(window.setTimeout(f, ms))
    const post = (who: Agent, text: string) =>
      setItems((cur) => [...cur.filter((x) => x.text !== undefined), { key: ++key, who, text, time: now() }].slice(-MAX_POSTS))

    const clock = window.setInterval(() => setMinutes((m) => m + 1), 9000)

    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      TEAM_SCRIPT.slice(0, 6).forEach(([who, text]) => post(who, text))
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
