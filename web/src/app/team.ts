// The team on every task: four agents with their own letter and color, as
// the design draws them. The server runs them as separate agents and tags
// every event with the agent that made it; a block without a tag (a reply
// from before the team, or the single-agent setting) is credited to the
// role that matches what it does (`roleOf`).
import type { AgentRef, Block } from '@/lib/stream'

export type Role = 'planner' | 'coder' | 'tester' | 'reviewer'

export interface Agent {
  role: Role
  name: string
  letter: string
  /** The design's color class: p1 peach, p2 blue, p3 pink, p4 green. */
  tone: 'p1' | 'p2' | 'p3' | 'p4'
  /** One line on what the agent does, for the Team menu. */
  does: string
}

export const TEAM: readonly Agent[] = [
  { role: 'planner', name: 'Planner', letter: 'P', tone: 'p1', does: 'Thinks the work through and plans it' },
  { role: 'coder', name: 'Coder', letter: 'C', tone: 'p2', does: 'Reads and edits the code' },
  { role: 'tester', name: 'Tester', letter: 'T', tone: 'p3', does: 'Runs the tests and commands' },
  { role: 'reviewer', name: 'Reviewer', letter: 'R', tone: 'p4', does: 'Checks the work and opens the pull request' },
]

export const AGENT: Record<Role, Agent> = Object.fromEntries(TEAM.map((a) => [a.role, a])) as Record<Role, Agent>

const ROLES = new Set<string>(TEAM.map((a) => a.role))
export const asRole = (r: string | undefined): Role => (r && ROLES.has(r) ? (r as Role) : 'coder')

// The workspace's agents by key (custom agents too), learned from live
// event tags and GET /agents, so a stored reply can name its agent.
const known = new Map<string, AgentRef>(TEAM.map((a) => [a.letter, { key: a.letter, role: a.role, name: a.name, tone: a.tone }]))
export function learnAgent(a: AgentRef) {
  known.set(a.key, { key: a.key, role: a.role, name: a.name, tone: a.tone })
}
export const agentOfKey = (key: string): AgentRef => known.get(key) ?? { key, role: 'coder', name: key, tone: 'p2' }
/** An @mention at the start of a message: the agent it names, if any. */
export function mentionedAgent(text: string): string | undefined {
  const m = /^@([\p{L}\p{N}_-]+)/u.exec(text.trim())
  if (!m) return undefined
  const w = m[1]!.toLowerCase()
  for (const a of known.values()) if (a.name.toLowerCase().replace(/\s+/g, '') === w || a.key.toLowerCase() === w) return a.key
  return undefined
}

/** Which agent a tool call belongs to, by what the tool does. */
export function toolRole(name: string): Role {
  if (name === 'publish_changes' || name === 'open_pull_request' || name === 'github_create_pr') return 'reviewer'
  if (name === 'exec' || /background_task/.test(name)) return 'tester'
  if (/^(web_|http_request|memory_)/.test(name)) return 'planner'
  // Reading, listing, searching, writing and patching files.
  return 'coder'
}

/**
 * The agent for one block of a reply.
 * - Thinking and plans: Planner.
 * - File reads, writes and edits: Coder.
 * - Commands and tests: Tester.
 * - The closing summary after the work, and the pull request: Reviewer.
 * Text in the middle of the work, errors, warnings and questions belong to
 * whoever spoke just before them (Planner if nobody has yet).
 */
export function roleOf(block: Block, ctx: { prev: Role | null; summary: boolean }): Role {
  if (block.who) return asRole(block.who.role)
  switch (block.kind) {
    case 'reasoning':
      return 'planner'
    case 'tool':
      return toolRole(block.name)
    case 'text':
      return ctx.summary ? 'reviewer' : (ctx.prev ?? 'planner')
    default:
      return ctx.prev ?? 'planner'
  }
}

export interface Segment<T> {
  role: Role
  /** The agent itself when the server tagged it (a custom agent's name and color). */
  who?: AgentRef
  items: T[]
}

/**
 * Splits one reply's blocks into turns: consecutive blocks by the same agent
 * share a turn. `done` says the reply has finished, so its last text can be
 * read as the summary (while it streams, it may still be followed by work).
 */
export function segment<T>(items: T[], blockOf: (item: T) => Block, done: boolean): Segment<T>[] {
  const blocks = items.map(blockOf)
  // The summary: the reply's last text, when only text-like blocks follow it
  // and the agent did some work (a tool call) before it.
  let summaryAt = -1
  if (done) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i]!
      if (b.kind === 'tool' || b.kind === 'reasoning') break
      if (b.kind === 'text') {
        if (blocks.slice(0, i).some((x) => x.kind === 'tool')) summaryAt = i
        break
      }
    }
  }
  const out: Segment<T>[] = []
  const idOf: (string | undefined)[] = []
  let prev: Role | null = null
  // Agents working at once interleave their events: a worker's block joins
  // its own turn since the Planner last spoke, so each agent signs one turn.
  let since = 0
  items.forEach((item, i) => {
    const b = blocks[i]!
    const role = roleOf(b, { prev, summary: !b.who && i === summaryAt })
    const id = b.who ? (b.who.id ?? b.who.key) : role
    const last = out[out.length - 1]
    let at = last && idOf[out.length - 1] === id ? out.length - 1 : -1
    if (at < 0 && b.who && role !== 'planner') for (let j = out.length - 1; j >= since; j--) if (idOf[j] === id) at = j
    if (at >= 0) out[at]!.items.push(item)
    else {
      if (role === 'planner') since = out.length + 1
      out.push({ role, who: b.who, items: [item] })
      idOf.push(id)
    }
    prev = role
  })
  return out
}
