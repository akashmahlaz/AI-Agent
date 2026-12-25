// How the policy layers combine (design: policies.html): the workspace sets
// the ceiling, groups narrow it, exceptions loosen one rule for one person.
// Pure functions over a Policy, so the page, the "what can one person do"
// panel and the request checker all read the same answer.
import { GN, GSIZE, LV, P, R, RANK, RULES, type Act, type Exception, type Policy, type Rich, type Rule, type RuleId, type Val } from './policies.data'

export const isSet = (r: Rule) => r.type === 'set'
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const fmtDate = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const list = (v: Val | undefined) => (Array.isArray(v) ? v : [])

/** A value as words: "6 tasks", "workspace keys only", "main, release/*". */
export function valLabel(r: Rule, v: Val | undefined): string {
  if (r.type === 'num') return v + ' ' + r.unit
  if (r.type === 'choice' || r.type === 'review') return v === undefined ? 'what each repository asks for' : r.labels![v as string]!
  if (isSet(r)) return list(v).length ? list(v).join(', ') : 'nothing'
  return ''
}

/** The strictest of several choices (the order lists the strictest first). */
export const strictest = (order: string[], vals: string[]) => vals.reduce((a, b) => (order.indexOf(a) <= order.indexOf(b) ? a : b))

/** Does the group set this rule itself? */
export const own = (pol: Policy, g: string, id: RuleId) => pol.GP[g]?.[id] !== undefined

/** A rule's value in a group: its own, or the workspace's. Protected branches add up. */
export function gval(pol: Policy, g: string, id: RuleId): Val | undefined {
  const o = pol.GP[g]?.[id]
  if (id === 'protected') return [...list(pol.WS.protected), ...list(o)]
  if (id === 'review') return o
  return o !== undefined ? o : pol.WS[id]
}

/** The value a scope shows for a rule. */
export function scopeVal(pol: Policy, scope: string, id: RuleId, repo?: string | null): Val | undefined {
  if (id === 'review') return scope === 'Workspace' ? pol.RV[repo!] : pol.GP[scope]?.review
  return scope === 'Workspace' ? pol.WS[id] : gval(pol, scope, id)
}

export const reviewFor = (pol: Policy, groups: string[], repo: string) =>
  strictest(R.review.order!, [pol.RV[repo]!, ...groups.map((g) => pol.GP[g]?.review as string | undefined).filter((x): x is string => !!x)])

export interface LayerVal {
  k: string
  v: Val | undefined
  own?: boolean
  x?: Exception
}
export interface Resolved {
  fin: Val
  L: LayerVal[]
  x?: Exception
}
export type Effective = Partial<Record<RuleId, Resolved>> & { reviewPer: [string, string][] }

/** Everything one person ends up with, layer by layer. */
export function resolve(pol: Policy, X: Exception[], person: string, groupsOverride?: string[]): Effective {
  const p = P[person]!
  const gs = groupsOverride ?? p.groups
  const out = { reviewPer: [] } as unknown as Effective
  const WS = pol.WS
  for (const r of RULES) {
    if (r.type === 'fixed' || r.type === 'review') continue
    const L: LayerVal[] = [{ k: 'Workspace', v: WS[r.id] }, ...gs.map((g) => ({ k: g, v: gval(pol, g, r.id), own: own(pol, g, r.id) }))]
    let fin: Val
    if (!gs.length) fin = WS[r.id]!
    else if (r.combine === 'and') fin = list(WS[r.id]).filter((x) => gs.every((g) => list(gval(pol, g, r.id)).includes(x)))
    else if (r.combine === 'or') fin = list(WS.repos).filter((x) => gs.some((g) => list(gval(pol, g, r.id)).includes(x)))
    else if (r.combine === 'add') fin = [...new Set(gs.flatMap((g) => list(gval(pol, g, r.id))))]
    else if (r.type === 'num') fin = Math.min(...gs.map((g) => gval(pol, g, r.id) as number))
    else fin = strictest(r.order!, gs.map((g) => gval(pol, g, r.id) as string))
    const x = X.find((e) => e.person === person && e.rule === r.id)
    if (x) {
      L.push({ k: 'Exception', v: x.value, x })
      fin = Math.min(x.value, WS[r.id] as number)
    }
    out[r.id] = { fin, L, x }
  }
  out.reviewPer = list(out.repos!.fin).map((rp) => [rp, reviewFor(pol, gs, rp)])
  return out
}

