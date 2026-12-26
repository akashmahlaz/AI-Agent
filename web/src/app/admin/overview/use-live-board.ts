// The live sandbox board's story, as the design tells it: every 3.2 seconds
// one thing happens, in turn. A running task becomes ready for review; a
// person opens the pull request for a ready one and its sandbox is wiped;
// a new task starts in a fresh sandbox. Pausing, a hidden tab and reduced
// motion slow or stop it. Sample data until the server streams real runs.
import { useCallback, useEffect, useRef, useState } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import { GROUPS } from '@/app/org/data'
import { NEXT, READY, RUNNING } from './overview.data'

export interface LiveTask {
  id: number
  /** The group's key: a sample GroupId, or a live group's id ('none' for no group). */
  g: string
  /** Live: the task's id, for its links. */
  uid?: string
  t: string
  r: string
  by: string
  /** Minutes it has been working. */
  m: number
  st: 'run' | 'ready'
  /** Which two of the four agent dots pulse (NaN for a task seeded as ready). */
  busy: number
  /** Animating in or out. */
  phase?: 'enter' | 'leave'
}

/** What the ticker says: a message made of plain and bold parts. */
export type Tick = (string | { b: string } | { mono: string })[]

type Lanes = Record<string, number[]>
const emptyLanes = (): Lanes => Object.fromEntries(GROUPS.map((g) => [g.id as string, []]))

/** A task from the server's overview (GET /workspaces/{id}/overview → board). */
export interface ServerTask {
  id: string
  t: string
  r: string
  by: string
  g: string | null
  m: number
  st: 'run' | 'ready'
  busy: string[]
}
const AGENT_I: Record<string, number> = { P: 0, C: 1, T: 2, R: 3 }
const first = (name: string) => name.split(' ')[0]!

