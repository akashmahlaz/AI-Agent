// Hosts: where an app goes live. Connected once for a workspace; every
// project can publish there. The key itself never comes back from the server.
import { api, post } from '@/lib/api'

export type HostId = 'vercel' | 'netlify' | 'aws'
/** Where a project can go: a connected host, its own deploy hook, or us. */
export type Target = HostId | 'hook' | 'lovecode'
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
  /** What this project can go to, the one used last first. */
  choices: Target[]
  /** The app has its own server, so hosts of plain files are left out. */
  needsServer: boolean
  used: string[]
  site: { url: string | null; host: string | null } | null
  last: OwnDeploy | null
  secrets: { live: string[]; missing: string[] }
  agentPublishes: boolean
  canPublish: boolean
  canConnect: boolean
}

export const HOST_ABOUT: Record<HostId, string> = {
  vercel: 'Any web app, also one with its own server, like Next.js',
  netlify: 'Sites without their own server',
  aws: 'Sites without their own server, on Amplify Hosting in your account',
}
export const HOST_NAME: Record<Target, string> = { lovecode: 'lovecode', vercel: 'Vercel', netlify: 'Netlify', aws: 'AWS', hook: 'your deploy hook' }

export const hostsQuery = (ws: string) => ({ queryKey: ['hosts', ws] as const, queryFn: () => api<{ hosts: Host[]; canEdit: boolean }>('/hosts') })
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

const CONNECTING = 'operon:connecting'
/** Goes to Vercel's page; it comes back to the page we are on. */
export async function connectVercel() {
  const { url } = await post<{ url: string }>('/hosts/vercel/start', { back: location.pathname + location.search })
  try {
    sessionStorage.setItem(CONNECTING, String(Date.now()))
  } catch {
    // They come back without a word about it.
  }
  location.assign(url)
}
export const finishVercel = (code: string, state: string) => post<{ back: string }>('/hosts/vercel/finish', { code, state })
/** Whether we just came back from there; true once. */
export function cameBack(): boolean {
  try {
    const at = Number(sessionStorage.getItem(CONNECTING))
    sessionStorage.removeItem(CONNECTING)
    return at > 0 && Date.now() - at < 30 * 60_000
  } catch {
    return false
  }
}

export const hostsApi = {
  addDomain: (project: string, name: string) => post<Domains>(`/projects/${project}/domains`, { name }),
  removeDomain: (project: string, name: string) => api<Domains>(`/projects/${project}/domains/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  setAddress: (project: string, address: string) => api<Domains>(`/projects/${project}/address`, { method: 'PUT', body: JSON.stringify({ address }) }),
  takeDown: (project: string) => api<Domains>(`/projects/${project}/site`, { method: 'DELETE' }),
  connect: (host: HostId, key: Record<string, string>) => api<{ account: string }>(`/hosts/${host}`, { method: 'PUT', body: JSON.stringify(key) }),
  disconnect: (host: HostId) => api(`/hosts/${host}`, { method: 'DELETE' }),
  publish: (task: string, host: string) => post<OwnDeploy>(`/agent/conversations/${task}/publish`, { host }),
  setHook: (project: string, url: string) => api(`/projects/${project}/hook`, { method: 'PUT', body: JSON.stringify({ url }) }),
  deleteHook: (project: string) => api(`/projects/${project}/hook`, { method: 'DELETE' }),
}

/** What the agent is asked when a deploy failed. It reads the log itself. */
export const fixPrompt = (host: string, again: boolean) =>
  `The ${host} deploy failed. Read its log with deploy_app (status_only), find the cause, run the same build here and fix it.${again ? ' When it builds, deploy it again.' : ' Tell me when it is ready to publish.'}`
