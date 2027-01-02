import { API_URL, apiFetch, getToken, post } from './api'
import type { MessagePart } from './queries'

// The run stream and stored messages use the same event names; live events
// nest fields under `data`, stored parts keep them at the top level. One
// reducer turns either into the blocks the chat renders.

/** Who on the team said or did a block: the server tags every event of a team run. */
export interface AgentRef {
  /** The agent's run (a child run per hand-off). */
  id?: string
  key: string
  role: string
  name: string
  tone: string
}

export interface PlanStep {
  text: string
  agent: string
  status: 'pending' | 'active' | 'done' | string
}

export type Block = (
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
  /** The live plan (update_plan); a new plan replaces the shown one. */
  | { kind: 'plan'; steps: PlanStep[] }
  /** An agent asked the person (ask_user) and waits for the answer. */
  | { kind: 'question'; id: string; runId: string; question: string; options: string[]; context: string[]; answer?: string }
) & { who?: AgentRef }

export interface StreamState {
  blocks: Block[]
  status: string | null
  /** Index of each agent's open text/reasoning block ('' for an untagged
   * run), so deltas append in O(1) and agents working at once never write
   * into each other's text. */
  openText: Record<string, number>
  openReasoning: Record<string, number>
  /** Where each agent's current step starts in `blocks`. */
  stepAt: Record<string, number>
  /** Each agent's state in this run, by role: busy while it works. */
  agents: Record<string, 'busy' | 'done' | 'error'>
  done: boolean
  usage?: { totalTokens: number }
  /** Waiting on the provider's rate limit: until when, and once resumed how long it took. */
  wait?: { until: number; seconds: number; agent?: string; resumed?: boolean; waited?: number; ours?: boolean }
}

export const emptyStream = (): StreamState => ({
  blocks: [],
  status: null,
  openText: {},
  openReasoning: {},
  stepAt: {},
  agents: {},
  done: false,
})

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** The agent tag on a live event (an object) or a stored message (its key). */
export function agentRef(v: unknown): AgentRef | undefined {
  if (!v || typeof v !== 'object') return undefined
  const a = v as Record<string, unknown>
  const key = str(a.key)
  if (!key) return undefined
  return { id: str(a.id) || undefined, key, role: str(a.role) || 'main', name: str(a.name) || key, tone: str(a.tone) || 'p2' }
}

/** A question's context lines: plain strings, or the server's fact groups. */
export function contextLines(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((x) => {
    if (typeof x === 'string') return [x]
    const facts = (x as { facts?: { text?: unknown }[] } | null)?.facts
    return Array.isArray(facts) ? facts.map((f) => str(f?.text)).filter(Boolean) : []
  })
}

/** The step's reply broke off and is asked for again: what it had shown goes.
 * Other agents' blocks may stand in between, so open indexes move along. */
function dropStep(s: StreamState, k: string) {
  const from = s.stepAt[k] ?? 0
  const moved: number[] = []
  const kept: Block[] = []
  s.blocks.forEach((b, i) => {
    const mine = (b.who ? (b.who.id ?? b.who.key) : '') === k
    const partial = b.kind === 'text' || b.kind === 'reasoning' || (b.kind === 'tool' && b.state === 'running')
    moved.push(i >= from && mine && partial ? -1 : kept.push(b) - 1)
  })
  s.blocks = kept
  for (const open of [s.openText, s.openReasoning]) {
    for (const [who, i] of Object.entries(open)) {
      if ((moved[i] ?? -1) < 0) delete open[who]
      else open[who] = moved[i]!
    }
  }
  for (const [who, i] of Object.entries(s.stepAt)) s.stepAt[who] = moved.slice(0, i).filter((m) => m >= 0).length
}

