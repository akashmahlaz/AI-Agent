// A real shared task (GET /shares/{id}) in the design's shapes
// (share.data.ts): the story becomes the replay's steps, the diff the
// changed files with the Reviewer's notes under their lines, the checks the
// test box, and the link's own facts the top bar. Plus the calls behind
// Manage link and "Ask for a new link".
import { ApiError, api, post } from '@/lib/api'
import { duration } from '@/lib/time'
import { splitDiff } from '@/lib/diff'
import { VIEW, type Actor, type ChangedFile, type DiffLine, type Run, type Step } from './share.data'

export interface ShareResponse {
  link: { id: string; includeCode: boolean; expiresAt: string | null; revokedAt: string | null; views: number; createdAt: string }
  workspace: string
  mine: boolean
  task: { id: string; title: string; repo: string | null; base: string | null; branch: string | null; owner: string; createdAt: string; updatedAt: string }
  steps: { who: string | null; head: string; text: string; at: string }[]
  team: {
    diff: { added: number; removed: number; files: number; top: [string, number, number][] }
    checkRuns: { command: string; status: string; passed: number; failed: number; durationMs: number | null; summary: string; outputTail: string }[]
    review: { verdict?: string; summary?: string; attention?: { title: string; detail?: string }[] } | null
    summary: string[] | null
    pr: { number: number | null; state: string | null; checks: { passed?: number; failed?: number; pending?: number } | null; mergedAt: string | null }
    runs: { agent: string | null; startedAt: string | null; completedAt: string | null }[]
    plan: { steps?: { text: string }[] } | null
  }
  notes: { path: string; side: string; line: number; agent: string | null; body: string; severity: string; state: string }[]
  diff: { diff: string; files: { path: string; added: number; removed: number }[] } | null
}

/** Why a link doesn't open: the gate the page shows. */
export type ShareGate = { kind: 'expired' | 'revoked' | 'noaccess'; workspace: string; by?: string; title?: string; sso?: boolean }

export const shareQuery = (id: string) => ({
  queryKey: ['share', id] as const,
  queryFn: async (): Promise<{ data?: ShareResponse; gate?: ShareGate; missing?: boolean }> => {
    try {
      return { data: await api<ShareResponse>(`/shares/${encodeURIComponent(id)}`) }
    } catch (e) {
      if (e instanceof ApiError) {
        const ws = typeof e.detail?.workspace === 'string' ? e.detail.workspace : ''
        if (e.code === 'not_a_member') return { gate: { kind: 'noaccess', workspace: ws, sso: e.detail?.sso === true } }
        const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
        if (e.code === 'revoked' || e.code === 'expired') return { gate: { kind: e.code, workspace: ws, by: str(e.detail?.by), title: str(e.detail?.title) } }
        if (e.status === 404) return { missing: true }
      }
      throw e
    }
  },
  retry: false,
  staleTime: 60_000,
})

