import { createFileRoute, redirect } from '@tanstack/react-router'
import { AuthForm } from '@/components/auth-form'
import { getToken } from '@/lib/api'

export const Route = createFileRoute('/signup')({
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  component: () => <AuthForm mode="signup" />,
})
