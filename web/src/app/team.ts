// Who did a piece of work: lovecode, or one of the workspace's own agents
// that joined a task. The server tags an own agent's events and replies with
// its key; everything else is lovecode's.
import { NAME } from '@/lib/brand'
import type { AgentRef, Block } from '@/lib/stream'

/** lovecode's key, and the letters and names older tasks were stored under. */
const MAIN = new Set(['', 'main', 'lovecode', 'P', 'C', 'T', 'R', 'planner', 'coder', 'tester', 'reviewer'])
export const isMain = (key?: string | null) => MAIN.has(key ?? '')

// The workspace's own agents by key, learned from live event tags and the
// agents list, so a stored reply can name its agent.
const known = new Map<string, AgentRef>()
export function learnAgent(a: AgentRef) {
  if (!isMain(a.key)) known.set(a.key, { key: a.key, role: a.role, name: a.name, tone: a.tone })
}
export const ownAgents = (): AgentRef[] => [...known.values()]
export const agentOfKey = (key?: string | null): AgentRef =>
  isMain(key) ? { key: 'main', role: 'main', name: NAME, tone: 'p2' } : (known.get(key!) ?? { key: key!, role: 'code', name: `Agent ${key}`, tone: 'p2' })
/** The name to show on a turn: only an agent the workspace made itself has
 * one; lovecode's own work is not signed. */
export const customName = (who?: AgentRef): string | undefined => (who && !isMain(who.key) ? who.name : undefined)
/** An @mention at the start of a message: the agent it names, if any. */
export function mentionedAgent(text: string): string | undefined {
  const m = /^@([\p{L}\p{N}_-]+)/u.exec(text.trim())
  if (!m) return undefined
  const w = m[1]!.toLowerCase()
  for (const a of known.values()) if (a.name.toLowerCase().replace(/\s+/g, '') === w || a.key.toLowerCase() === w) return a.key
  return undefined
}

export interface Segment<T> {
  /** The agent itself when the server tagged it (its name and color). */
  who?: AgentRef
  items: T[]
}

/** Splits one reply's blocks into turns: consecutive blocks by the same
 * agent share a turn, and a reply without agent tags is one turn. */
export function segment<T>(items: T[], blockOf: (item: T) => Block): Segment<T>[] {
  const out: Segment<T>[] = []
  const idOf: string[] = []
  // Agents working at once interleave their events: a helper's block joins
  // its own turn since lovecode last spoke, so each agent signs one turn.
  let since = 0
  for (const item of items) {
    const who = blockOf(item).who
    const main = !who || isMain(who.key)
    const id = main ? 'main' : (who.id ?? who.key)
    let at = out.length && idOf[out.length - 1] === id ? out.length - 1 : -1
    if (at < 0 && !main) for (let j = out.length - 1; j >= since; j--) if (idOf[j] === id) at = j
    if (at >= 0) out[at]!.items.push(item)
    else {
      if (main) since = out.length + 1
      out.push({ who, items: [item] })
      idOf.push(id)
    }
  }
  return out
}
