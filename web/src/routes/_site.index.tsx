import { createFileRoute, redirect } from '@tanstack/react-router'
import { Home } from '@/components/home'
import { getToken } from '@/lib/api'

export const Route = createFileRoute('/_site/')({
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  component: Home,
})