export const shareApi = {
  update: (id: string, body: { expires_in_days?: number; include_code?: boolean }) =>
    api(`/shares/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  revoke: (id: string) => post(`/shares/${encodeURIComponent(id)}/revoke`, {}),
  requestNew: (id: string) => post(`/shares/${encodeURIComponent(id)}/request-new`, {}),
}

const ACTORS = new Set(['P', 'C', 'T', 'R', 'U'])
const CH: Record<Actor, [string, string]> = {
  U: ['Request', 'asked the team'],
  P: ['Plan', 'planned the work'],
  C: ['Build', 'made the change in a private sandbox'],
  T: ['Tests', 'ran the checks'],
  R: ['Review', 'read the change'],
}

const short = (t: string, n: number) => {
  const one = t.replace(/```[\s\S]*?```/g, '').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

/** Days until a time, rounded up (-1: never). */
export const daysLeft = (at: string | null) => (at ? Math.max(0, Math.ceil((Date.parse(at) - Date.now()) / 86_400_000)) : -1)

const day = (at: string) => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' })

/** Everything the page shows, from the server's answer. */
export function fromServer(d: ShareResponse) {
  // The story: one step per turn of the conversation (an agent's steps in a
  // row are one), timed from the request.
  const start = Date.parse(d.steps[0]?.at ?? d.task.createdAt)
  const steps: Step[] = []
  for (const s of d.steps) {
    const a = (s.who && ACTORS.has(s.who) ? s.who : 'C') as Actor
    const last = steps[steps.length - 1]
    if (last && last.a === a && a !== 'U') {
      const more = short(s.text, 300)
      if (more && String(last.p[0]).length < 600) last.p = [String(last.p[0]) + ' ' + more]
      continue
    }
    const [ch, h] = CH[a]
    steps.push({ t: Math.max(steps.length ? steps[steps.length - 1]!.t + 1 : 0, Math.round((Date.parse(s.at) - start) / 1000)), a, ch, h, p: [short(s.text, 400)] })
  }
  if (!steps.length) steps.push({ t: 0, a: 'U', ch: 'Request', h: 'asked the team', p: [d.task.title] })
  // Plan steps show under the Planner's step, as the design's terminal.
  const plan = d.team.plan?.steps ?? []
  const planStep = steps.find((s) => s.a === 'P')
  if (planStep && plan.length) planStep.term = plan.map((p): Run[] => [{ p: '✓' }, ' ' + p.text])
  const checks = d.team.checkRuns ?? []
  const testStep = steps.find((s) => s.a === 'T')
  if (testStep && checks[0]) testStep.term = [[checks[0].status === 'passed' ? { p: `Tests  ${checks[0].passed} passed` } : { f: `Tests  ${checks[0].failed} failed` }, ' · ' + checks[0].command]]

  // The files: the diff when the link includes code, else the stored totals.
  const notes = d.notes.filter((n) => n.state !== 'resolved')
  let files: ChangedFile[]
  if (d.diff) {
    const parsed = splitDiff(d.diff.diff)
    files = d.diff.files.map((f) => {
      const p = parsed.find((x) => x.path === f.path)
      let lines: DiffLine[] | null = null
      if (p) {
        lines = []
        let oldN = 0
        let newN = 0
        for (const raw of p.text.split('\n')) {
          const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(raw)
          if (hunk) {
            oldN = +hunk[1]!
            newN = +hunk[2]!
            continue
          }
          if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |\\)/.test(raw)) continue
          let k: ' ' | '+' | '-' = ' '
          let n: number
          if (raw.startsWith('+')) {
            k = '+'
            n = newN++
          } else if (raw.startsWith('-')) {
            k = '-'
            n = oldN++
          } else {
            n = newN++
            oldN++
          }
          lines.push({ n, k, text: raw.slice(1) })
          for (const note of notes)
            if (note.path === f.path && note.line === n && (note.side === 'LEFT') === (k === '-'))
              lines.push({ note: (note.agent && ACTORS.has(note.agent) ? note.agent : 'R') as Actor, text: note.body })
          if (lines.length > 400) break
        }
      }
      return { name: f.path, add: f.added, del: f.removed, lines }
    })
  } else {
    files = (d.team.diff.top ?? []).map(([name, add, del]) => ({ name, add, del, lines: null }))
  }

  // Tests: every recorded check, newest first.
  const passed = checks.reduce((a, c) => a + c.passed, 0)
  const failed = checks.reduce((a, c) => a + c.failed, 0)
  const ms = checks.reduce((a, c) => a + (c.durationMs ?? 0), 0)
  const log: Run[][] = (checks[0]?.outputTail ?? '').split('\n').map((l) => [l])

  // How long the team worked: its runs from first start to last end.
  const starts = d.team.runs.map((r) => (r.startedAt ? Date.parse(r.startedAt) : NaN)).filter(Number.isFinite)
  const ends = d.team.runs.map((r) => (r.completedAt ? Date.parse(r.completedAt) : NaN)).filter(Number.isFinite)
  const worked = starts.length && ends.length ? Math.max(...ends) - Math.min(...starts) : 0
  const team = [...new Set(d.team.runs.map((r) => r.agent).filter((a): a is string => !!a && ACTORS.has(a)))] as Actor[]
  const review = d.team.review
  const repo = d.task.repo?.split('/').pop() ?? ''
  const prChecks = d.team.pr.checks
  const checkTotal = prChecks ? (prChecks.passed ?? 0) + (prChecks.failed ?? 0) + (prChecks.pending ?? 0) : 0

  const view: typeof VIEW = {
    initial: (d.task.owner || '?').slice(0, 1).toUpperCase(),
    branch: d.task.branch ?? '',
    base: d.task.base ?? 'main',
    group: '',
    worked: worked >= 1000 ? duration(worked) : '',
    minutes: Math.max(1, Math.round((steps[steps.length - 1]!.t || 60) / 60)),
    team: team.length ? (['P', 'C', 'T', 'R'] as Actor[]).filter((a) => team.includes(a)) : ['P', 'C', 'T', 'R'],
    stats: { files: d.team.diff.files || files.length, add: d.team.diff.added, del: d.team.diff.removed, tests: checks.length ? passed : null, breaks: null, notes: review?.attention?.length ?? 0 },
    changed: d.team.summary?.length ? d.team.summary : [review?.summary || d.task.title],
    tested: checks.length ? checks.slice(0, 3).map((c) => `${c.command}: ${c.summary || (c.status === 'passed' ? 'passed' : 'failed')}`) : ['No checks were recorded'],
    watch: review?.attention?.length ? review.attention.map((a) => (a.detail ? `${a.title}. ${a.detail}` : a.title)) : ['Nothing was left for a person'],
    pr: {
      n: d.team.pr.number,
      state: d.team.pr.state,
      line: d.team.pr.number ? `#${d.team.pr.number} · opened by ${d.task.owner}` : 'No pull request yet',
      checks: checkTotal ? `${prChecks?.passed ?? 0} of ${checkTotal} passing` : 'None reported',
      reviewer: review?.verdict === 'approve' ? 'Reviewer approved' : review?.verdict ? 'Reviewer asked for changes' : null,
    },
    review: `/review/${d.task.id}`,
    task: `/chat/${d.task.id}`,
    tests: {
      passed,
      failed,
      dur: ms ? (ms >= 60_000 ? duration(ms) : `${(ms / 1000).toFixed(1)}s`) : '',
      runs: checks.map((c) => ({ ok: c.status === 'passed', title: c.command, detail: c.summary })),
    },
    sample: false,
  }
  return {
    steps,
    start,
    files,
    log,
    user: d.task.owner,
    link: { by: d.task.owner, on: day(d.link.createdAt), workspace: d.workspace, repo, title: d.task.title, expiries: [[1, 'In 1 day'], [7, 'In 7 days'], [30, 'In 30 days'], [0, 'Never']] as const, days: daysLeft(d.link.expiresAt) },
    view,
  }
}
