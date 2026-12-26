import { createFileRoute } from '@tanstack/react-router'
import { ResetPage } from '@/account/reset'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/reset')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token: typeof search.token === 'string' ? search.token : undefined,
  }),
  head: () => ({ meta: [{ title: `Choose a new password · ${NAME}` }] }),
  component: function Reset() {
    const { token } = Route.useSearch()
    return <ResetPage token={token ?? ''} />
  },
})
