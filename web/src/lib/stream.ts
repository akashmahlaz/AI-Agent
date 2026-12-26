import { API_URL, apiFetch, getToken, post } from './api'
import type { MessagePart } from './queries'

// The run stream and stored messages use the same event names; live events
// nest fields under `data`, stored parts keep them at the top level. One
// reducer turns either into the blocks the chat renders.

export type Block =
  | { kind: 'text'; text: string }
  /** start/ms time the thinking while it streams; stored replies have no real times. */
  | { kind: 'reasoning'; text: string; done: boolean; start: number; ms?: number }
  | {
      kind: 'tool'
      id: string
      name: string
      label: string
      state: 'running' | 'done' | 'error'
      args?: unknown
      result?: unknown
      error?: string
      /** Times while it streams only, like reasoning. */
      start: number
      ms?: number
    }
  | { kind: 'error'; text: string }
  | { kind: 'warning'; text: string }
  | { kind: 'confirm'; id: string; title: string; message: string; buttons: string[] }

export interface StreamState {
  blocks: Block[]
  status: string | null
  /** Index of the open text/reasoning block, so deltas append in O(1). */
  openText: number
  openReasoning: number
  done: boolean
  usage?: { totalTokens: number }
}

export const emptyStream = (): StreamState => ({
  blocks: [],
  status: null,
  openText: -1,
  openReasoning: -1,
  done: false,
})

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Applies events in place on a copy-on-write blocks array. */
export function applyParts(prev: StreamState, parts: MessagePart[]): StreamState {
  const s: StreamState = { ...prev, blocks: prev.blocks.slice() }
  for (const part of parts) {
    const d = (part.data ?? part) as Record<string, unknown>
    switch (part.type) {
      case 'text-delta': {
        const text = str(d.text)
        if (!text) break
        if (s.openText >= 0) {
          const b = s.blocks[s.openText] as Extract<Block, { kind: 'text' }>
          s.blocks[s.openText] = { kind: 'text', text: b.text + text }
        } else {
          s.openText = s.blocks.push({ kind: 'text', text }) - 1
        }
        s.status = null
        break
      }
      case 'text-end':
        s.openText = -1
        break
      case 'reasoning-start':
        s.openReasoning = s.blocks.push({ kind: 'reasoning', text: '', done: false, start: Date.now() }) - 1
        break
      case 'reasoning-delta': {
        const text = str(d.text)
        if (s.openReasoning < 0) {
          s.openReasoning = s.blocks.push({ kind: 'reasoning', text: '', done: false, start: Date.now() }) - 1
        }
        const b = s.blocks[s.openReasoning] as Extract<Block, { kind: 'reasoning' }>
        s.blocks[s.openReasoning] = { ...b, text: b.text + text }
        break
      }
      case 'reasoning-end':
        if (s.openReasoning >= 0) {
          const b = s.blocks[s.openReasoning] as Extract<Block, { kind: 'reasoning' }>
          s.blocks[s.openReasoning] = { ...b, done: true, ms: Date.now() - b.start }
        }
        s.openReasoning = -1
        break
      case 'progress':
        s.status = d.status === 'complete' ? null : str(d.text) || null
        break
      case 'tool-call-start':
      case 'tool-call-update':
      case 'tool-call-input-available':
      case 'tool-call-execute':
      case 'tool-call-output-available':
      case 'tool-call-output-error': {
        const id = str(d.toolCallId)
        if (!id) break
        s.openText = -1
        let i = s.blocks.findIndex((b) => b.kind === 'tool' && b.id === id)
        if (i < 0) {
          i =
            s.blocks.push({
              kind: 'tool',
              id,
              name: str(d.toolName),
              label: str(d.invocationMessage) || str(d.toolName),
              state: 'running',
              start: Date.now(),
            }) - 1
        }
        const b = { ...(s.blocks[i] as Extract<Block, { kind: 'tool' }>) }
        if (d.toolName) b.name = str(d.toolName)
        if (d.args !== undefined) b.args = d.args
        if (part.type === 'tool-call-update' || part.type === 'tool-call-start') {
          b.label = str(d.invocationMessage) || b.label
        }
        if (part.type === 'tool-call-output-available') {
          b.result = d.result
          b.label = str(d.pastTenseMessage) || b.label
          b.state = d.errorText ? 'error' : 'done'
          if (d.errorText) b.error = str(d.errorText)
          b.ms ??= Date.now() - b.start
        }
        if (part.type === 'tool-call-output-error') {
          b.state = 'error'
          b.error = str(d.errorText)
          b.ms ??= Date.now() - b.start
        }
        s.blocks[i] = b
        break
      }
      case 'data-pull-request': {
        // The server opened the pull request when the person pressed the
        // button on the review page; it shows as the same card.
        const n = typeof d.pr_number === 'number' ? d.pr_number : 0
        const id = 'pr-' + n
        if (s.blocks.some((b) => b.kind === 'tool' && b.id === id)) break
        s.openText = -1
        s.blocks.push({ kind: 'tool', id, name: 'open_pull_request', label: 'Opened the pull request', state: 'done', result: d, start: 0, ms: 0 })
        break
      }
      case 'stream-error':
      case 'error':
      case 'run-failed':
        s.blocks.push({ kind: 'error', text: str(d.message) || str(d.errorText) || 'The run failed.' })
        break
      case 'warning':
        s.blocks.push({ kind: 'warning', text: str(d.text) })
        break
      case 'confirmation': {
        // Live events carry `id`; stored parts carry `confirmationId`.
        const id = str(d.id) || str(d.confirmationId)
        if (!id || s.blocks.some((b) => b.kind === 'confirm' && b.id === id)) break
        const buttons = Array.isArray(d.buttons) ? d.buttons.filter((x): x is string => typeof x === 'string') : []
        s.blocks.push({ kind: 'confirm', id, title: str(d.title), message: str(d.message), buttons })
        break
      }
      case 'usage':
        s.usage = { totalTokens: Number(d.totalTokens) || 0 }
        break
      case 'message-end':
      case 'run-completed':
      case 'run-cancelled':
      case 'done':
        s.done = true
        s.status = null
        break
    }
  }
  return s
}

