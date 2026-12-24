import { createFileRoute, redirect } from '@tanstack/react-router'
import { SignupPage } from '@/account/signup'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/signup')({
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  head: () => ({ meta: [{ title: `Create your account · ${NAME}` }] }),
  component: SignupPage,
})