export function useLiveBoard() {
  // The design keeps its counters across reseeds (switching states and back),
  // so the agent dots and the story carry on where they were.
  const seq = useRef(0)
  const step = useRef(0)
  const nextI = useRef(0)
  const [tasks, setTasks] = useState<LiveTask[]>([])
  // Each lane's order on screen; `tasks` keeps the design's own order, which
  // decides which task the story picks next.
  const [lanes, setLanes] = useState<Lanes>(emptyLanes)
  const [tick, setTick] = useState<{ msg: Tick; n: number }>({ msg: ['Watching every sandbox in Kirana Labs.'], n: 0 })
  const [paused, setPaused] = useState(false)
  const live = useRef({ tasks, lanes, paused })
  live.current = { tasks, lanes, paused }
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.current.delete(t)
      fn()
    }, ms)
    timers.current.add(t)
  }
  const interval = useRef<ReturnType<typeof setInterval>>(undefined)

  const say = useCallback((msg: Tick) => setTick((t) => ({ msg, n: t.n + 1 })), [])

  const commit = (t: LiveTask[], l: Lanes) => {
    live.current = { ...live.current, tasks: t, lanes: l }
    setTasks(t)
    setLanes(l)
  }

  const beat = () => {
    const { tasks: cur, lanes: order, paused: p } = live.current
    if (p || document.hidden) return
    const s = ++step.current
    if (s % 3 === 1) {
      const runs = cur.filter((k) => k.st === 'run')
      const k = runs[(s * 7) % runs.length]
      if (!k) return
      const lane = (order[k.g] ?? []).filter((id) => id !== k.id)
      commit(
        cur.map((x) => (x === k ? { ...x, st: 'ready' } : x)),
        { ...order, [k.g]: [...lane, k.id] },
      )
      say([{ b: k.t }, ` is ready for review. The Reviewer agent signed off; it waits for ${first(k.by)}.`])
    } else if (s % 3 === 2) {
      const readies = cur.filter((k) => k.st === 'ready')
      const k = readies[(s * 5) % readies.length]
      if (!k) return
      commit(
        cur.map((x) => (x === k ? { ...x, phase: 'leave' } : x)),
        order,
      )
      later(() => {
        const { tasks: now, lanes: o } = live.current
        commit(
          now.filter((x) => x.id !== k.id),
          { ...o, [k.g]: (o[k.g] ?? []).filter((id) => id !== k.id) },
        )
      }, 380)
      say([{ b: first(k.by) }, ` opened pull request #${480 + s} in `, { mono: k.r }, '. The sandbox for ', { b: k.t }, ' is wiped.'])
    } else {
      const [g, t, r, by] = NEXT[nextI.current++ % NEXT.length]!
      const id = seq.current++
      const k: LiveTask = { id, g, t, r, by, m: 0, st: 'run', busy: seq.current % 4, phase: 'enter' }
      const lane = order[g] ?? []
      const firstReady = lane.findIndex((i) => cur.find((x) => x.id === i)?.st === 'ready')
      const nextLane = firstReady < 0 ? [...lane, id] : [...lane.slice(0, firstReady), id, ...lane.slice(firstReady)]
      commit([...cur, k], { ...order, [g]: nextLane })
      // Two frames later the box drops its entering style and eases in.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const { tasks: now, lanes: o } = live.current
          commit(
            now.map((x) => (x.id === id ? { ...x, phase: undefined } : x)),
            o,
          )
        }),
      )
      say([{ b: first(by) }, ' started ', { b: t }, '. A fresh sandbox spun up for it with no network.'])
    }
  }
  const beatRef = useRef(beat)
  beatRef.current = beat

  /** Fills the lanes with the sample tasks and starts the story. */
  const start = useCallback(() => {
    clearInterval(interval.current)
    const t: LiveTask[] = []
    const l = emptyLanes()
    for (const g of GROUPS) {
      for (const [title, r, by, m] of RUNNING[g.id]) {
        const id = seq.current++
        t.push({ id, g: g.id, t: title, r, by, m, st: 'run', busy: seq.current % 4 })
        l[g.id]!.push(id)
      }
      for (const [title, r, by] of READY[g.id]) {
        const id = seq.current++
        t.push({ id, g: g.id, t: title, r, by, m: 30 + (seq.current % 20), st: 'ready', busy: NaN })
        l[g.id]!.push(id)
      }
    }
    commit(t, l)
    say(['Watching every sandbox in Kirana Labs.'])
    interval.current = setInterval(() => beatRef.current(), reducedMotion() ? 6000 : 3200)
  }, [say])

  /**
   * Live: the workspace's real tasks in their groups' lanes; the story stops
   * and the ticker says what the live channel reports (`say`).
   */
  const load = useCallback((list: ServerTask[], groups: string[], hello?: string) => {
    clearInterval(interval.current)
    const prev = new Map(live.current.tasks.filter((k) => k.uid).map((k) => [k.uid!, k.id]))
    const t: LiveTask[] = []
    const l: Lanes = Object.fromEntries(groups.map((g) => [g, []]))
    for (const s of list) {
      const g = s.g ?? 'none'
      const id = prev.get(s.id) ?? seq.current++
      const first = s.busy.map((k) => AGENT_I[k]).find((i) => i !== undefined)
      t.push({ id, uid: s.id, g, t: s.t, r: s.r, by: s.by, m: s.m, st: s.st, busy: s.st === 'ready' || first === undefined ? NaN : first })
      ;(l[g] ??= []).push(id)
    }
    // Working first, then ready, in each lane.
    for (const g of Object.keys(l)) l[g]!.sort((a, b) => Number(t.find((x) => x.id === a)?.st === 'ready') - Number(t.find((x) => x.id === b)?.st === 'ready'))
    commit(t, l)
    if (hello) say([hello])
  }, [say])

  /** Stops the story (another state is showing). */
  const stop = useCallback(() => clearInterval(interval.current), [])

  useEffect(() => {
    const pending = timers.current
    return () => {
      clearInterval(interval.current)
      pending.forEach(clearTimeout)
    }
  }, [])

  return { tasks, lanes, tick, say, paused, setPaused, start, stop, load }
}
