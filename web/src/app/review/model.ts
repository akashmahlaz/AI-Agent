// The review screen's data: diff files split into hunks and numbered lines,
// notes pinned to lines, and the parsers that build them from the sample
// source or from real `git diff` output.

/** A you, G lovecode, O one of the workspace's own agents (named beside it). */
export type Who = 'A' | 'G' | 'O'

export interface Line {
  id: string
  t: ' ' | '+' | '-'
  c: string
  /** Old and new line numbers, null on the side the line is missing from. */
  o: number | null
  n: number | null
  touched?: boolean
  flash?: boolean
  gone?: boolean
}

export interface Hunk {
  o: number
  n: number
  ctx: string
  lines: Line[]
  head: string
}

export interface DiffFile {
  path: string
  add: number
  del: number
  isNew: boolean
  hunks: Hunk[]
}

export interface Msg {
  who: Who
  /** The own agent's name. */
  name?: string
  text?: string
  /** Shown with the shimmer while the agent works. */
  working?: string
  time?: string
}

export type NoteState = 'open' | 'resolved' | 'pending' | 'fixed' | 'info' | 'working' | 'replied'
export type NoteAction = 'askfix' | 'resolve'

export interface Note {
  id: string
  lineId: string
  state: NoteState
  /** Lets the summary's "Worth your attention" list jump to it. */
  key?: string
  msgs: Msg[]
  actions?: { act: NoteAction; label: string; primary?: boolean }[]
}

/** Numbers the lines of each hunk and writes its @@ header. */
export function numberHunks(hunks: Hunk[]): Hunk[] {
  return hunks.map((h) => {
    let o = h.o || 0
    let n = h.n
    let oc = 0
    let nc = 0
    const lines = h.lines.map((l) => {
      if (l.t === ' ') {
        oc++
        nc++
        return { ...l, o: o++, n: n++ }
      }
      if (l.t === '-') {
        oc++
        return { ...l, o: o++, n: null }
      }
      nc++
      return { ...l, o: null, n: n++ }
    })
    return { ...h, lines, head: `@@ -${h.o},${oc} +${h.n},${nc} @@ ${h.ctx}` }
  })
}

let uid = 0
export const lineId = () => 'L' + uid++

/**
 * The design's compact diff source: "=== path | added | removed | new?",
 * then "@@ oldStart newStart | context", then lines starting with " ", "+" or "-".
 */
export function parseSampleDiff(src: string): DiffFile[] {
  const files: DiffFile[] = []
  for (let raw of src.split('\n')) {
    if (raw.startsWith('=== ')) {
      const [p = '', a = '0', d = '0', n = ''] = raw.slice(4).split('|').map((x) => x.trim())
      files.push({ path: p, add: +a, del: +d, isNew: n === 'new', hunks: [] })
      continue
    }
    const f = files[files.length - 1]
    if (!f) continue
    if (raw.startsWith('@@ ')) {
      const [nums = '', ctx = ''] = raw.slice(3).split('|')
      const [o = 0, n = 0] = nums.trim().split(' ').map(Number)
      f.hunks.push({ o, n, ctx: ctx.trim(), lines: [], head: '' })
      continue
    }
    if (!raw.length) raw = ' '
    const h = f.hunks[f.hunks.length - 1]
    h?.lines.push({ id: lineId(), t: raw[0] as Line['t'], c: raw.slice(1), o: null, n: null })
  }
  return files.map((f) => ({ ...f, hunks: numberHunks(f.hunks) }))
}

/** Real `git diff` text, one entry per file. Line ids stay stable across refetches. */
export function parseGitDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  for (const part of diff.split(/^(?=diff --git )/m)) {
    if (!part.startsWith('diff --git ')) continue
    const rows = part.split('\n')
    const path = /^diff --git a\/.* b\/(.*)$/.exec(rows[0] ?? '')?.[1] ?? rows[0] ?? ''
    const f: DiffFile = { path, add: 0, del: 0, isNew: /^new file mode/m.test(part), hunks: [] }
    let h: Hunk | null = null
    for (const row of rows.slice(1)) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(row)
      if (m) {
        h = { o: Number(m[1]), n: Number(m[2]), ctx: m[3] ?? '', lines: [], head: '' }
        f.hunks.push(h)
        continue
      }
      if (!h) continue
      const t = row[0]
      if (t !== ' ' && t !== '+' && t !== '-') continue
      if (t === '+') f.add++
      if (t === '-') f.del++
      h.lines.push({ id: '', t, c: row.slice(1), o: null, n: null })
    }
    files.push(f)
  }
  return files.map((f) => ({
    ...f,
    hunks: numberHunks(f.hunks).map((h) => ({
      ...h,
      lines: h.lines.map((l) => ({ ...l, id: `${f.path}:${l.o ?? ''}:${l.n ?? ''}:${l.t}` })),
    })),
  }))
}

/** A new file that git does not track yet, shown as all added lines. */
export function newFile(path: string, content: string): DiffFile {
  const text = content.endsWith('\n') ? content.slice(0, -1) : content
  const lines = text.split('\n')
  const hunk: Hunk = {
    o: 0,
    n: 1,
    ctx: 'new file',
    lines: lines.map((c, i) => ({ id: `${path}::${i + 1}:+`, t: '+', c, o: null, n: i + 1 })),
    head: '',
  }
  return { path, add: lines.length, del: 0, isNew: true, hunks: numberHunks([hunk]) }
}

export const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/'))
export const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)

export function findLine(files: DiffFile[], path: string, needle: string): Line | undefined {
  const f = files.find((x) => x.path === path)
  for (const h of f?.hunks ?? []) for (const l of h.lines) if (l.c.includes(needle)) return l
  return undefined
}

export function lineById(files: DiffFile[], id: string): { line: Line; file: DiffFile } | undefined {
  for (const file of files) for (const h of file.hunks) for (const line of h.lines) if (line.id === id) return { line, file }
  return undefined
}

/** Pairs deletions with additions for the split view. */
export function splitRows(h: Hunk): [Line | null, Line | null][] {
  const rows: [Line | null, Line | null][] = []
  const L = h.lines
  let i = 0
  while (i < L.length) {
    const cur = L[i]!
    if (cur.t === ' ') {
      rows.push([cur, cur])
      i++
      continue
    }
    const dels: Line[] = []
    const adds: Line[] = []
    while (i < L.length && L[i]!.t === '-') dels.push(L[i++]!)
    while (i < L.length && L[i]!.t === '+') adds.push(L[i++]!)
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k] ?? null, adds[k] ?? null])
  }
  return rows
}

/** Applies a change to one line, wherever it is. */
export function patchLine(files: DiffFile[], id: string, patch: Partial<Line>): DiffFile[] {
  return files.map((f) =>
    f.hunks.some((h) => h.lines.some((l) => l.id === id))
      ? { ...f, hunks: f.hunks.map((h) => ({ ...h, lines: h.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) })) }
      : f,
  )
}

/** "github.com/owner/repo/pull/123" in any text. */
export function findPullUrl(text: string): { url: string; number: number } | null {
  const m = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/.exec(text)
  return m ? { url: m[0], number: Number(m[1]) } : null
}
