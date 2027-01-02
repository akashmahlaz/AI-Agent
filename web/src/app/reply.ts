// Reading stored replies: their blocks, the files they edited, the pull
// request they opened, the last test they ran and their closing summary.
import type { Message } from '@/lib/queries'
import { applyParts, emptyStream, type Block, type StreamState } from '@/lib/stream'
import { agentOfKey } from './team'
import { patchFiles } from '@/lib/diff'

export type ToolBlock = Extract<Block, { kind: 'tool' }>

export const isReply = (m: Message) => m.role !== 'user' && m.role !== 'system'

// Parsed parts per stored message, shared by the thread, the top bar and
// the review panel. A reply stored with text only (no parts) becomes one
// text block.
const parsedCache = new WeakMap<Message, StreamState>()
export function parsed(m: Message): StreamState {
  let s = parsedCache.get(m)
  if (!s) {
    // A team reply step is tagged with its agent (and run, so one agent's
    // steps share a turn).
    const who = m.agentKey ? { ...agentOfKey(m.agentKey), id: m.runId ?? undefined } : undefined
    s = applyParts(emptyStream(), m.parts ?? [], who)
    if (s.blocks.length === 0 && m.content) s = { ...s, blocks: [{ kind: 'text', text: m.content, who }] }
    s.done = true
    parsedCache.set(m, s)
  }
  return s
}

export const argsOf = (b: ToolBlock) => (b.args && typeof b.args === 'object' ? (b.args as Record<string, unknown>) : {})

export interface Edit {
  path: string
  added?: number
  removed?: number
}

/** The files an edit changed and its diff, as the server reports them. Older replies have neither. */
export function changesOf(b: ToolBlock): { files: Edit[]; diff: string } | null {
  const r = b.result as { changes?: unknown; diff?: unknown } | null | undefined
  if (!r || typeof r !== 'object' || !Array.isArray(r.changes)) return null
  const files = (r.changes as Edit[]).filter((c) => typeof c?.path === 'string')
  return files.length ? { files, diff: typeof r.diff === 'string' ? r.diff : '' } : null
}

/** The files a turn's edit tools changed, as the tools report them (else from their inputs). */
export function editsOf(blocks: Block[]): Edit[] {
  const byPath = new Map<string, Edit>()
  const add = (f: Edit) => {
    const e = byPath.get(f.path)
    if (!e) byPath.set(f.path, { ...f })
    else if (e.added !== undefined) {
      e.added += f.added ?? 0
      e.removed = (e.removed ?? 0) + (f.removed ?? 0)
    }
  }
  for (const b of blocks) {
    if (b.kind !== 'tool' || b.state !== 'done') continue
    const a = argsOf(b)
    const made = changesOf(b)
    if (made) made.files.forEach(add)
    else if (b.name === 'apply_patch' && typeof a.diff === 'string') patchFiles(a.diff).forEach(add)
    else if ((b.name === 'write_file' || b.name === 'create_file') && typeof a.path === 'string') {
      byPath.set(a.path, { path: a.path })
    }
  }
  return [...byPath.values()]
}

export type PrInfo = { url: string; number?: number; updated: boolean }

export function prLink(result: unknown): PrInfo | null {
  if (!result || typeof result !== 'object') return null
  const r = result as Record<string, unknown>
  // Only GitHub pull request links are shown as a link.
  if (typeof r.pr_url !== 'string' || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(r.pr_url)) return null
  return { url: r.pr_url, number: typeof r.pr_number === 'number' ? r.pr_number : undefined, updated: r.updated_existing === true }
}

/** Walks reply blocks newest first. */
function* blocksBackwards(messages: Message[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (!isReply(m)) continue
    const blocks = parsed(m).blocks
    for (let j = blocks.length - 1; j >= 0; j--) yield blocks[j]!
  }
}

/** Tool blocks that carry a pull request link. */
export const PR_TOOLS = new Set(['publish_changes', 'open_pull_request'])

/** The chat's latest pull request, if it has one. */
export function findPr(messages: Message[]): PrInfo | null {
  for (const b of blocksBackwards(messages)) {
    if (b.kind === 'tool' && PR_TOOLS.has(b.name)) {
      const pr = prLink(b.result)
      if (pr) return pr
    }
  }
  return null
}

export interface TestRun {
  ok: boolean
  /** "212 tests passed", or the command when the output names no count. */
  text: string
}

/** The last command the agent ran, and whether it passed. */
export function lastTest(messages: Message[]): TestRun | null {
  for (const b of blocksBackwards(messages)) {
    if (b.kind !== 'tool' || b.name !== 'exec' || b.state === 'running') continue
    const r = (b.result && typeof b.result === 'object' ? b.result : {}) as Record<string, unknown>
    const ok = b.state === 'done' && r.exit_code === 0
    const out = outputText(b.result)
    const passed = /Tests?\s+(\d+)\s+passed/i.exec(out)?.[1]
    const failed = /(\d+)\s+failed/i.exec(out)?.[1]
    const cmd = typeof argsOf(b).command === 'string' ? (argsOf(b).command as string) : 'the command'
    const short = cmd.length > 40 ? cmd.slice(0, 39) + '…' : cmd
    if (ok) return { ok, text: passed ? `${passed} ${passed === '1' ? 'test' : 'tests'} passed` : `Ran ${short}` }
    return { ok, text: failed ? `${failed} ${failed === '1' ? 'test' : 'tests'} failed` : `${short} failed` }
  }
  return null
}

