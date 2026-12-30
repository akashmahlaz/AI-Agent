// Hosts: where an app goes live. Connected once for a workspace; every
// project can publish there. The key itself never comes back from the server.
import type { Value } from '@/app/projects/data'
import { api, post } from '@/lib/api'

export type HostId = 'vercel' | 'netlify' | 'aws'
/** Where a project can go: a connected host, a custom BYOH host, its own deploy hook, or us. */
export type Target = HostId | 'hook' | 'lovecode' | `custom:${string}`
export interface Host {
  id: HostId
  name: string
  connected: boolean
  account: string | null
  by: string | null
  at: string | null
  /** Why its key stopped working. */
  attention: string | null
  /** Connects by agreeing on its own page, without a token. */
  oauth: boolean
  /** AWS: the page that makes our role in their account. */
  roleLink: string | null
}
export interface CustomHost {
  id: string
  target: `custom:${string}`
  projectId: string | null
  name: string
  provider: string
  method: 'POST' | 'GET'
  hasHeaders: boolean
  liveUrl: string | null
  by: string | null
  at: string
}
export interface OwnDeploy {
  id: string
  host: string
  hostId: Target
  state: 'building' | 'live' | 'failed' | 'sent'
  step: string
  url: string | null
  /** The host's own page about it. */
  log: string | null
  error: string | null
  output: string | null
  at: string
}
export interface Publishing {
  project: { id: string; name: string } | null
  repo: string | null
  app: boolean
  builds: boolean
  hosts: Host[]
  customHosts?: CustomHost[]
  /** What this project can go to, the one used last first. */
  choices: Target[]
  /** The app has its own server, so hosts of plain files are left out. */
  needsServer: boolean
  used: string[]
  site: { url: string | null; host: string | null } | null
  last: OwnDeploy | null
  secrets: { live: string[]; missing: string[] }
  /** Missing from an older server. */
  values?: Value[]
  canSecrets?: boolean
  canShare?: boolean
  canLive?: boolean
  agentPublishes: boolean
  canPublish: boolean
  canConnect: boolean
}

export const HOST_ABOUT: Record<HostId, string> = {
  vercel: 'Any web app, also one with its own server, like Next.js',
  netlify: 'Sites without their own server',
  aws: 'Sites without their own server, on Amplify Hosting in your account',
}
export const HOST_NAME: Record<HostId | 'hook' | 'lovecode', string> = {
  lovecode: 'lovecode',
  vercel: 'Vercel',
  netlify: 'Netlify',
  aws: 'AWS',
  hook: 'your deploy hook',
}

export function targetName(target: Target, customHosts?: CustomHost[]): string {
  if (target.startsWith('custom:')) {
    return customHosts?.find((c) => c.target === target)?.name ?? 'Custom host'
  }
  return HOST_NAME[target as HostId | 'hook' | 'lovecode'] ?? target
}

export const hostsQuery = (ws: string) => ({
  queryKey: ['hosts', ws] as const,
  queryFn: () => api<{ hosts: Host[]; customHosts?: CustomHost[]; canEdit: boolean }>('/hosts'),
})
export const publishQuery = (id: string) => ({ queryKey: ['publish', id] as const, queryFn: () => api<Publishing>(`/agent/conversations/${id}/publish`) })

export interface Domain {
  name: string
  host: string
  state: 'waiting' | 'live'
  records: { type: string; name: string; value: string }[]
  problem: string | null
}
export interface Domains {
  domains: Domain[]
  host: string | null
  /** Why no domain can be connected now. */
  whyNot: string | null
  /** Its place on our own hosting. */
  ours: { address: string; domain: string; url: string; online: boolean } | null
  canEdit: boolean
}
export const domainsQuery = (project: string) => ({ queryKey: ['domains', project] as const, queryFn: () => api<Domains>(`/projects/${project}/domains`) })

const CONNECTING = 'lovecode:connecting'
const CONNECTING_HOST = 'lovecode:connecting-host'

async function startOAuth(host: 'vercel' | 'netlify') {
  const { url } = await post<{ url: string }>(`/hosts/${host}/start`, { back: location.pathname + location.search })
  try {
    sessionStorage.setItem(CONNECTING, String(Date.now()))
    sessionStorage.setItem(CONNECTING_HOST, host)
  } catch {
    // They come back without a word about it.
  }
  location.assign(url)
}

