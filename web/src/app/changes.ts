// What a task changed in its repository: apart from the review panel, so the
// sidebar can count changes without loading the panel.
import { api } from '@/lib/api'

export interface Changes {
  repo: boolean
  diff: string
  truncated?: boolean
  untracked: string[]
}

export const changesQuery = (id: string, enabled = true) => ({
  queryKey: ['changes', id] as const,
  queryFn: () => api<Changes>(`/agent/conversations/${id}/changes`),
  enabled,
})
