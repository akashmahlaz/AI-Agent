// How the palette finds things and turns a sentence into a task, as the
// design does it: every word must match somewhere; a title match counts
// most; a prefix picks the scope (> commands, @ people, # pull requests).
import { HINTS, REPOS, SECN, type CmdEntry, type Entry, type Scope, type TaskEntry, type WsEntry } from './palette.data'

/** A row of the result list: a section title, a result, or "start a task". */
export type NewRow = {
  type: 'new'
  id: 'new'
  text: string
  repo: string
  why?: string
  forced?: boolean
  /** owner/name for the run, and the branch the work starts from (live only). */
  full?: string
  from?: string
}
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

export type Guess = { repo: string; why: string; full?: string; from?: string }

/** The sample workspace's guess, from fixed keyword lists (the design's). */
export function guessRepo(text: string): Guess {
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

/**
 * What the palette searches and suggests: the design's sample workspace
 * (preview states) or the person's real one (live.ts).
 */
export type Pack = {
  all: Entry[]
  /** "Jump back in", "Suggested" and "Go to" for an empty box. */
  jump: Entry[]
  suggest: Entry[]
  goto: Entry[]
  /** The switch-workspace page's rows. */
  ws: (WsEntry | CmdEntry)[]
  /** The task open on this page, when its agents can be stopped. */
  stop: { title: string; agents: string[] } | null
  /** The workspace's name, for "Similar work already in …". */
  home: string
  guess: (text: string) => Guess
}

type Ctx = { q: string; scope: Scope; page: Page | null; offline: boolean; loadingOnly: boolean; pack: Pack }

const and = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1])

/** The palette's result list for what's typed, as the design builds it. */
export function build({ q, scope, page, offline, loadingOnly, pack }: Ctx): Line[] {
  const { all } = pack
  const { s, text, words } = parse(q, scope)
  const tasks = all.filter((e): e is TaskEntry => e.type === 'task')
  let rows: Line[] = []
  if (page?.kind === 'ws') {
    const words = text.toLowerCase()
    const list = pack.ws.filter((r) => r.type !== 'wsrow' || !words || r.title.toLowerCase().includes(words))
    const more = list.findIndex((r) => r.type === 'cmd')
    const mine = more < 0 ? list : list.slice(0, more)
    return tidy([{ sec: 'Your workspaces' }, ...mine, ...(more < 0 ? [] : [{ sec: 'More' }, ...list.slice(more)])])
  }
  if (page?.kind === 'stop') {
    const stop = pack.stop ?? { title: 'this task', agents: [] }
    const n = stop.agents.length
    return [
      { sec: `Stop the agents on “${stop.title}”?` },
      {
        type: 'cmd',
        id: 'x1',
        title: n ? `Stop ${n} working agent${n > 1 ? 's' : ''}` : 'Stop the task',
        sub: `${n ? and(stop.agents) + (n > 1 ? ' stop' : ' stops') : 'It stops'} now. Files and the thread are kept, and you can resume later`,
        kw: '',
        act: 'dostop',
        ic: 'stop',
        danger: true,
      },
      { type: 'cmd', id: 'x2', title: 'Keep them working', sub: 'Go back', kw: '', act: 'pop', ic: 'back' },
    ]
  }
  if (page?.kind === 'compose') {
    const repo = page.repo!
    rows.push({ sec: 'Start a task in ' + repo }, { type: 'new', id: 'new', ...pack.guess(repo), text: text || '', repo, forced: true })
    const recent = tasks.filter((t) => t.r === repo).slice(0, 4)
    if (recent.length) rows.push({ sec: 'Recent in ' + repo }, ...recent)
    return tidy(rows)
  }
  if (loadingOnly) return []
  if (!text) {
    if (s === 'all') {
      rows.push({ sec: 'Jump back in' }, ...pack.jump, { sec: 'Suggested' }, ...pack.suggest, { sec: 'Go to' }, ...pack.goto)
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
  const taskRow: NewRow = { type: 'new', id: 'new', text, ...pack.guess(text) }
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
    if (near.length) rows.push({ sec: 'Similar work already in ' + pack.home }, ...near)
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

