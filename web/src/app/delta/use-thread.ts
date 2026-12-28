// Keeps the open task's shared thread live: listens to the workspace's live
// channel for this task's thread events and reloads just what changed (one
// request per burst), and tells the others "I'm here" every half minute
// with where this page looks (for Follow).
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listen } from '@/lib/live'
import { queryClient } from '@/lib/query'
import { thread, threadQuery, type Focus } from './api'

const BEAT = 30_000

/** Where this page looks now, read by the heartbeat (set by the review panel). */
export const focusNow: { current: Focus | null } = { current: null }

/** What each live event makes stale. Text the agent is typing changes nothing saved. */
function follow(id: string, ws: string): () => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const later = (name: string) => {
    clearTimeout(timers.get(name))
    timers.set(
      name,
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: [name, id] }), 200),
    )
  }
  const stop = listen(ws, (e) => {
    // The task started, stopped or waits: the open page looks at its run.
    if (e.type === 'resync' || (/^task\.(started|state|updated|failed|needs_person|ready_for_review)$/.test(e.type) && (e.data?.id === id || e.data?.task === id))) later('team')
    if (e.type === 'resync') {
      later('thread')
      later('thread-comments')
      return
    }
    if (!e.type.startsWith('thread.') || e.type === 'thread.typing' || e.data?.task !== id) return
    const kind = e.type === 'thread.event' ? (e.data?.event as { kind?: string } | undefined)?.kind : undefined
    later('thread')
    if (e.type === 'thread.comment' || kind === 'comment') later('thread-comments')
    if (e.type === 'thread.event') {
      later('thread-events')
      later('thread-credits')
    }
    if (e.type === 'thread.step') {
      later('thread-steps')
      later('thread-blame')
      later('conversation')
    }
    // The agent read the thread: its message is now in the transcript.
    if (e.type === 'thread.delivered') {
      later('conversation')
      later('thread-comments')
    }
    // A teammate saved a file: the panels show it.
    if (kind === 'file.edited') {
      void queryClient.invalidateQueries({ predicate: (x) => ['files', 'changes', 'new-file', 'thread-blame'].includes(x.queryKey[0] as string) && x.queryKey[1] === id })
    }
  })
  return () => {
    stop()
    for (const t of timers.values()) clearTimeout(t)
  }
}

/** "I'm here": now, every half minute while the tab is visible, and when it comes back into view. */
function beatFor(id: string): () => void {
  let last = ''
  const beat = (force = false) => {
    if (document.visibilityState !== 'visible') return
    const f = JSON.stringify(focusNow.current)
    if (!force && f === last) return
    last = f
    void thread.presence(id, focusNow.current).catch(() => undefined)
  }
  beat(true)
  const t = setInterval(() => beat(true), BEAT)
  // Focus changes go out within a couple of seconds.
  const f = setInterval(() => beat(false), 2000)
  const vis = () => beat(true)
  document.addEventListener('visibilitychange', vis)
  return () => {
    clearInterval(t)
    clearInterval(f)
    document.removeEventListener('visibilitychange', vis)
  }
}

// Several parts of the page read the same thread (the top bar, the box, the
// room). They share one listener and one heartbeat, whoever came first.
const open = new Map<string, { users: number; stop: () => void }>()

function share(id: string, ws: string): () => void {
  let o = open.get(id)
  if (!o) {
    const stops = [follow(id, ws), beatFor(id)]
    o = { users: 0, stop: () => stops.forEach((s) => s()) }
    open.set(id, o)
  }
  const mine = o
  mine.users++
  return () => {
    if (--mine.users > 0) return
    mine.stop()
    open.delete(id)
  }
}

export function useThread(id: string | undefined) {
  const q = useQuery({ ...threadQuery(id ?? ''), enabled: !!id })
  const ws = q.data?.workspaceId
  useEffect(() => (id && ws ? share(id, ws) : undefined), [id, ws])
  return q
}
