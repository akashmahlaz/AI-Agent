// The live workspace's runner pools from the server: pools and their
// runners' heartbeats, where each repository runs, the file-names setting
// and the data region. The runner program itself isn't built yet, so a new
// pool shows its one-time join token and waits for a runner that registers
// with it. While the live state shows, the page's module-level sample lists
// hold the workspace's own; the sample comes back for the other states.
import { useQuery } from '@tanstack/react-query'
import { api, post } from '@/lib/api'
import type { Repo } from '@/app/org/data'
import { PLACE_ROWS, REG, type Cloud, type Health, type Placement, type Pool, type RegionId, type Runner } from './runners.data'

export interface ApiRunner {
  id: string
  name: string
  version: string | null
  slots: number
  tasks: number
  cpu: number | null
  mem: number | null
  health: 'healthy' | 'updating' | 'draining' | 'silent'
  secondsAgo: number
}
export interface ApiPool {
  id: string
  name: string
  cloud: 'aws' | 'gcp' | 'azure' | 'own'
  region: string
  min: number
  max: number
  standby: boolean
  state: 'active' | 'draining'
  addedBy: string | null
  addedOn: string
  health: 'healthy' | 'silent' | 'standby'
  online: number
  slots: number
  busy: number
  lastHeartbeat: string | null
  runners: ApiRunner[]
}
export interface ApiRunners {
  pools: ApiPool[]
  queued: number
  oldestWait: string | null
  placement: { repo: string; mode: Placement; groups: string[]; queued: number }[]
  settings: { showFileNames: boolean }
  region: { id: string; name: string }
  heartbeatSeconds: number
  runnerProgram: { available: boolean; why: string }
}

export const runnersQuery = (ws: string) => ({ queryKey: ['workspace', ws, 'runners'] as const, queryFn: () => api<ApiRunners>(`/workspaces/${ws}/runners`) })
export const useLiveRunners = (ws: string | undefined, on: boolean) => useQuery({ ...runnersQuery(ws ?? ''), enabled: on && !!ws, refetchOnWindowFocus: false, refetchInterval: 15_000 })

const CLOUD_IN: Record<ApiPool['cloud'], Cloud> = { aws: 'aws', gcp: 'gcp', azure: 'az', own: 'own' }
export const CLOUD_OUT: Record<Cloud, ApiPool['cloud']> = { aws: 'aws', gcp: 'gcp', az: 'azure', own: 'own' }
const HEALTH: Record<ApiRunner['health'], Health> = { healthy: 'ok', updating: 'upd', draining: 'upd', silent: 'x' }
const short = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const seen = (s: number) => (s < 60 ? `${Math.max(0, s)} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`)
const mins = (iso: string | null) => (iso ? Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 6e4)) + ' min' : '—')

/** A pool's server id by its name (the page keys pools by name). */
export const POOL_ID: Record<string, string> = {}
const SAMPLE_ROWS = PLACE_ROWS.map((r) => ({ ...r }))

export function applySample() {
  PLACE_ROWS.splice(0, PLACE_ROWS.length, ...SAMPLE_ROWS.map((r) => ({ ...r })))
  for (const k of Object.keys(POOL_ID)) delete POOL_ID[k]
}

export function toPool(p: ApiPool, d: ApiRunners): Pool {
  POOL_ID[p.name] = p.id
  const down = p.health === 'silent' && p.runners.length > 0
  return {
    id: p.name,
    c: CLOUD_IN[p.cloud],
    where: p.region,
    scale: p.standby ? `Standby: 0 until needed, up to ${p.max}` : p.min === p.max ? `Fixed at ${p.min}` : `Autoscales ${p.min} to ${p.max}`,
    slots: p.slots,
    run: p.busy,
    queue: down ? d.queued : 0,
    wait: down ? mins(d.oldestWait) : '—',
    added: `${p.addedBy ?? 'an admin'}, ${short.format(new Date(p.addedOn))}`,
    standby: p.health === 'standby',
    down,
    draining: p.state === 'draining',
    runners: p.runners.map((r): Runner => [r.name, HEALTH[r.health], r.cpu ?? 0, r.mem ?? 0, r.tasks, r.version ?? '—', seen(r.secondsAgo)]),
  }
}

/** The region the workspace's data lives in, as the page's region id. */
export const regionId = (code: string): RegionId => REG.find((r) => r.code === code)?.id ?? 'in'

export function applyLive(d: ApiRunners) {
  PLACE_ROWS.splice(0, PLACE_ROWS.length, ...d.placement.map((p) => ({ repo: p.repo as Repo, groups: p.groups.join(', ') || 'No group' })))
  for (const k of Object.keys(POOL_ID)) delete POOL_ID[k]
  return {
    pools: d.pools.map((p) => toPool(p, d)),
    place: Object.fromEntries(d.placement.map((p) => [p.repo, p.mode])) as Record<Repo, Placement>,
    names: d.settings.showFileNames,
    region: regionId(d.region.id),
    offline: d.pools.find((p) => p.health === 'silent' && p.runners.length > 0),
  }
}

export const runnersApi = {
  create: (ws: string, b: { name: string; cloud: Cloud; region: string }) => post<{ id: string; token: string; expiresAt: string }>(`/workspaces/${ws}/runners/pools`, { name: b.name, cloud: CLOUD_OUT[b.cloud], region: b.region }),
  token: (ws: string, pool: string) => post<{ token: string; expiresAt: string }>(`/workspaces/${ws}/runners/pools/${POOL_ID[pool]}/tokens`, {}),
  drain: (ws: string, pool: string) => post<{ ok: true }>(`/workspaces/${ws}/runners/pools/${POOL_ID[pool]}/drain`, {}),
  resume: (ws: string, pool: string) => post<{ ok: true }>(`/workspaces/${ws}/runners/pools/${POOL_ID[pool]}/resume`, {}),
  ping: (ws: string, pool: string) => post<unknown>(`/workspaces/${ws}/runners/pools/${POOL_ID[pool]}/ping`, {}),
  remove: (ws: string, pool: string) => api<{ ok: true }>(`/workspaces/${ws}/runners/pools/${POOL_ID[pool]}`, { method: 'DELETE' }),
  restore: (ws: string, id: string) => post<{ ok: true }>(`/workspaces/${ws}/runners/pools/${id}/restore`, {}),
  place: (ws: string, repo: string, mode: Placement) => api<{ ok: true }>(`/workspaces/${ws}/runners/placement`, { method: 'PUT', body: JSON.stringify({ repo, mode }) }),
  names: (ws: string, on: boolean) => api<{ ok: true }>(`/workspaces/${ws}/runners/settings`, { method: 'PUT', body: JSON.stringify({ showFileNames: on }) }),
}
