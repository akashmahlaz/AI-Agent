import { api } from './api'

// Plain TanStack Query options, shared by route loaders and components.

export interface Conversation {
  _id: string
  title: string
  channel: string
  /** GitHub repository (owner/name) a coding chat works on. */
  repo?: string | null
  createdAt: string
  updatedAt: string
}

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
}

export interface ConversationDetail extends Conversation {
  messages: Message[]
}

export const conversationsQuery = {
  queryKey: ['conversations'] as const,
  queryFn: () => api<Conversation[]>('/agent/conversations'),
}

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

export interface ProvidersResponse {
  profiles: ProviderProfile[]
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
}

export const githubReposQuery = {
  queryKey: ['github-repos'] as const,
  queryFn: () => api<{ repos: GithubRepo[] }>('/integrations/github/repos'),
  staleTime: 5 * 60_000,
}

export const githubQuery = {
  queryKey: ['github-status'] as const,
  queryFn: () => api<{ connected: boolean; login?: string | null }>('/integrations/github/status'),
}
