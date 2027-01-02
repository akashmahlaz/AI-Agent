import { api } from './api'
import { queryClient } from './query'
import type { Post } from '@/site/pages/blog/blog.data'
import type { Role } from '@/site/pages/careers/careers.data'

// Plain TanStack Query options, shared by route loaders and components.

export interface Conversation {
  _id: string
  title: string
  channel: string
  /** GitHub repository (owner/name) a coding chat works on. */
  repo?: string | null
  /** The branch picked for the chat, and its own branch if it has one: named
   *  by the person, or made for its pull request. */
  branch?: string | null
  workBranch?: string | null
  createdAt: string
  updatedAt: string
  /** running, needs_you, ready_for_review, pr_open, merged, closed or idle. */
  taskState?: string | null
  added?: number | null
  removed?: number | null
  prNumber?: number | null
  prState?: string | null
  /** How many of the team's agents have worked on it. */
  agents?: number
}

/** The branch a task works on and pushes to. */
export const taskBranch = (c: { branch?: string | null; workBranch?: string | null }) => c.workBranch || c.branch || null

export interface MessagePart {
  type: string
  text?: string
  data?: Record<string, unknown>
  [key: string]: unknown
}

export interface Message {
  _id: string
  role: 'user' | 'assistant' | 'system' | 'tool' | string
  content: string
  parts: MessagePart[]
  createdAt: string
  /** The team agent that said it (P, C, T, R or a custom agent's key). */
  agentKey?: string | null
  runId?: string | null
}

export interface ConversationDetail extends Conversation {
  /** The repositories beside `repo`. Missing from an older server. */
  alsoRepos?: string[]
  messages: Message[]
}

export const conversationsQuery = {
  queryKey: ['conversations'] as const,
  queryFn: () => api<Conversation[]>('/agent/conversations'),
}

/** How many tasks the server sends at once. */
export const TASKS_AT_ONCE = 200

export const conversationQuery = (id: string) => ({
  queryKey: ['conversation', id] as const,
  queryFn: () => api<ConversationDetail>(`/agent/conversations/${id}`),
})

export interface ProviderProfile {
  profileId: string
  provider: string
  models: string[]
  defaultModel: string | null
  updatedAt: string
}

/** A model lovecode itself offers; `locked` when the plan doesn't have it. */
export interface OurModel {
  id: string
  name: string
  description: string
  minPlan: 'free' | 'pro' | 'team'
  locked: boolean
  /** No credits are left, and this one takes some. */
  needsCredits?: boolean
  /** The shelf it stands on, and whether it shows before a search. */
  tier?: 'frontier' | 'best' | 'fast'
  known?: boolean
  /** Why it stands on that shelf (agent/tiers.rs). */
  why?: string
  /** The ways to it, the one asked first in front. */
  providers?: {
    id: string
    /** Millionths of a dollar for a million tokens; null when nobody says. */
    priceIn?: number | null
    priceOut?: number | null
    /** What its last requests here took: to the first word, and tokens a second after it. */
    firstMs?: number | null
    perSecond?: number | null
    /** The provider names no price; this is what others usually ask. */
    about?: boolean
    /** It takes no credits. */
    unlimited?: boolean
  }[]
}

/** A model's id without the way picked for it. */
export const baseModel = (id: string) => (id.startsWith('lovecode/') ? id.split('@')[0]! : id)

export interface ProvidersResponse {
  profiles: ProviderProfile[]
  lovecode?: { models: OurModel[]; defaultModel: string | null; usedPercent?: number; usedMicros?: number; limited?: boolean }
  /** Models the workspace's admin connected for everyone in it. */
  workspace?: { id: string; from: string }[]
  /** What is known of the models of a person's own keys and their workspace's, by "provider/model". */
  modelTiers?: Record<string, Omit<NonNullable<OurModel['providers']>[number], 'id'> & { tier: 'frontier' | 'best' | 'fast'; why: string; known?: boolean; name?: string | null }>
  defaultModel: string
}

export const providersQuery = {
  queryKey: ['providers'] as const,
  queryFn: () => api<ProvidersResponse>('/providers'),
}

