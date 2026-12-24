import { createFileRoute, redirect } from '@tanstack/react-router'
import { OnboardingPage } from '@/account/onboarding/onboarding'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'

export const Route = createFileRoute('/onboarding')({
  beforeLoad: ({ location }) => {
    if (!getToken()) throw redirect({ to: '/login', search: { next: location.href } })
  },
  head: () => ({ meta: [{ title: `Set up your workspace · ${NAME}` }] }),
  component: OnboardingPage,
})
