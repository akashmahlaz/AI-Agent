import { POLICY, VAGUE } from './agents.data'

// Reads an AGENTS.md into what the preview draws: headings, paragraphs and
// rules, each rule with a note when it is too short or too vague to act on.
// The workspace policy goes in before the first section (or at the end when
// there is none).

export type Block =
  | { t: 'h1'; text: string }
  | { t: 'h2'; text: string }
  | { t: 'p'; text: string }
  | { t: 'ul'; rules: { text: string; warn: string }[] }
  | { t: 'policy' }

export interface Parsed {
  blocks: Block[]
  rules: number
  warns: number
}

export function parseMd(src: string): Parsed {
  const blocks: Block[] = []
  let list: Extract<Block, { t: 'ul' }> | null = null
  let rules = 0
  let warns = 0
  let polDone = false
  const policy = () => {
    if (polDone) return
    polDone = true
    rules += POLICY.length
    blocks.push({ t: 'policy' })
  }
  for (const raw of src.split('\n')) {
    const l = raw.trimEnd()
    if (/^#\s/.test(l)) {
      list = null
      blocks.push({ t: 'h1', text: l.slice(2) })
    } else if (/^##\s/.test(l)) {
      list = null
      policy()
      blocks.push({ t: 'h2', text: l.slice(3).trim() })
    } else if (/^\s*[-*]\s+/.test(l)) {
      if (!list) {
        list = { t: 'ul', rules: [] }
        blocks.push(list)
      }
      const text = l.replace(/^\s*[-*]\s+/, '')
      rules++
      const words = text.split(/\s+/).filter(Boolean).length
      const warn =
        words < 4 ? 'Too short to act on. Say what to do and where.' : VAGUE.test(text) ? 'Vague: say what that means in this repository, so it can be checked.' : ''
      if (warn) warns++
      list.rules.push({ text, warn })
    } else if (l.trim()) {
      list = null
      blocks.push({ t: 'p', text: l })
    } else list = null
  }
  policy()
  return { blocks, rules, warns }
}
