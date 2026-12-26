// The company account from the server (GET /enterprise/world) in the
// page's own shapes (workspaces.data.ts), and the changes the page makes:
// bringing rules back to the baseline, company rule modes, moves, and the
// combined bill's settings.
import { api } from '@/lib/api'
import { planLabel } from '@/app/org/workspace'
import type { Drift, Mode, Move, MoveKind, Mover, MovingRepo, Rich, RuleKey, World, Workspace, WsId } from './workspaces.data'

export interface ApiEntWs {
  id: string
  n: string
  location: string | null
  plan: string
  cc: string
  owner: string
  members: number
  hours: number
  you: boolean
  canOpen: boolean
  groups: { id: string; n: string }[]
  repos: string[]
  eff: { parallel: number; time: number; review: string }
  d: Partial<Record<RuleKey, Drift>>
}

export interface ApiRule {
  k: RuleKey
  short: string
  s: Rich
  h: string
  mode: Mode
}

export interface ApiMove extends Move {
  id: string
  state: 'waiting' | 'done' | 'undone' | 'failed'
  error: string | null
}

export interface ApiWorld {
  enterprise: { id: string; name: string }
  workspaces: ApiEntWs[]
  rules: ApiRule[]
  people: (Mover & { id: string; owner: boolean })[]
  repos: MovingRepo[]
  groupRepos: Record<string, string[]>
  moves: ApiMove[]
  share: boolean
  po: string | null
  billedTo: { name: string; email: string | null }
  rates: { seat: number; pool: number; extra: number }
  syncedAt: string
}

export const worldQuery = {
  queryKey: ['enterprise', 'world'] as const,
  queryFn: () => api<ApiWorld>('/enterprise/world'),
}

/** The server's company account as the page's World. */
export function toWorld(a: ApiWorld): World {
  const wss: Workspace[] = a.workspaces.map((w, i) => {
    const q = (i % 4) + 1
    return {
      id: w.id as WsId,
      ab: w.n[0] ?? '?',
      n: w.n,
      sub: w.location ?? planLabel(w.plan),
      q: 'q' + q,
      c: 'wc' + q,
      owner: w.owner,
      members: w.members,
      hours: w.hours,
      cc: w.cc,
      you: w.you,
      groups: w.groups.map((g) => g.n),
      gids: w.groups.map((g) => g.id),
      repos: w.repos,
      eff: w.eff,
      d: w.d,
    }
  })
  return {
    wss,
    modes: Object.fromEntries(a.rules.map((r) => [r.k, r.mode])) as Record<RuleKey, Mode>,
    share: a.share,
    // An owner can't move until they hand the workspace on.
    people: a.people.filter((p) => !p.owner).map((p) => ({ id: p.id, n: p.n, ws: p.ws as WsId, g: p.g, running: p.running })),
    repos: a.repos.map((r) => ({ ...r, ws: r.ws as WsId })),
    moves: a.moves,
    groupRepos: a.groupRepos,
    rules: a.rules,
    ent: a.enterprise.name,
    po: a.po ?? '',
    billedTo: a.billedTo,
    rates: a.rates,
  }
}

const send = <T>(method: string, path: string, body?: unknown) => api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })

export interface UndoItem {
  ws: string
  rule: RuleKey
  value: unknown
}

export const resetDrift = (items?: { ws: string; rule: RuleKey }[]) => send<{ undo: UndoItem[] }>('POST', '/enterprise/drift/reset', { items })
export const restoreDrift = (items: UndoItem[]) => send<{ restored: number }>('POST', '/enterprise/drift/restore', { items })
export const setRuleMode = (k: RuleKey, mode: Mode) => send<{ before: { mode: Mode } }>('PATCH', `/enterprise/policies/${k}`, { mode })
export const setBilling = (b: { shareHours?: boolean; po?: string }) => send<{ ok: true }>('PATCH', '/enterprise/billing', b)
export const setCostCenter = (ws: string, costCenter: string) => send<{ cc: string }>('PATCH', `/enterprise/workspaces/${ws}`, { costCenter })

export const createMove = (b: { kind: MoveKind; id: string; from: string; to: string; group?: string; when: 'now' | 'next_bill' }) =>
  send<{ id: string; state: 'done' | 'waiting'; running: number }>('POST', '/enterprise/moves', b)
export const undoMove = (id: string) => send<{ id: string; state: string }>('POST', `/enterprise/moves/${id}/undo`)
