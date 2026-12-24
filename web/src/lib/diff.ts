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
