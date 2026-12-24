export interface FileDiff {
  path: string
  text: string
  added: number
  removed: number
}

/** Splits `git diff` output into one entry per file, with line counts. */
export function splitDiff(diff: string): FileDiff[] {
  const out: FileDiff[] = []
  for (const part of diff.split(/^(?=diff --git )/m)) {
    if (!part.startsWith('diff --git ')) continue
    const header = part.slice(0, part.indexOf('\n'))
    const path = /^diff --git a\/.* b\/(.*)$/.exec(header)?.[1] ?? header
    const { added, removed } = countLines(part)
    out.push({ path, text: part.trimEnd(), added, removed })
  }
  return out
}

/** Added and removed lines in a unified diff, headers left out. */
export function countLines(diff: string) {
  let added = 0
  let removed = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added++
    else if (line.startsWith('-') && !line.startsWith('---')) removed++
  }
  return { added, removed }
}

/** Files a patch touches, from its +++ (or --- for deletions) headers. */
export function patchFiles(diff: string): { path: string; added: number; removed: number }[] {
  const out: { path: string; added: number; removed: number }[] = []
  let cur: { path: string; added: number; removed: number } | null = null
  let minus = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) minus = line.slice(4).replace(/^a\//, '').trim()
    else if (line.startsWith('+++ ')) {
      let p = line.slice(4).replace(/^b\//, '').trim()
      if (p === '/dev/null') p = minus
      cur = { path: p, added: 0, removed: 0 }
      out.push(cur)
    } else if (cur && line.startsWith('+')) cur.added++
    else if (cur && line.startsWith('-')) cur.removed++
  }
  return out
}

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk'
  /** The line's number: the old file's for removed lines, the new file's otherwise. */
  n?: number
  text: string
}

/** One file's unified diff as numbered lines, file headers left out. */
export function diffLines(fileDiff: string): DiffLine[] {
  const out: DiffLine[] = []
  let oldN = 0
  let newN = 0
  let inHunk = false
  const lines = fileDiff.split('\n')
  // A trailing newline would read as one more empty context line.
  if (lines[lines.length - 1] === '') lines.pop()
  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line)
    if (hunk) {
      oldN = Number(hunk[1])
      newN = Number(hunk[2])
      inHunk = true
      out.push({ kind: 'hunk', text: line })
    } else if (!inHunk || line.startsWith('\\')) {
      continue
    } else if (line.startsWith('+')) {
      out.push({ kind: 'add', n: newN++, text: line.slice(1) })
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', n: oldN++, text: line.slice(1) })
    } else if (line.startsWith(' ') || line === '') {
      out.push({ kind: 'ctx', n: newN++, text: line.slice(1) })
      oldN++
    }
  }
  return out
}
