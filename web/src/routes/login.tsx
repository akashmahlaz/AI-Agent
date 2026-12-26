import { createFileRoute, redirect } from '@tanstack/react-router'
import { LoginPage } from '@/account/login'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/login')({
  validateSearch: (s: Record<string, unknown>): { next?: string; github?: string; google?: string } => ({
    next: typeof s.next === 'string' ? s.next : undefined,
    github: typeof s.github === 'string' ? s.github : undefined,
    google: typeof s.google === 'string' ? s.google : undefined,
  }),
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  head: () => ({ meta: [{ title: `Log in · ${NAME}` }] }),
  component: () => {
    const { next, github, google } = Route.useSearch()
    return <LoginPage next={next} github={github} google={google} />
  },
})
