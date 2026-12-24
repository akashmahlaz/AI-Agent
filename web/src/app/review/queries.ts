import { api } from '@/lib/api'
import type { Changes } from './source'

// Kept apart from the page's code, so the route's loader stays in the main
// bundle without pulling the review screen in with it.
export const SAMPLE_ID = 'sample'

export const changesQuery = (id: string) => ({
  queryKey: ['changes', id] as const,
  queryFn: () => api<Changes>(`/agent/conversations/${id}/changes`),
})
