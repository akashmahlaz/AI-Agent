import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '@/components/auth-form'
import { getToken } from '@/lib/api'

export const Route = createFileRoute('/login')({
  validateSearch: (s: Record<string, unknown>): { next?: string } => ({
    next: typeof s.next === 'string' ? s.next : undefined,
  }),
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  component: () => <AuthForm mode="login" next={Route.useSearch().next} />,
})
