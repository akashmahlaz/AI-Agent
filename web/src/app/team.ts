// The team on every task: four agents with their own letter and color, as
// the design draws them. The server runs one agent today, so each part of a
// reply is credited to the role that matches what that part does. The whole
// mapping lives here, in `roleOf`, so it can follow the server when it
// starts running real separate agents.
import type { Block } from '@/lib/stream'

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
  let prev: Role | null = null
  items.forEach((item, i) => {
    const role = roleOf(blocks[i]!, { prev, summary: i === summaryAt })
    const last = out[out.length - 1]
    if (last && last.role === role) last.items.push(item)
    else out.push({ role, items: [item] })
    prev = role
  })
  return out
}
