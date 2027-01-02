// The task's app, running: the server starts it in the task's sandbox and
// gives it an address of its own (server/src/http/preview.rs).
import { api } from '@/lib/api'

export interface Preview {
  state: 'off' | 'installing' | 'starting' | 'running' | 'failed'
  /** Its address, while it runs. */
  url: string | null
  command: string | null
  /** Plain files: a change shows on a reload. */
  plain: boolean
  error: string | null
  log: string[]
  /** What went wrong in the open page that no agent has read yet. */
  wrong: string[]
  /** There is something to show. */
  found: boolean
  canStart: boolean
}

const path = (id: string) => `/agent/conversations/${id}/preview`
export const working = (p?: Preview) => p?.state === 'installing' || p?.state === 'starting'

export const previewQuery = (id: string) => ({
  queryKey: ['preview', id] as const,
  queryFn: () => api<Preview>(path(id)),
  staleTime: 5_000,
})
/** Starts it; `again` also when it already runs. */
export const startPreview = (id: string, again = false) => api<Preview>(path(id) + (again ? '?again=true' : ''), { method: 'POST' })
export const stopPreview = (id: string) => api<Preview>(path(id), { method: 'DELETE' })