/** Goes to Vercel's page; it comes back to the page we are on. */
export const connectVercel = () => startOAuth('vercel')
export const finishVercel = (code: string, state: string) => post<{ back: string }>('/hosts/vercel/finish', { code, state })

/** Goes to Netlify's page; it comes back to the page we are on. */
export const connectNetlify = () => startOAuth('netlify')
export const finishNetlify = (code: string, state: string) => post<{ back: string }>('/hosts/netlify/finish', { code, state })

/** Whether we just came back from OAuth; returns the host name once or null. */
export function cameBackHost(): 'vercel' | 'netlify' | null {
  try {
    const at = Number(sessionStorage.getItem(CONNECTING))
    const host = sessionStorage.getItem(CONNECTING_HOST) as 'vercel' | 'netlify' | null
    sessionStorage.removeItem(CONNECTING)
    sessionStorage.removeItem(CONNECTING_HOST)
    if (at > 0 && Date.now() - at < 30 * 60_000) return host ?? 'vercel'
    return null
  } catch {
    return null
  }
}

/** The task whose Publish menu sent them to a host's page, kept so it opens again there. */
const FOR_TASK = 'lovecode:publish-after'
export function publishAfter(task: string) {
  try {
    sessionStorage.setItem(FOR_TASK, task)
  } catch {
    // They open the menu themselves.
  }
}
/** Back from a host's page for this task: which host it was. */
export function backToPublish(task: string): 'vercel' | 'netlify' | null {
  try {
    if (sessionStorage.getItem(FOR_TASK) !== task) return null
    sessionStorage.removeItem(FOR_TASK)
  } catch {
    return null
  }
  return cameBackHost()
}

const OPEN_FOR = 'lovecode:open-publish'
/** The task's page opens with its Publish menu open. */
export function openPublish(task: string) {
  try {
    sessionStorage.setItem(OPEN_FOR, task)
  } catch {
    // They press Publish there.
  }
}
export function askedToOpen(task: string): boolean {
  try {
    if (sessionStorage.getItem(OPEN_FOR) !== task) return false
    sessionStorage.removeItem(OPEN_FOR)
    return true
  } catch {
    return false
  }
}

export interface CustomHostInput {
  name: string
  provider?: string
  method?: 'POST' | 'GET'
  url?: string
  headers?: Record<string, string>
  liveUrl?: string
  projectId?: string | null
}

export const hostsApi = {
  addDomain: (project: string, name: string) => post<Domains>(`/projects/${project}/domains`, { name }),
  removeDomain: (project: string, name: string) => api<Domains>(`/projects/${project}/domains/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  setAddress: (project: string, address: string) => api<Domains>(`/projects/${project}/address`, { method: 'PUT', body: JSON.stringify({ address }) }),
  takeDown: (project: string) => api<Domains>(`/projects/${project}/site`, { method: 'DELETE' }),
  connect: (host: HostId, key: Record<string, string>) => api<{ account: string }>(`/hosts/${host}`, { method: 'PUT', body: JSON.stringify(key) }),
  disconnect: (host: HostId) => api(`/hosts/${host}`, { method: 'DELETE' }),
  createCustom: (body: CustomHostInput) => post<{ id: string; target: `custom:${string}`; name: string }>('/hosts/custom', body),
  updateCustom: (id: string, body: CustomHostInput) => api<{ ok: boolean; id: string; name: string }>(`/hosts/custom/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteCustom: (id: string) => api<{ ok: boolean }>(`/hosts/custom/${id}`, { method: 'DELETE' }),
  publish: (task: string, host: string, name?: string) => post<OwnDeploy>(`/agent/conversations/${task}/publish`, { host, name }),
  setHook: (project: string, url: string) => api(`/projects/${project}/hook`, { method: 'PUT', body: JSON.stringify({ url }) }),
  deleteHook: (project: string) => api(`/projects/${project}/hook`, { method: 'DELETE' }),
}

/** What the agent is asked when a deploy failed. It reads the log itself. */
export const fixPrompt = (host: string, again: boolean) =>
  `The ${host} deploy failed. Read its log with deploy_app (status_only), find the cause, run the same build here and fix it.${again ? ' When it builds, deploy it again.' : ' Tell me when it is ready to publish.'}`
