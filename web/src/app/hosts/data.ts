// Hosts: where an app goes live. Connected once for a workspace; every
// project can publish there. The key itself never comes back from the server.
import { api, post } from '@/lib/api'

export type HostId = 'vercel' | 'netlify' | 'aws'
export interface Host {
  id: HostId
  name: string
  connected: boolean
  account: string | null
  by: string | null
  at: string | null
  /** Why its key stopped working. */
  attention: string | null
}
export interface OwnDeploy {
  id: string
  host: string
  hostId: HostId | 'hook'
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
  choices: (HostId | 'hook')[]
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
export const HOST_NAME: Record<HostId | 'hook', string> = { vercel: 'Vercel', netlify: 'Netlify', aws: 'AWS', hook: 'your deploy hook' }

export const hostsQuery = (ws: string) => ({ queryKey: ['hosts', ws] as const, queryFn: () => api<{ hosts: Host[]; canEdit: boolean }>('/hosts') })
export const publishQuery = (id: string) => ({ queryKey: ['publish', id] as const, queryFn: () => api<Publishing>(`/agent/conversations/${id}/publish`) })

export const hostsApi = {
  connect: (host: HostId, key: Record<string, string>) => api<{ account: string }>(`/hosts/${host}`, { method: 'PUT', body: JSON.stringify(key) }),
  disconnect: (host: HostId) => api(`/hosts/${host}`, { method: 'DELETE' }),
  publish: (task: string, host: string) => post<OwnDeploy>(`/agent/conversations/${task}/publish`, { host }),
  setHook: (project: string, url: string) => api(`/projects/${project}/hook`, { method: 'PUT', body: JSON.stringify({ url }) }),
  deleteHook: (project: string) => api(`/projects/${project}/hook`, { method: 'DELETE' }),
}

/** What the agent is asked when a deploy failed. It reads the log itself. */
export const fixPrompt = (host: string, again: boolean) =>
  `The ${host} deploy failed. Read its log with deploy_app (status_only), find the cause, run the same build here and fix it.${again ? ' When it builds, deploy it again.' : ' Tell me when it is ready to publish.'}`
