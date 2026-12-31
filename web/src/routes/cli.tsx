import { createFileRoute, redirect } from '@tanstack/react-router'
import { CliPage } from '@/account/cli'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'

// /cli: `love login` opens this page. A yes here gives the terminal that
// asked a key of its own.
export const Route = createFileRoute('/cli')({
  validateSearch: (s: Record<string, unknown>): { challenge?: string; name?: string; port?: string; state?: string } => ({
    challenge: typeof s.challenge === 'string' ? s.challenge : undefined,
    name: s.name === undefined ? undefined : String(s.name).slice(0, 40),
    port: s.port === undefined ? undefined : String(s.port),
    // The router reads a value of digits as a number.
    state: s.state === undefined ? undefined : String(s.state),
  }),
  beforeLoad: ({ location, search }) => {
    // Nobody's terminal asked: whoever typed this address looks for love itself.
    if (!search.challenge) throw redirect({ to: '/terminal' })
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  head: () => ({ meta: [{ title: `Sign in to love · ${NAME}` }] }),
  component: () => <CliPage {...Route.useSearch()} />,
})
