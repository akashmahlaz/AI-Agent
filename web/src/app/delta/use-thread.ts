// Keeps the open task's shared thread live: listens to the workspace's live
// channel for this task's thread events and reloads just what changed (one
// request per burst), and tells the others "I'm here" every half minute
// with where this page looks (for Follow).
import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listen } from '@/lib/live'
import { queryClient } from '@/lib/query'
import { thread, threadQuery, type Focus } from './api'

const BEAT = 30_000

/** Where this page looks now, read by the heartbeat (set by the review panel). */
export const focusNow: { current: Focus | null } = { current: null }

export function useThread(id: string | undefined) {
  const q = useQuery({ ...threadQuery(id ?? ''), enabled: !!id })
  const ws = q.data?.workspaceId
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    if (!id || !ws) return
    const later = (key: readonly unknown[]) => {
      const k = JSON.stringify(key)
      clearTimeout(timers.current.get(k))
      timers.current.set(
        k,
        setTimeout(() => void queryClient.invalidateQueries({ queryKey: key }), 200),
      )
    }
    const stop = listen(ws, (e) => {
      if (e.type === 'resync') {
        later(['thread', id])
        later(['thread-comments', id])
        return
      }
      if (!e.type.startsWith('thread.') || e.data?.task !== id) return
      later(['thread', id])
      if (e.type === 'thread.comment' || (e.type === 'thread.event' && (e.data?.event as { kind?: string } | undefined)?.kind === 'comment')) later(['thread-comments', id])
      if (e.type === 'thread.event') {
        later(['thread-events', id])
        later(['thread-credits', id])
      }
      if (e.type === 'thread.step') {
        later(['thread-steps', id])
        later(['thread-blame', id])
        later(['conversation', id])
      }
      // The agent read the thread: its message is now in the transcript.
      if (e.type === 'thread.delivered') {
        later(['conversation', id])
        later(['thread-comments', id])
      }
      // A teammate saved a file: the panels show it.
      if (e.type === 'thread.event' && (e.data?.event as { kind?: string } | undefined)?.kind === 'file.edited') {
        void queryClient.invalidateQueries({ predicate: (x) => ['files', 'changes', 'new-file', 'thread-blame'].includes(x.queryKey[0] as string) && x.queryKey[1] === id })
      }
    })
    const all = timers.current
    return () => {
      stop()
      for (const t of all.values()) clearTimeout(t)
      all.clear()
    }
  }, [id, ws])

  // "I'm here": now, every half minute while the tab is visible, and when
  // it comes back into view.
  useEffect(() => {
    if (!id || !q.data) return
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
    // Starts once the thread is known; q.data changes don't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !!q.data])

  return q
}
