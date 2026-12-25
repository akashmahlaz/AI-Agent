// How the palette finds things and turns a sentence into a task, as the
// design does it: every word must match somewhere; a title match counts
// most; a prefix picks the scope (> commands, @ people, # pull requests).
import { HINTS, REPOS, SECN, TASKS, cmdById, type Entry, type Scope, type TaskEntry, type WsEntry } from './palette.data'

/** A row of the result list: a section title, a result, or "start a task". */
export type NewRow = { type: 'new'; id: 'new'; text: string; repo: string; why?: string; forced?: boolean }
export type Row = Entry | WsEntry | NewRow
export type Sec = { sec: string; more?: number; k?: Scope }
export type Line = Row | Sec | { type: 'none' }
export const isSec = (l: Line): l is Sec => 'sec' in l
export const isRow = (l: Line): l is Row => !isSec(l) && l.type !== 'none'

/** A page pushed on the palette (switch workspace, stop agents, start a task in a repository). */
export type Page = { kind: 'ws' | 'stop' | 'compose'; label: string; icon: 'ws' | 'stop' | 'repo'; ph: string; repo?: string }

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function score(e: Entry, words: string[]) {
  const t = e.title.toLowerCase()
  const h = (e.title + ' ' + (e.sub || '') + ' ' + (e.kw || '')).toLowerCase()
  let s = 0
  for (const w of words) {
    if (t.startsWith(w)) s += 30
    else if (new RegExp('\\b' + w.replace(/[^\w#]/g, '')).test(t)) s += 20
    else if (t.includes(w)) s += 12
    else if (h.includes(w)) s += 5
    else return 0
  }
  return s + (e.type === 'task' && e.s !== 'done' ? 2 : 0)
}

export function parse(raw: string, scope: Scope) {
  let s: Scope | 'pr' = scope
  let text = raw.trim()
  if (text.startsWith('>')) (s = 'cmd'), (text = text.slice(1))
  else if (text.startsWith('@')) (s = 'person'), (text = text.slice(1))
  else if (text.startsWith('#')) (s = 'pr'), (text = text.slice(1))
  text = text.trim()
  return { s, text, words: text.toLowerCase().split(/\s+/).filter(Boolean) }
}

export function guessRepo(text: string): { repo: string; why: string } {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) || []
  for (const [repo, keys] of Object.entries(HINTS)) {
    const w = words.find((x) => keys.includes(x))
    if (w) return { repo, why: `from “${w}”` }
  }
  const named = REPOS.find((r) => text.toLowerCase().includes(r.title))
  if (named) return { repo: named.title, why: 'named in your words' }
  return { repo: 'kirana-app', why: 'the repository you have open' }
}

const STOP = ['the', 'a', 'an', 'to', 'on', 'in', 'for', 'of', 'and', 'with', 'when', 'it', 'is', 'that', 'so', 'please']
export function branchFor(text: string) {
  const w = (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter((x) => !STOP.includes(x)).slice(0, 5)
  return 'lc/' + (w.join('-') || 'new-task')
}

export const looksLikeTask = (text: string) =>
  text.split(/\s+/).length >= 3 || /^(add|fix|make|write|remove|update|upgrade|move|rename|find|speed|stop|show|hide|support|refactor|test)\b/i.test(text)

/** Splits `text` into plain and <mark>ed parts for the words searched. */
export function marks(text: string, words: string[]): { t: string; m: boolean }[] {
  const ws = words.filter(Boolean).sort((a, b) => b.length - a.length)
  if (!ws.length) return [{ t: text, m: false }]
  const re = new RegExp('(' + ws.map(esc).join('|') + ')', 'ig')
  return text
    .split(re)
    .filter((t) => t !== '')
    .map((t) => ({ t, m: ws.some((w) => w.toLowerCase() === t.toLowerCase()) }))
}

type Ctx = { q: string; scope: Scope; page: Page | null; offline: boolean; loadingOnly: boolean; all: Entry[]; ws: 'team' | 'personal' }

/** The palette's result list for what's typed, as the design builds it. */
export function build({ q, scope, page, offline, loadingOnly, all, ws }: Ctx): Line[] {
  const { s, text, words } = parse(q, scope)
  const tasks = all.filter((e): e is TaskEntry => e.type === 'task')
  let rows: Line[] = []
  if (page?.kind === 'ws') {
    return [
      { sec: 'Your workspaces' },
      { type: 'wsrow', id: 'w1', title: 'Kirana Labs', sub: 'Team · 48 members · you are the owner', kw: '', cur: ws === 'team', ws: 'team' },
      { type: 'wsrow', id: 'w2', title: 'Personal', sub: 'Pro · just you', kw: '', cur: ws === 'personal', ws: 'personal' },
      { sec: 'More' },
      { type: 'cmd', id: 'w3', title: 'Create a workspace', sub: 'For another company or a side project', kw: '', href: '/workspace/new', ic: 'plus' },
    ]
  }
  if (page?.kind === 'stop') {
    return [
      { sec: 'Stop the agents on “Add UPI payments at checkout”?' },
      { type: 'cmd', id: 'x1', title: 'Stop 2 working agents', sub: 'Coder and Tester stop now. Files and the thread are kept, and you can resume later', kw: '', act: 'dostop', ic: 'stop', danger: true },
      { type: 'cmd', id: 'x2', title: 'Keep them working', sub: 'Go back', kw: '', act: 'pop', ic: 'back' },
    ]
  }
  if (page?.kind === 'compose') {
    const repo = page.repo!
    rows.push({ sec: 'Start a task in ' + repo }, { type: 'new', id: 'new', text: text || '', repo, forced: true })
    const recent = tasks.filter((t) => t.r === repo).slice(0, 4)
    if (recent.length) rows.push({ sec: 'Recent in ' + repo }, ...recent)
    return tidy(rows)
  }
  if (loadingOnly) return []
  if (!text) {
    if (s === 'all') {
      rows.push(
        { sec: 'Jump back in' },
        TASKS[0]!,
        TASKS[1]!,
        TASKS[2]!,
        { sec: 'Suggested' },
        cmdById('c-start-billing-api'),
        cmdById('c-rev248'),
        cmdById('c-ws'),
        cmdById('c-invite'),
        { sec: 'Go to' },
        cmdById('c-inbox'),
        cmdById('c-board'),
        cmdById('c-analytics'),
        cmdById('c-admin'),
      )
      if (offline) rows = rows.filter((r) => isSec(r) || (isRow(r) && (r.type === 'cmd' || r.type === 'setting')))
      return tidy(rows)
    }
    const pool = s === 'pr' ? tasks.filter((t) => t.pr) : all.filter((e) => e.type === s)
    rows.push({ sec: s === 'pr' ? 'Pull requests' : SECN[s] }, ...pool.filter((e) => !offline || e.type === 'cmd' || e.type === 'setting'))
    return tidy(rows)
  }
  let found = all.map((e) => ({ e, sc: score(e, words) })).filter((x) => x.sc > 0)
  if (s === 'pr') found = found.filter((x) => x.e.type === 'task' && x.e.pr)
  else if (s !== 'all') found = found.filter((x) => x.e.type === s)
  if (offline) found = found.filter((x) => x.e.type === 'cmd' || x.e.type === 'setting')
  found.sort((a, b) => b.sc - a.sc)
  const best = found[0]?.sc ?? 0
  const taskRow: NewRow = { type: 'new', id: 'new', text, ...guessRepo(text) }
  const showTask = s === 'all' || s === 'task'
  const first = showTask && looksLikeTask(text) && best < 40
  if (first) rows.push({ sec: 'Start a task' }, taskRow)
  const order: Entry['type'][] = []
  found.forEach((x) => !order.includes(x.e.type) && order.push(x.e.type))
  order.forEach((k) => {
    const list = found.filter((x) => x.e.type === k).map((x) => x.e)
    const cap = s === 'all' ? 4 : 50
    rows.push({ sec: SECN[k], more: list.length > cap ? list.length - cap : 0, k }, ...list.slice(0, cap))
  })
  if (showTask && !first) rows.push({ sec: 'Or start a task' }, taskRow)
  // Nothing matched every word: show tasks that share a word, so nobody
  // starts the same work twice.
  if (showTask && !found.length && looksLikeTask(text)) {
    const long = words.filter((w) => w.length > 3).map((w) => w.replace(/s$/, ''))
    const near = tasks.filter((t) => long.some((w) => (t.title + ' ' + t.kw).toLowerCase().includes(w))).slice(0, 4)
    if (near.length) rows.push({ sec: 'Similar work already in Kirana Labs' }, ...near)
  }
  if (!found.length && !showTask) rows.push({ type: 'none' })
  return tidy(rows)
}

/** Drops a section title with nothing under it. */
const tidy = (rows: Line[]) => rows.filter((r, i) => !isSec(r) || (rows[i + 1] && !isSec(rows[i + 1]!)))

/** How many results each scope tab would show for the words typed. */
export function scopeCount(all: Entry[], k: Scope, words: string[]) {
  return all.filter((e) => (k === 'all' || e.type === k) && score(e, words) > 0).length
}

