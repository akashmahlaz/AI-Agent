// Builds what the review screen shows, either from the sample data or from
// a real task: its messages, its diff and its new files.
import { agentOfKey, isMain } from '@/app/team'
import { NAME } from '@/lib/brand'
import { applyParts, emptyStream, type Block } from '@/lib/stream'
import type { ConversationDetail, Message } from '@/lib/queries'
import { duration } from '@/lib/time'
import { findLine, findPullUrl, newFile, parseGitDiff, parseSampleDiff, type DiffFile, type Note, type Who } from './model'
import { attentionTargets, sample, sampleMerge, sampleNotes, type Attention, type BrokenAttempt, type Check, type RelayEntry, type Suite } from './review.data'

export interface Reviewer {
  login: string
  initial: string
  cls: string
  on: boolean
}

export interface ReviewModel {
  id: string
  sample: boolean
  title: string
  /** owner/name, or null when the task has no repository. */
  repo: string | null
  branch: string
  defaultBase: string
  bases: string[]
  worked: string | null
  lead: string
  relay: (RelayEntry & { name?: string })[]
  attention: (Omit<Attention, 'key'> & { key: string; lineId?: string })[]
  checks: Check[]
  /** Unknown on a real task until the agents report test results. */
  tests: number | null
  breakAttempts: number | null
  suites: Suite[] | null
  broke: Record<string, [number, string][]>
  brokenList: BrokenAttempt[]
  files: DiffFile[]
  notes: Note[]
  /** Something to say under the files: a cut diff, or why there are none. */
  filesNote: string | null
  description: string
  reviewers: Reviewer[]
  merge: (base: string) => { ok: boolean; text: string }
  /** A pull request the agent already opened, found in its replies. */
  opened: { url: string; number: number } | null
}

export function buildSample(): ReviewModel {
  const files = parseSampleDiff(sample.diff)
  const notes: Note[] = sampleNotes.map((n, i) => ({
    id: 'n' + i,
    lineId: findLine(files, n.path, n.needle)?.id ?? '',
    state: n.state,
    key: n.key,
    msgs: n.msgs,
    actions: n.actions,
  }))
  return {
    id: 'sample',
    sample: true,
    title: sample.title,
    repo: sample.repo,
    branch: sample.branch,
    defaultBase: 'main',
    bases: sample.bases,
    worked: sample.worked,
    lead: sample.lead,
    relay: sample.relay,
    attention: sample.attention.map((a) => ({ ...a, lineId: findLine(files, attentionTargets[a.key].path, attentionTargets[a.key].needle)?.id })),
    checks: sample.checks(sample.tests),
    tests: sample.tests,
    breakAttempts: sample.breakAttempts,
    suites: sample.suites,
    broke: sample.broke,
    brokenList: sample.brokenList,
    files,
    notes,
    filesNote: null,
    description: sample.description(sample.tests, NAME),
    reviewers: sample.reviewers,
    merge: (base) => sampleMerge[base] ?? { ok: true, text: `Able to merge. No conflicts with ${base}.` },
    opened: null,
  }
}

/** The task's team state (GET /agent/conversations/{id}/team), the parts the review shows. */
export interface TeamView {
  checkRuns: { command: string; status: string; passed: number; failed: number; durationMs: number | null; summary: string }[]
  review: { verdict?: string; summary?: string; attention?: { title: string; detail?: string; path?: string; line?: number }[]; by?: string } | null
  summary: string[] | null
  /** The attempts to break the change. */
  breaks?: { title: string; how: string; test: string | null; broke: boolean; fixed: boolean }[]
  /** The task's runs: the top-level ones' time is how long the agents worked. */
  runs?: { parentRunId: string | null; ms: number | null }[]
}

/** A line note from the review or a person (GET …/review-comments). */
export interface ApiNote {
  id: string
  path: string
  line: number
  side: 'LEFT' | 'RIGHT'
  body: string
  state: string
  severity: string
  author: 'agent' | 'person'
  agent: string | null
  name: string | null
}

/** lovecode, or the workspace's own agent with its name. */
const whoOf = (key: string | null | undefined): { who: Who; name?: string } => (isMain(key) ? { who: 'G' } : { who: 'O', name: agentOfKey(key).name })