export interface GithubRepo {
  full_name: string
  private: boolean
  default_branch: string
  language?: string | null
  pushed_at?: string | null
  updated_at?: string | null
  description?: string | null
  archived?: boolean
  fork?: boolean
  stargazers_count?: number
  open_issues_count?: number
  /** What this account may do there; no push means no pull requests from here. */
  permissions?: { push?: boolean } | null
  /** The person's tasks on it, and when they or anyone pushing last touched it. */
  tasks?: number
  active_at?: string | null
}

export const githubReposQuery = {
  queryKey: ['github-repos'] as const,
  // repositorySelection: what was chosen on GitHub's install page ("all" or "selected").
  queryFn: () => api<GithubRepos>('/integrations/github/repos'),
  staleTime: 5 * 60_000,
  gcTime: 60 * 60_000,
}
interface GithubRepos {
  repos: GithubRepo[]
  repositorySelection?: 'all' | 'selected' | null
  /** This is the list from before; a newer one is on its way. */
  refreshing?: boolean
}

/** What the app may reach changed on GitHub: past the list the server keeps. */
export const readReposAgain = () =>
  api<GithubRepos>('/integrations/github/repos?fresh=1').then(
    (d) => queryClient.setQueryData(githubReposQuery.queryKey, d),
    () => undefined,
  )

export interface Me {
  id: string
  email: string
  role?: 'user' | 'admin'
  email_verified?: boolean
  onboarded?: boolean
}
/** The signed-in account. Settings › Account reads the same one, so the shape is the server's whole answer. */
export const meQuery = {
  queryKey: ['me'] as const,
  queryFn: () => api<Me>('/auth/me'),
  staleTime: 60_000,
}

export const githubBranchesQuery = (repo: string) => ({
  queryKey: ['github-branches', repo] as const,
  queryFn: () =>
    api<{ default: string; branches: string[] }>(`/integrations/github/branches?repo=${encodeURIComponent(repo)}`),
  staleTime: 60_000,
})

/** A person or an organization on GitHub where the app is installed. */
export interface GithubAccount {
  installationId: number
  login: string
  organization: boolean
  avatar: string | null
  selection: 'all' | 'selected' | null
  /** GitHub's page for what the app may reach there. */
  manageUrl: string | null
  /** Why it doesn't work now. */
  problem: string | null
}
export const githubQuery = {
  queryKey: ['github-status'] as const,
  queryFn: () =>
    api<{ connected: boolean; login?: string | null; app?: boolean; manageUrl?: string | null; accounts?: GithubAccount[] }>('/integrations/github/status'),
}

export const personaQuery = {
  queryKey: ['persona'] as const,
  queryFn: () => api<{ instructions: string }>('/persona'),
}

export interface Memory {
  id: string
  scope: string
  content: string
  updatedAt: string
}

export const memoryQuery = {
  queryKey: ['memory'] as const,
  queryFn: () => api<{ results: Memory[] }>('/memory').then((r) => r.results),
}

export interface Skill {
  id: string
  name: string
  description: string
  invocationCount: number
  successCount: number
  lastUsedAt: string | null
}

export const skillsQuery = {
  queryKey: ['skills'] as const,
  queryFn: () => api<{ skills: Skill[] }>('/agent-skills').then((r) => r.skills),
}

export interface RunLog {
  runId: string
  conversationId: string
  status: string
  model: string
  lastError: string | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

export const runsQuery = {
  queryKey: ['runs'] as const,
  queryFn: () => api<{ logs: RunLog[] }>('/admin/logs').then((r) => r.logs),
}

// What the public site publishes from the Console (server/src/http/site.rs).
export const postsQuery = {
  queryKey: ['site', 'posts'] as const,
  queryFn: () => api<{ posts: Post[] }>('/site/posts').then((r) => r.posts),
  staleTime: 60_000,
}

export const postQuery = (slug: string) => ({
  queryKey: ['site', 'post', slug] as const,
  queryFn: () => api<Post>(`/site/posts/${encodeURIComponent(slug)}`),
  staleTime: 60_000,
})

export const jobsQuery = {
  queryKey: ['site', 'jobs'] as const,
  queryFn: () => api<{ jobs: Role[] }>('/site/jobs').then((r) => r.jobs),
  staleTime: 60_000,
}
