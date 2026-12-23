import { createCollection } from '@tanstack/react-db'
import { queryCollectionOptions } from '@tanstack/query-db-collection'
import { api } from './api'
import { queryClient } from './query'
import type { Conversation } from './queries'

export { queryClient }
export * from './queries'

// Conversations live in a TanStack DB collection: the sidebar reads it with
// a live query, and renames/deletes apply instantly (optimistic) before the
// server confirms. A failed write rolls back on its own.
export const conversations = createCollection(
  queryCollectionOptions<Conversation>({
    id: 'conversations',
    queryKey: ['conversations'],
    queryFn: () => api<Conversation[]>('/agent/conversations'),
    queryClient,
    getKey: (c) => c._id,
    onUpdate: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          api(`/agent/conversations/${m.key}`, {
            method: 'PATCH',
            body: JSON.stringify({ title: m.modified.title }),
          }),
        ),
      )
    },
    onDelete: async ({ transaction }) => {
      await Promise.all(
        transaction.mutations.map((m) =>
          api(`/agent/conversations/${m.key}`, { method: 'DELETE' }),
        ),
      )
    },
  }),
)