/** The diff line a note sits on: the new line, or the removed one on the left. */
function lineFor(files: DiffFile[], path: string, line: number, side: string) {
  const f = files.find((x) => x.path === path)
  for (const h of f?.hunks ?? []) for (const l of h.lines) if (side === 'LEFT' ? l.t === '-' && l.o === line : l.t !== '-' && l.n === line) return l
  return undefined
}

export interface Changes {
  repo: boolean
  diff: string
  truncated?: boolean
  untracked: string[]
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

/** The text of a stored reply, from its content or its text parts. */
function replyText(m: Message): string {
  if (m.content?.trim()) return m.content
  return applyParts(emptyStream(), m.parts ?? [])
    .blocks.filter((b): b is Extract<Block, { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join('\n\n')
}

/** The first paragraph, without Markdown headings, emphasis or links. */
function firstParagraph(text: string, max = 420): string {
  const para = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith('```')) ?? ''
  const plain = para
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
  return plain.length > max ? plain.slice(0, max - 1).trimEnd() + '…' : plain
}

/** Type check, lint, tests and build, read from the commands the agent ran. */
function checksFrom(messages: Message[]): Check[] {
  const kinds: [string, RegExp][] = [
    ['Type check', /\b(tsc|typecheck|type-check|mypy|cargo check)\b/],
    ['Lint', /\b(lint|eslint|clippy|ruff|biome)\b/],
    ['Unit tests', /\b(test|tests|vitest|jest|pytest|cargo test|go test)\b/],
    ['Build', /\b(build)\b/],
  ]
  const found = new Map<string, Check>()
  for (const m of messages) {
    if (m.role === 'user') continue
    for (const b of applyParts(emptyStream(), m.parts ?? []).blocks) {
      if (b.kind !== 'tool' || b.state === 'running') continue
      const said = JSON.stringify(b.args ?? '') + ' ' + b.label
      for (const [label, re] of kinds) {
        if (re.test(said)) found.set(label, { label, detail: b.state === 'done' ? 'passed' : 'failed', ok: b.state === 'done' })
      }
    }
  }
  return kinds.map(([label]) => found.get(label)).filter((c): c is Check => Boolean(c))
}

export function buildReal(
  conv: ConversationDetail,
  changes: Changes | undefined,
  untracked: Record<string, string | undefined>,
  branches: { default: string; branches: string[] } | undefined,
  team?: TeamView,
  apiNotes: ApiNote[] = [],
): ReviewModel {
  const msgs = conv.messages ?? []
  const ask = msgs.find((m) => m.role === 'user')
  // The agent's hand-off: its last reply says what it changed and what it ran.
  const handoff = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content?.trim())
  const replies = msgs.filter((m) => m.role === 'assistant')
  const relay: ReviewModel['relay'] = []
  if (ask) relay.push({ who: 'A', time: clock(ask.createdAt), text: firstParagraph(ask.content) })
  // Each reply says what it did; an own agent's replies in a row are one entry.
  for (const m of replies) {
    const text = firstParagraph(replyText(m))
    if (!text) continue
    const who = whoOf(m.agentKey)
    const prev = relay[relay.length - 1]
    if (prev && who.who === 'O' && prev.name === who.name) {
      prev.text = text
      continue
    }
    relay.push({ ...who, time: clock(m.createdAt), text })
  }
  const files = changes?.repo ? parseGitDiff(changes.diff) : []
  for (const p of changes?.untracked ?? []) {
    const content = untracked[p]
    if (content !== undefined) files.push(newFile(p, content))
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  const add = files.reduce((n, f) => n + f.add, 0)
  const del = files.reduce((n, f) => n + f.del, 0)
  let opened: ReviewModel['opened'] = null
  for (const m of replies) opened = findPullUrl(replyText(m)) ?? opened
  const base = conv.branch ?? branches?.default ?? 'main'
  const last = replies.at(-1)
  // The test runs recorded, newest first per command.
  const runs = team?.checkRuns ?? []
  const byCommand = new Map<string, TeamView['checkRuns'][number]>()
  for (const c of runs) if (!byCommand.has(c.command)) byCommand.set(c.command, c)
  const recorded: Check[] = [...byCommand.values()].map((c) => ({
    label: c.command,
    detail: c.passed || c.failed ? `${c.passed} passed${c.failed ? `, ${c.failed} failed` : ''}${c.durationMs ? ` · ${(c.durationMs / 1000).toFixed(1)}s` : ''}` : c.summary || c.status,
    ok: c.status === 'passed',
  }))
  const tests = recorded.length ? [...byCommand.values()].reduce((n, c) => n + c.passed, 0) : null
  // The review's verdict: what deserves a person's eyes, linked to its line.
  const attention: ReviewModel['attention'] = (team?.review?.attention ?? []).map((a, i) => {
    const l = a.path && a.line ? lineFor(files, a.path, a.line, 'RIGHT') : undefined
    return { key: 'r' + i, text: a.title, where: a.detail ?? (a.path ? `${a.path}${a.line ? ':' + a.line : ''}` : ''), go: l ? 'Go to line' : '', lineId: l?.id }
  })
  // Line notes from the review and from people, on the lines they name.
  const notes: Note[] = []
  for (const n of apiNotes) {
    const l = lineFor(files, n.path, n.line, n.side)
    if (!l) continue
    const who = n.author === 'person' ? { who: 'A' as const } : whoOf(n.agent)
    const state: Note['state'] = n.state === 'resolved' ? 'resolved' : n.state === 'fixed' ? 'fixed' : n.author === 'person' ? 'pending' : n.severity === 'note' ? 'info' : 'open'
    notes.push({
      id: n.id,
      lineId: l.id,
      state,
      msgs: [{ ...who, text: n.body }],
      actions:
        n.author === 'agent' && state !== 'resolved' && state !== 'fixed'
          ? [
              { act: 'askfix', label: 'Ask the agent to fix it', primary: true },
              { act: 'resolve', label: 'Resolve' },
            ]
          : undefined,
    })
  }
  return {
    id: conv._id,
    sample: false,
    title: conv.title,
    repo: conv.repo ?? null,
    // Without a branch of its own yet, opening the pull request makes one.
    branch: conv.workBranch || 'a new branch',
    defaultBase: base,
    bases: branches ? [...new Set([base, ...branches.branches])] : [base],
    // How long the agents worked: their runs' time (each top-level run once), else the task's age.
    worked: team?.runs?.some((x) => !x.parentRunId && x.ms)
      ? duration(team.runs.filter((x) => !x.parentRunId).reduce((a, x) => a + (x.ms ?? 0), 0))
      : duration(Date.parse(conv.updatedAt) - Date.parse(conv.createdAt)),
    lead: handoff ? firstParagraph(handoff.content, 300) : ask ? firstParagraph(ask.content, 300) : 'Here is what the agent changed in this task.',
    relay,
    attention,
    checks: recorded.length ? recorded : checksFrom(msgs),
    tests,
    breakAttempts: team?.breaks?.length ? team.breaks.length : null,
    suites: null,
    broke: {},
    // What broke the change first (then fixed, or still open).
    brokenList: (team?.breaks ?? [])
      .filter((b) => b.broke)
      .map((b) => ({ title: b.title + (b.fixed ? '' : ' (not fixed yet)'), text: b.how + (b.test ? ` Covered by ${b.test}.` : '') })),
    files,
    notes,
    filesNote: !conv.repo
      ? 'This task has no repository, so there is nothing to compare.'
      : changes && files.length === 0
        ? 'No changes yet. They show here once the agent edits a file.'
        : changes?.truncated
          ? 'The diff is too long to show in full.'
          : null,
    description: [
      '## What',
      firstParagraph(ask?.content ?? conv.title, 600),
      '',
      '## Changes',
      ...files.map((f) => `- \`${f.path}\`${f.isNew ? ' (new)' : ''}`),
      ...(team?.summary?.length ? ['', '## Summary', ...team.summary.map((b) => `- ${b}`)] : []),
      ...(recorded.length ? ['', '## Checks', ...recorded.map((c) => `- ${c.ok ? '✓' : '✗'} \`${c.label}\`: ${c.detail}`)] : []),
      ...(last ? ['', '## Notes', firstParagraph(replyText(last), 800)] : []),
      '',
      `Changed ${files.length} file${files.length === 1 ? '' : 's'}, +${add} −${del}. Written with ${NAME}.`,
    ].join('\n'),
    reviewers: [],
    merge: (b) => ({ ok: true, text: `The agent checks for conflicts with ${b} when it opens the pull request.` }),
    opened,
  }
}
