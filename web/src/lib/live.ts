import { API_URL, api, getToken } from './api'

// The workspace's live channel (GET /workspaces/{id}/events): one stream
// per tab, however many parts of the page listen (the board, the inbox and
// the sidebar badge share it). It reconnects on its own with a growing
// pause; listeners hear `open` and `lost` so a page can say when it is
// behind, and `resync` when they should reload what they show.

export interface LiveEvent {
  type: string
  data?: Record<string, unknown>
}

type Listener = (e: LiveEvent) => void

interface Channel {
  listeners: Set<Listener>
  ctrl: AbortController
  open: boolean
}

const channels = new Map<string, Channel>()

async function run(ws: string, ch: Channel) {
  let attempt = 0
  while (!ch.ctrl.signal.aborted) {
    try {
      const res = await fetch(`${API_URL}/workspaces/${ws}/events`, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}`, Accept: 'text/event-stream' },
        signal: ch.ctrl.signal,
      })
      if (!res.ok || !res.body) throw new Error(`live ${res.status}`)
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += value
        const frames = buf.split('\n\n')
        buf = frames.pop() ?? ''
        for (const frame of frames) {
          let data = ''
          for (const line of frame.split('\n')) if (line.startsWith('data:')) data += line.slice(5).trimStart()
          if (!data || data === 'ping') continue
          let ev: LiveEvent
          try {
            ev = JSON.parse(data) as LiveEvent
          } catch {
            continue
          }
          if (ev.type === 'hello') {
            // Back after a drop: what changed meanwhile is reloaded.
            const was = ch.open
            ch.open = true
            attempt = 0
            emit(ch, { type: 'open' })
            if (!was) emit(ch, { type: 'resync' })
            continue
          }
          emit(ch, ev)
        }
      }
    } catch {
      /* dropped or refused: wait and try again */
    }
    if (ch.ctrl.signal.aborted) return
    if (ch.open) {
      ch.open = false
      emit(ch, { type: 'lost' })
    }
    attempt++
    await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5))))
  }
}

function emit(ch: Channel, e: LiveEvent) {
  for (const l of ch.listeners) l(e)
}

/** Listens to the workspace's live events; returns the stop function. */
export function listen(ws: string, fn: Listener): () => void {
  let ch = channels.get(ws)
  if (!ch) {
    // A fresh channel counts as open until it says otherwise, so the first
    // hello doesn't ask everyone to reload what they just loaded.
    ch = { listeners: new Set(), ctrl: new AbortController(), open: true }
    channels.set(ws, ch)
    void run(ws, ch)
  }
  ch.listeners.add(fn)
  const c = ch
  return () => {
    c.listeners.delete(fn)
    if (c.listeners.size === 0) {
      c.ctrl.abort()
      channels.delete(ws)
    }
  }
}

/** Drops the stream and connects again now (the board's Reconnect). */
export function reconnect(ws: string) {
  const ch = channels.get(ws)
  if (!ch) return
  const listeners = ch.listeners
  ch.ctrl.abort()
  const next: Channel = { listeners, ctrl: new AbortController(), open: false }
  channels.set(ws, next)
  void run(ws, next)
}

// A browser may keep a page it left, stream and all, to go back to it. Over
// HTTP/1.1 six such streams stop every later page from loading, so a page
// lets go of its stream as it leaves and takes it up again if it returns.
if (typeof window !== 'undefined') {
  addEventListener('pagehide', () => channels.forEach((ch) => ch.ctrl.abort()))
  addEventListener('pageshow', (e) => {
    if (e.persisted) for (const ws of [...channels.keys()]) reconnect(ws)
  })
}

/** The sidebar badge: what waits on the person in the workspace. */
export const inboxCountQuery = (ws: string) => ({
  queryKey: ['inbox', ws, 'count'] as const,
  queryFn: () => api<{ open: number; byKind: Record<string, number> }>(`/workspaces/${ws}/inbox/count`),
})
