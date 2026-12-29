// Projects: one app's tasks, deploys, secrets and connections. The server
// makes them (every repository, and every task with code of its own).
import type { Target } from '@/app/hosts/data'
import { api } from '@/lib/api'

export interface Site {
  url: string | null
  host: string | null
}
export interface ProjectRow {
  id: string
  name: string
  /** owner/name; null while the code is only in the person's account. */
  repo: string | null
  /** The one task that holds the code of a project without a repository. */
  task: string | null
  tasks: number
  busy: number
  ready: number
  last: string | null
  at: string
  site: Site | null
}
export interface ProjectTask {
  id: string
  title: string
  state: string
  who: string
  mine: boolean
  added: number
  removed: number
  at: string
  pr: number | null
  pushed: boolean
}
export interface ProjectSecret {
  name: string
  test: boolean
  live: boolean
  at: string
}
/** One name the app reads or has, never its value. */
export interface Value {
  name: string
  /** Where the code reads it. */
  file: string | null
  line: number | null
  /** Set here, or shared by the workspace. */
  test: 'own' | 'shared' | null
  live: 'own' | 'shared' | null
  at: string | null
  /** When a task or a publish last got it. */
  used?: string | null
  /** The project has a value of its own. */
  own: boolean
  /** The workspace has one it could use. */
  shared: boolean
  needed: boolean
  skipped: boolean
  /** Still to add before it goes live. */
  left: boolean
}
export interface Project {
  id: string
  name: string
  repo: string | null
  task: string | null
  site: Site | null
  tasks: ProjectTask[]
  secrets: ProjectSecret[]
  /** Names of the workspace's shared secrets its agents get too. */
  shared: string[]
  /** Missing from an older server. */
  values?: Value[]
  /** Its code was looked at for the names it reads. */
  looked?: boolean
  /** May give the live site a shared secret. */
  canShare?: boolean
  /** May change what the live site gets. Missing from an older server. */
  canLive?: boolean
  environment: string
  runner: string
  /** Connected hosts it can be published to. */
  hosts: Target[]
  canStart: boolean
  canRename: boolean
  canSecrets: boolean
}
/** One reported by GitHub (with its commit), or made here (with its id). */
export interface Deploy {
  id?: string
  sha?: string
  title: string
  state: 'live' | 'replaced' | 'failed' | 'pending' | 'sent'
  production: boolean
  host: string
  url: string | null
  log: string | null
  at: string
  task: string | null
  commit?: string
}
export interface Deploys {
  deploys: Deploy[]
  site: Site | null
  why: 'no_repo' | 'connect_github' | 'github' | null
}

export const projectsQuery = (ws: string) => ({
  queryKey: ['projects', ws] as const,
  queryFn: () => api<{ projects: ProjectRow[] }>('/projects').then((r) => r.projects),
})
export const projectQuery = (id: string) => ({ queryKey: ['project', id] as const, queryFn: () => api<Project>(`/projects/${id}`) })
export const deploysQuery = (id: string) => ({ queryKey: ['project-deploys', id] as const, queryFn: () => api<Deploys>(`/projects/${id}/deploys`), staleTime: 15_000 })

export interface Actions {
  runs: { id: number; workflow: string; title: string; branch: string; state: 'passed' | 'failed' | 'stopped' | 'running'; at: string; url: string }[]
  runners: { name: string; os: string; online: boolean; busy: boolean; labels: string[] }[]
  /** 'no_repo', 'connect_github', 'github', or what GitHub said. */
  why: string | null
  runnersWhy: string | null
  canRun: boolean
}
export const actionsQuery = (id: string) => ({ queryKey: ['project-actions', id] as const, queryFn: () => api<Actions>(`/projects/${id}/actions`), staleTime: 15_000 })

export const projectsApi = {
  runAgain: (id: string, run: number) => api(`/projects/${id}/actions/${run}/again`, { method: 'POST' }),
  rename: (id: string, name: string) => api(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  setSecret: (id: string, name: string, v: { test?: string; live?: string }) => api(`/projects/${id}/secrets/${encodeURIComponent(name)}`, { method: 'PUT', body: JSON.stringify(v) }),
  share: (id: string, name: string, on: boolean) => api(`/projects/${id}/secrets/${encodeURIComponent(name)}/shared`, { method: 'PUT', body: JSON.stringify({ on }) }),
  skip: (id: string, name: string, on: boolean) => api(`/projects/${id}/secrets/${encodeURIComponent(name)}/skip`, { method: 'PUT', body: JSON.stringify({ on }) }),
  deleteSecret: (id: string, name: string) => api(`/projects/${id}/secrets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
}

export const bare = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')
/** "Just now", "5m ago", "Dec 22". */
export const said = (t: string) => (t === 'now' ? 'just now' : /\d[mhd]$/.test(t) ? `${t} ago` : t)
