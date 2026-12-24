import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '@/components/auth-form'
import { getToken } from '@/lib/api'

export const Route = createFileRoute('/login')({
  head: () => ({
    links: [{ rel: 'preload', href: '/fonts/instrument-serif-400.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' }],
  }),
  validateSearch: (s: Record<string, unknown>): { next?: string; github?: string } => ({
    next: typeof s.next === 'string' ? s.next : undefined,
    github: typeof s.github === 'string' ? s.github : undefined,
  }),
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  component: () => {
    const { next, github } = Route.useSearch()
    return <AuthForm mode="login" next={next} github={github} />
  },
})
