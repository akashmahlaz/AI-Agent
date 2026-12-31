import { createFileRoute, redirect } from '@tanstack/react-router'
import { SignupPage } from '@/account/signup'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { keepPlan, readPlanSearch, type PlanIntent } from '@/lib/plan-intent'

export const Route = createFileRoute('/signup')({
  // /signup?plan=pro&period=yearly comes from the pricing page.
  validateSearch: (search: Record<string, unknown>): Partial<PlanIntent> => readPlanSearch(search),
  beforeLoad: ({ search }) => {
    // A paid pick goes with the person to checkout once they're in.
    if (search.plan) keepPlan({ plan: search.plan, period: search.period ?? 'monthly' })
    if (getToken()) throw redirect(search.plan ? { to: '/settings', search: { section: 'billing' } } : { to: '/chat' })
  },
  head: () => ({ meta: [{ title: `Create your account · ${NAME}` }] }),
  component: SignupPage,
})
