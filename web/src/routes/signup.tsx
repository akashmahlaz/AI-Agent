import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '@/components/auth-form'
import { getToken } from '@/lib/api'

export const Route = createFileRoute('/signup')({
  head: () => ({
    links: [{ rel: 'preload', href: '/fonts/instrument-serif-400.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' }],
  }),
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  component: () => <AuthForm mode="signup" />,
})