/** The closing summary of the latest finished reply, as plain text. */
export function lastSummary(messages: Message[]): string | null {
  for (const b of blocksBackwards(messages)) {
    if (b.kind !== 'text' || !b.text.trim()) continue
    const first = b.text.trim().split(/\n\s*\n/)[0]!
    const plain = first.replace(/```[\s\S]*?```/g, '').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim()
    return plain.length > 280 ? plain.slice(0, 279) + '…' : plain
  }
  return null
}

const SHELL_KEYS = ['stdout', 'stderr', 'output']

/** The readable text of a tool's output. */
export function outputText(result: unknown): string {
  if (result === undefined || result === null) return ''
  if (typeof result === 'string') return result
  if (typeof result === 'object') {
    const r = result as Record<string, unknown>
    const picked = [...SHELL_KEYS, 'text', 'message'].map((k) => (typeof r[k] === 'string' ? (r[k] as string) : '')).filter(Boolean)
    if (picked.length) return picked.join('\n')
    if (typeof r.contents === 'string') return r.contents
    // A page in the agent's browser: what went wrong, then what it showed.
    if (typeof r.page === 'string' && typeof r.url === 'string') {
      const list = (k: string, name: string) => (Array.isArray(r[k]) && r[k].length ? `${name}:\n${r[k].map((l) => `- ${String(l)}`).join('\n')}\n\n` : '')
      return `${r.url}\n\n${typeof r.stopped === 'string' ? r.stopped + '\n\n' : ''}${list('did', 'Done')}${list('notes', 'Also')}${list('problems', 'Problems')}${list('console', 'Console')}${list('failed', 'Failed requests')}${r.page}`
    }
  }
  return JSON.stringify(result, null, 2)
}

const lastLines = (s: string, n = 2) =>
  s
    .split('\n')
    .map((l) => l.trimEnd())
    // A line of brackets alone says nothing.
    .filter((l) => /[\p{L}\p{N}]/u.test(l))
    .slice(-n)

/** A command that ran and ended badly: its exit code. */
export function exitOf(b: ToolBlock): number | null {
  const r = b.result as { exit_code?: unknown } | null | undefined
  return r && typeof r === 'object' && typeof r.exit_code === 'number' && r.exit_code !== 0 ? r.exit_code : null
}

/** What went wrong, from a failed command's output: its first error lines, else its end. */
function errorLines(out: string): string {
  const bad = out.split('\n').filter((l) => /\b(error|failed|failure|panicked|expected|not found|cannot|undefined)\b|✖|✗|not ok/i.test(l) && !/^\s*at /.test(l))
  return bad.length ? bad.slice(0, 2).map((l) => l.trim()).join('\n') : lastLines(out).join('\n')
}

/** The 1 to 2 lines a collapsed tool row shows: new code, or the end of a command's output. */
export function tailOf(b: ToolBlock): string {
  const a = argsOf(b)
  const diff = changesOf(b)?.diff || (b.name === 'apply_patch' && typeof a.diff === 'string' ? a.diff : '')
  if (diff)
    return lastLines(
      diff
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => '+ ' + l.slice(1))
        .join('\n'),
    ).join('\n')
  if ((b.name === 'write_file' || b.name === 'create_file') && typeof a.contents === 'string')
    return lastLines(a.contents)
      .map((l) => '+ ' + l)
      .join('\n')
  if (b.name === 'report_checks') {
    const tail = typeof a.output_tail === 'string' && a.output_tail.trim() ? a.output_tail : typeof a.summary === 'string' ? a.summary : ''
    return lastLines(tail).join('\n')
  }
  if (b.name === 'edit_file' && typeof a.new_text === 'string')
    return lastLines(a.new_text)
      .map((l) => '+ ' + l)
      .join('\n')
  if (b.name === 'hand_off' || b.name === 'add_review_note' || b.name === 'submit_review' || b.name === 'read_diff') return ''
  if (typeof b.result === 'string') return /read/.test(b.name) ? '' : lastLines(b.result).join('\n')
  const r = b.result as Record<string, unknown> | undefined
  if (r && typeof r === 'object' && SHELL_KEYS.some((k) => typeof r[k] === 'string')) return exitOf(b) === null ? lastLines(outputText(r)).join('\n') : errorLines(outputText(r))
  return ''
}

/** A read tool whose rows group into "Read 23 files". */
export const isFileRead = (b: Block): b is ToolBlock => b.kind === 'tool' && b.name === 'read_file' && b.state !== 'error'

export const readPath = (b: ToolBlock) => {
  const p = argsOf(b).path
  return typeof p === 'string' ? p : ''
}