export interface RunCreated {
  run_id: string
  conversation_id: string
  model: string
}

export function createRun(body: {
  prompt: string
  conversation_id?: string
  model?: string
  channel?: string
  reasoning_level?: string
  /** owner/name: check the repo out for a new coding chat. */
  repo?: string
  /** Branch the new chat starts from (the repo's default if absent). */
  branch?: string
  /** New branch for the chat's work, made from `branch` when it publishes. */
  work_branch?: string
  attachments?: { url: string; mimeType?: string; name?: string }[]
}) {
  return post<RunCreated>('/agent/runs', { channel: 'coding', ...body })
}

export const cancelRun = (runId: string) =>
  apiFetch(`/agent/runs/${runId}/cancel`, { method: 'POST' })

/**
 * Reads the run's server-sent events with fetch (EventSource can't send the
 * bearer header). Calls `onEvents` with every batch parsed from one network
 * chunk, so the UI does one state update per chunk, not per token.
 * Resumes from the last sequence number if the connection drops.
 */
export async function followRun(
  runId: string,
  onEvents: (events: MessagePart[]) => void,
  signal: AbortSignal,
): Promise<void> {
  let lastSeq = 0
  for (let attempt = 0; attempt < 5 && !signal.aborted; attempt++) {
    try {
      const res = await fetch(`${API_URL}/agent/runs/${runId}/sse?last_seq=${lastSeq}`, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}`, Accept: 'text/event-stream' },
        signal,
      })
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buf += value
        const frames = buf.split('\n\n')
        buf = frames.pop() ?? ''
        const batch: MessagePart[] = []
        for (const frame of frames) {
          let data = ''
          for (const line of frame.split('\n')) {
            if (line.startsWith('id:')) lastSeq = Number(line.slice(3).trim()) || lastSeq
            else if (line.startsWith('data:')) data += line.slice(5).trimStart()
          }
          if (!data || data === 'ping') continue
          try {
            const ev = JSON.parse(data) as MessagePart
            batch.push(ev)
            if (ev.type === 'done') {
              onEvents(batch)
              return
            }
          } catch {
            /* keep-alive or partial frame */
          }
        }
        if (batch.length) onEvents(batch)
      }
    } catch (err) {
      if (signal.aborted) return
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
      if (attempt === 4) throw err
    }
  }
}

export interface Uploaded {
  url: string
  filename: string
  contentType: string
}

/** Uploads one file for the next message. */
export async function uploadFile(file: File, conversationId?: string): Promise<Uploaded> {
  const form = new FormData()
  form.append('file', file)
  if (conversationId) form.append('conversation_id', conversationId)
  const res = await apiFetch('/uploads', { method: 'POST', body: form })
  if (!res.ok) throw new Error(`Upload failed (${res.status})`)
  return (await res.json()) as Uploaded
}