/** Applies events in place on a copy-on-write blocks array. */
export function applyParts(prev: StreamState, parts: MessagePart[], whoDefault?: AgentRef): StreamState {
  const s: StreamState = { ...prev, blocks: prev.blocks.slice(), openText: { ...prev.openText }, openReasoning: { ...prev.openReasoning }, stepAt: { ...prev.stepAt }, agents: { ...prev.agents } }
  for (const part of parts) {
    const d = (part.data ?? part) as Record<string, unknown>
    const who = agentRef(part.agent) ?? whoDefault
    const k = who ? (who.id ?? who.key) : ''
    const push = (b: Block) => s.blocks.push(who ? { ...b, who } : b) - 1
    if (who && part.type !== 'agent-end' && s.agents[who.role] !== 'done') s.agents[who.role] = 'busy'
    const openT = s.openText[k] ?? -1
    const openR = s.openReasoning[k] ?? -1
    switch (part.type) {
      case 'text-delta': {
        const text = str(d.text)
        if (!text) break
        if (openT >= 0) {
          const b = s.blocks[openT] as Extract<Block, { kind: 'text' }>
          s.blocks[openT] = { ...b, text: b.text + text }
        } else {
          s.openText[k] = push({ kind: 'text', text })
        }
        s.status = null
        break
      }
      case 'text-end':
        delete s.openText[k]
        break
      case 'reasoning-start':
        if (openR >= 0) {
          const prevR = s.blocks[openR] as Extract<Block, { kind: 'reasoning' }>
          s.blocks[openR] = { ...prevR, done: true, ms: Date.now() - prevR.start }
        }
        s.openReasoning[k] = push({ kind: 'reasoning', text: '', done: false, start: Date.now() })
        break
      case 'reasoning-delta': {
        const text = str(d.text)
        const at = openR >= 0 ? openR : (s.openReasoning[k] = push({ kind: 'reasoning', text: '', done: false, start: Date.now() }))
        const b = s.blocks[at] as Extract<Block, { kind: 'reasoning' }>
        s.blocks[at] = { ...b, text: b.text + text }
        break
      }
      case 'reasoning-end':
        if (openR >= 0) {
          const b = s.blocks[openR] as Extract<Block, { kind: 'reasoning' }>
          s.blocks[openR] = { ...b, done: true, ms: Date.now() - b.start }
        }
        delete s.openReasoning[k]
        break
      case 'agent-start':
        if (who) s.agents[who.role] = 'busy'
        break
      case 'agent-end':
        if (who) s.agents[who.role] = str(d.status) === 'error' ? 'error' : 'done'
        break
      case 'plan': {
        // One plan per reply: each update redraws it where it first showed.
        const steps = (Array.isArray(d.steps) ? d.steps : []).map((x) => {
          const o = (x ?? {}) as Record<string, unknown>
          return { text: str(o.text), agent: str(o.agent), status: str(o.status) || 'pending' }
        })
        delete s.openText[k]
        const at = s.blocks.findIndex((b) => b.kind === 'plan')
        if (at >= 0) s.blocks[at] = { ...s.blocks[at]!, kind: 'plan', steps, ...(who ? { who } : {}) }
        else push({ kind: 'plan', steps })
        break
      }
      case 'question': {
        const id = str(d.id)
        if (!id || s.blocks.some((b) => b.kind === 'question' && b.id === id)) break
        delete s.openText[k]
        push({ kind: 'question', id, runId: str(d.runId), question: str(d.question), options: strs(d.options), context: contextLines(d.context) })
        break
      }
      case 'question-answered': {
        const id = str(d.id)
        const at = s.blocks.findIndex((b) => b.kind === 'question' && b.id === id)
        if (at >= 0) s.blocks[at] = { ...(s.blocks[at] as Extract<Block, { kind: 'question' }>), answer: str(d.answer) }
        break
      }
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
        delete s.openText[k]
        let i = s.blocks.findIndex((b) => b.kind === 'tool' && b.id === id)
        if (i < 0) {
          i = push({
            kind: 'tool',
            id,
            name: str(d.toolName),
            label: str(d.invocationMessage) || str(d.toolName),
            state: 'running',
            start: Date.now(),
          })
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
          b.ms ??= typeof d.ms === 'number' ? d.ms : Date.now() - b.start
        }
        if (part.type === 'tool-call-output-error') {
          b.state = 'error'
          b.error = str(d.errorText)
          b.ms ??= Date.now() - b.start
        }
        s.blocks[i] = b
        if (b.state !== 'running') s.stepAt[k] = s.blocks.length
        break
      }
      case 'step-saved':
        s.stepAt[k] = s.blocks.length
        break
      case 'step-retry':
        dropStep(s, k)
        break
      case 'data-pull-request': {
        // The server opened the pull request when the person pressed the
        // button on the review page; it shows as the same card.
        const n = typeof d.pr_number === 'number' ? d.pr_number : 0
        const id = 'pr-' + n
        if (s.blocks.some((b) => b.kind === 'tool' && b.id === id)) break
        delete s.openText[k]
        s.blocks.push({ kind: 'tool', id, name: 'open_pull_request', label: 'Opened the pull request', state: 'done', result: d, start: 0, ms: 0 })
        break
      }
      case 'stream-error':
      case 'error':
      case 'run-failed':
        push({ kind: 'error', text: str(d.message) || str(d.errorText) || 'The run failed.' })
        break
      case 'warning':
        push({ kind: 'warning', text: str(d.text) })
        break
      case 'confirmation': {
        // Live events carry `id`; stored parts carry `confirmationId`.
        const id = str(d.id) || str(d.confirmationId)
        if (!id || s.blocks.some((b) => b.kind === 'confirm' && b.id === id)) break
        const buttons = Array.isArray(d.buttons) ? d.buttons.filter((x): x is string => typeof x === 'string') : []
        push({ kind: 'confirm', id, title: str(d.title), message: str(d.message), buttons })
        break
      }
      case 'usage':
        s.usage = { totalTokens: Number(d.totalTokens) || 0 }
        break
      case 'data-wait':
        s.wait = { until: Date.parse(str(d.until)) || Date.now() + (Number(d.seconds) || 0) * 1000, seconds: Number(d.seconds) || 0, agent: str(d.agent) || undefined, ours: d.provider === 'lovecode' }
        break
      case 'data-wait-end':
        if (s.wait) s.wait = { ...s.wait, resumed: true, waited: Number(d.seconds) || s.wait.seconds }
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
  /** More repositories for a new chat, checked out beside `repo`. */
  also_repos?: string[]
  /** Branch the new chat starts from (the repo's default if absent). */
  branch?: string
  /** New branch for the chat's work, made from `branch` when it publishes. */
  work_branch?: string
  attachments?: { url: string; mimeType?: string; name?: string }[]
  /** An @mentioned agent (key, name or handle) works this message alone. */
  agent?: string
  /** The composer's Design option (lib/design.ts). */
  design?: import('./design').DesignRun
}) {
  return post<RunCreated>('/agent/runs', { channel: 'coding', ...body })
}