/** Where a person's value comes from, in a few words. */
export function from(pol: Policy, E: Effective, id: RuleId) {
  const e = E[id]!
  if (e.x) return `Exception until ${fmtDate(e.x.until)}`
  const g = e.L.filter((l) => l.own && !same(l.v, pol.WS[id]))
  return g.length ? `Narrowed by ${g.map((l) => l.k).join(' and ')}` : 'Workspace rule'
}

/** The lowest value a person's groups allow for a numeric rule. */
export const groupVal = (pol: Policy, groups: string[], id: RuleId) =>
  groups.length ? Math.min(...groups.map((g) => gval(pol, g, id) as number)) : (pol.WS[id] as number)

/* ---------- the request checker ---------- */

export interface Step {
  st: 'ok' | 'no' | 'na'
  k: string
  d: Rich
}
export interface Verdict {
  S: Step[]
  ok: boolean
  /** Allowed, on a condition (a review first). */
  cond?: { b: Rich; s: Rich }
  why: { b: Rich; s?: Rich }
}

const glob = (p: string, b: string) => (p.endsWith('*') ? b.startsWith(p.slice(0, -1)) : p === b)
const m = (s: string) => ({ mono: s })

/** Trace one request through every layer, as the design's checker does. */
export function evaluate(pol: Policy, X: Exception[], person: string, groupsOverride: string[] | undefined, act: Act, obj: string): Verdict {
  const p = P[person]!
  const gs = groupsOverride ?? p.groups
  const E = resolve(pol, X, person, groupsOverride)
  const WS = pol.WS
  const S: Step[] = []
  let ok = true
  let cond: Verdict['cond']
  let why: Verdict['why'] = { b: [''] }
  const no = (k: string, d: Rich, w: Verdict['why']) => {
    S.push({ st: 'no', k, d })
    ok = false
    why = w
  }
  if (act === 'pr') {
    const [br = '', repo = ''] = obj.split('@')
    if (!list(E.repos!.fin).includes(repo))
      no('Repository', [`None of ${p.first}'s groups work in `, m(repo), '.'], { b: ['Blocked by repository.'], s: [`${p.first} can't start work in `, m(repo), ', so there\u2019s no pull request to open.'] })
    else S.push({ st: 'ok', k: 'Repository', d: [`${p.first} may work in `, m(repo), '.'] })
    if (ok) {
      const wsHit = list(WS.protected).find((x) => glob(x, br))
      if (wsHit)
        no('Workspace', [m(br), ' matches the protected branch ', m(wsHit), '.'], { b: ['Blocked by the workspace.'], s: ['Agents never push to ', m(wsHit), '. They open the pull request from their own lc/ branch, and a person merges it.'] })
      else S.push({ st: 'ok', k: 'Workspace', d: ['Not a protected branch here.'] })
    }
    for (const g of gs) {
      if (!ok) {
        S.push({ st: 'na', k: g, d: ['Not checked. An earlier layer already said no.'] })
        continue
      }
      const hit = list(pol.GP[g]?.protected).find((x) => glob(x, br))
      if (hit) no(g, [`${g} also protects `, m(hit), '.'], { b: [`Blocked by ${g}.`], s: [`${g} protects `, m(hit), `. A ${g} lead merges there by hand.`] })
      else S.push({ st: 'ok', k: g, d: [`${g} adds no rule for this branch.`] })
    }
    if (ok) {
      const lvOpen = E.prOpen!.fin as string
      if (p.rank < LV[lvOpen]!)
        no('Role', [`${R.prOpen.labels![lvOpen]} may open them. ${p.first} is a ${p.role}.`], { b: ['Blocked by role.'], s: [`${p.first} can follow the task and comment. Someone with a higher role opens the pull request.`] })
      else {
        S.push({ st: 'ok', k: 'Role', d: [`${p.lead.length && RANK[p.role]! < 2 ? 'Group leads' : p.role + 's'} may open pull requests.`] })
        const lv = reviewFor(pol, gs, repo)
        if (lv !== 'none') {
          S.push({ st: 'ok', k: 'Review', d: [`Needs ${R.review.labels![lv]} first.`] })
          cond = { b: ['Allowed after review.'], s: [`The pull request opens once it has ${R.review.labels![lv]}. The request waits in their `, { to: '/inbox', text: 'inbox' }, '.'] }
        } else {
          S.push({ st: 'na', k: 'Review', d: [m(repo), ' asks for no person to sign off.'] })
          why = { b: ['Allowed right away.'], s: ['Only the Reviewer agent checks it. Consider requiring a teammate\u2019s approval here.'] }
        }
      }
    }
  }
  if (act === 'repo') {
    const lvStart = E.start!.fin as string
    if (p.rank < LV[lvStart]!) no('Role', [`${R.start.labels![lvStart]} start tasks. ${p.first} is a ${p.role}.`], { b: ['Blocked by role.'], s: ['Viewers follow along. A member of the group can start it for them.'] })
    else S.push({ st: 'ok', k: 'Role', d: [`${p.role}s may start tasks.`] })
    if (ok) {
      const wsHas = list(WS.repos).includes(obj)
      S.push({ st: wsHas ? 'ok' : 'no', k: 'Workspace', d: [wsHas ? 'Connected to the workspace.' : 'Not connected.'] })
      const has = (g: string) => list(gval(pol, g, 'repos')).includes(obj)
      const hits = gs.filter(has)
      gs.forEach((g) => S.push({ st: has(g) ? 'ok' : 'na', k: g, d: [has(g) ? `${g} may work in it.` : `Not one of ${g}'s repositories.`] }))
      if (gs.length && !hits.length) {
        ok = false
        why = { b: [`None of ${p.first}'s groups work in `, m(obj), '.'], s: ['An admin can add it to a group on ', { to: '/admin/members', text: 'Members' }, `, or give ${p.first} a second group.`] }
      } else why = { b: [`Allowed${hits.length ? ' through ' + hits.join(' and ') : ''}.`], s: ['Agents clone it into a private sandbox and work on an lc/ branch.'] }
    }
  }
  if (act === 'prov' || act === 'net') {
    const id = act === 'prov' ? 'providers' : 'network'
    if (!list(WS[id]).includes(obj))
      no('Workspace', ['Not on the workspace list.'], { b: ['Blocked by the workspace.'], s: [act === 'prov' ? 'Only an owner or admin can add a provider.' : 'Ask an admin to add the host to the workspace allowlist.'] })
    else S.push({ st: 'ok', k: 'Workspace', d: ['Allowed for everyone.'] })
    for (const g of gs) {
      if (!ok) {
        S.push({ st: 'na', k: g, d: ['Not checked. An earlier layer already said no.'] })
        continue
      }
      if (list(gval(pol, g, id)).includes(obj)) S.push({ st: 'ok', k: g, d: [own(pol, g, id) ? `${g} keeps it on its list.` : `${g} follows the workspace.`] })
      else no(g, [`${g} narrowed it out.`], { b: [`Blocked by ${g}.`], s: [`${gs.length > 1 ? `In two groups, ${id === 'providers' ? 'a provider' : 'a host'} must be allowed by both. ` : ''}${g} doesn't allow ${obj}.`] })
    }
    if (ok)
      why =
        act === 'prov'
          ? { b: ['Allowed.'], s: [`Calls go through the audited gateway${E.keys!.fin === 'ws' ? ' with a workspace key' : ''}.`] }
          : { b: ['Allowed while installing.'], s: ['Once agents run code, the sandbox is offline again.'] }
  }
  if (act === 'par') {
    const n = +obj
    const wsMax = WS.personTasks as number
    S.push({ st: n <= wsMax ? 'ok' : 'no', k: 'Workspace', d: [`Up to ${wsMax} at once.`] })
    let lim = wsMax
    gs.forEach((g) => {
      const v = gval(pol, g, 'personTasks') as number
      lim = Math.min(lim, v)
      S.push({ st: n <= v ? 'ok' : 'no', k: g, d: [own(pol, g, 'personTasks') ? `${g} allows ${v}.` : `${g} follows the workspace (${v}).`] })
    })
    const x = X.find((e) => e.person === person && e.rule === 'personTasks')
    if (x) {
      lim = Math.min(x.value, wsMax)
      S.push({ st: n <= lim ? 'ok' : 'no', k: 'Exception', d: [`${x.value} until ${fmtDate(x.until)} · ${x.why}.`] })
    }
    ok = n <= lim
    why = ok
      ? { b: ['Allowed.'], s: [`${p.first} can run ${n} at once. The limit is ${lim}.`] }
      : { b: [`Over the limit of ${lim}.`], s: [`Nothing fails. The extra task waits in line and starts when one of ${p.first}'s tasks finishes.`] }
  }
  return { S, ok, cond, why }
}

/** Groups whose numeric value sits above a new workspace ceiling. */
export const cappedBy = (pol: Policy, id: RuleId, ceiling: number) => GN.filter((g) => pol.GP[g]?.[id] !== undefined && (pol.GP[g]![id] as number) > ceiling)
export { GSIZE }
