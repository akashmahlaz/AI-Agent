import { POLICY, VAGUE, type Custom } from './agents.data'

// Reads an AGENTS.md into what the preview draws: headings, paragraphs and
// rules, each rule with the agents that read it and a note when it is too
// short or too vague to act on. The workspace policy goes in before the
// first section (or at the end when there is none).

export type Block =
  | { t: 'h1'; text: string }
  | { t: 'h2'; text: string; readers: string[] }
  | { t: 'p'; text: string }
  | { t: 'ul'; rules: { text: string; readers: string[]; warn: string }[] }
  | { t: 'policy'; readers: string[] }

export interface Parsed {
  blocks: Block[]
  rules: number
  warns: number
  /** How many rules each agent reads. */
  counts: Record<string, number>
}

export function readersFor(sec: string | null, repo: string, customs: Custom[]): string[] {
  const s = (sec || '').toLowerCase()
  const on = customs.filter((c) => c.on && c.repos.includes(repo))
  const of = (kind: Custom['kind']) => on.filter((c) => c.kind === kind).map((c) => c.k)
  if (!sec || s.startsWith('all')) return ['P', 'C', 'T', 'R', ...on.map((c) => c.k)]
  if (s.startsWith('plan')) return ['P', ...of('plan')]
  if (s.startsWith('code')) return ['C', ...of('code')]
  if (s.startsWith('test')) return ['T', ...of('test')]
  if (s.startsWith('review')) return ['R', ...of('review')]
  if (s.startsWith('secur')) return ['R', ...on.filter((c) => /secur/i.test(c.n)).map((c) => c.k)]
  return ['P', 'C', 'T', 'R', ...on.map((c) => c.k)]
}

export function parseMd(src: string, repo: string, customs: Custom[]): Parsed {
  const blocks: Block[] = []
  const counts: Record<string, number> = {}
  const bump = (ks: string[]) => ks.forEach((k) => (counts[k] = (counts[k] || 0) + 1))
  const pol = ['P', 'C', 'T', 'R', ...customs.filter((c) => c.on && c.repos.includes(repo)).map((c) => c.k)]
  let sec: string | null = null
  let list: Extract<Block, { t: 'ul' }> | null = null
  let rules = 0
  let warns = 0
  let polDone = false
  const policy = () => {
    if (polDone) return
    polDone = true
    POLICY.forEach(() => {
      bump(pol)
      rules++
    })
    blocks.push({ t: 'policy', readers: pol })
  }
  for (const raw of src.split('\n')) {
    const l = raw.trimEnd()
    if (/^#\s/.test(l)) {
      list = null
      blocks.push({ t: 'h1', text: l.slice(2) })
    } else if (/^##\s/.test(l)) {
      list = null
      policy()
      sec = l.slice(3).trim()
      blocks.push({ t: 'h2', text: sec, readers: readersFor(sec, repo, customs) })
    } else if (/^\s*[-*]\s+/.test(l)) {
      if (!list) {
        list = { t: 'ul', rules: [] }
        blocks.push(list)
      }
      const text = l.replace(/^\s*[-*]\s+/, '')
      const r = readersFor(sec, repo, customs)
      bump(r)
      rules++
      const words = text.split(/\s+/).filter(Boolean).length
      const warn =
        words < 4 ? 'Too short to act on. Say what to do and where.' : VAGUE.test(text) ? 'Vague: say what that means in this repository, so it can be checked.' : ''
      if (warn) warns++
      list.rules.push({ text, readers: r, warn })
    } else if (l.trim()) {
      list = null
      blocks.push({ t: 'p', text: l })
    } else list = null
  }
  policy()
  return { blocks, rules, warns, counts }
}