/** Answers the question an agent asked; the run carries on. */
export const respondRun = (runId: string, answer: string, questionId?: string) =>
  post<{ ok: boolean; resumed: boolean }>(`/agent/runs/${runId}/respond`, { answer, question_id: questionId })

export const cancelRun = (runId: string) =>
  apiFetch(`/agent/runs/${runId}/cancel`, { method: 'POST' })

/**
 * Reads the run's server-sent events with fetch (EventSource can't send the
 * bearer header). Calls `onEvents` with every batch parsed from one network
 * chunk, so the UI does one state update per chunk, not per token.
 * Resumes from the last sequence number if the connection drops, for as long
 * as it takes: the run goes on without this page, so it never gives up on it.
 * Resolves to whether the run said it ended (a run waiting in line doesn't).
 */
export async function followRun(
  runId: string,
  onEvents: (events: MessagePart[]) => void,
  signal: AbortSignal,
  since = 0,
): Promise<boolean> {
  let lastSeq = since
  let refused = 0
  for (let attempt = 0; !signal.aborted; attempt++) {
    try {
      const res = await fetch(`${API_URL}/agent/runs/${runId}/sse?last_seq=${lastSeq}`, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}`, Accept: 'text/event-stream' },
        signal,
      })
      if (!res.ok || !res.body) {
        // Signed out, or no access: asking again won't help.
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429 && ++refused >= 3) throw new Refused(res.status)
        throw new Error(`stream ${res.status}`)
      }
      refused = 0
      if (attempt > 1) onEvents([{ type: 'progress', data: { status: 'complete' } }])
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      let sawTerminal = false
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += value
        const frames = buf.split(/\r?\n\r?\n/)
        buf = frames.pop() ?? ''
        const batch: MessagePart[] = []
        for (const frame of frames) {
          let data = ''
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith('id:')) lastSeq = Number(line.slice(3).trim()) || lastSeq
            else if (line.startsWith('data:')) data += line.slice(5).trimStart()
          }
          if (!data || data === 'ping') continue
          try {
            const ev = JSON.parse(data) as MessagePart
            batch.push(ev)
            if (ev.type === 'done' || ev.type === 'message-end' || ev.type === 'run-completed' || ev.type === 'run-failed' || ev.type === 'run-cancelled') {
              sawTerminal = true
            }
            if (ev.type === 'done') {
              onEvents(batch)
              return sawTerminal
            }
          } catch {
            /* keep-alive or partial frame */
          }
        }
        if (batch.length) {
          // Live again: the next drop retries quickly.
          attempt = 0
          onEvents(batch)
        }
      }
      if (sawTerminal) return true
      // Stream closed cleanly without a terminal event (proxy timeout / restart):
      // throw so the outer loop reconnects from `lastSeq`.
      throw new Error('stream closed before done')
    } catch (err) {
      if (signal.aborted) return false
      if (err instanceof Refused) throw new Error('This run can’t be opened. Reload the page.')
      if (attempt >= 1) onEvents([{ type: 'progress', data: { status: 'waiting', text: 'Reconnecting' } }])
      await new Promise((r) => setTimeout(r, Math.min(5000, 500 * 2 ** Math.min(attempt, 4))))
    }
  }
  return false
}

class Refused extends Error {
  constructor(status: number) {
    super(`stream ${status}`)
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
