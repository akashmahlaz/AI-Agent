import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PricingPage } from '@/site/pages/pricing/pricing-page'

export const Route = createFileRoute('/_site/pricing')({
  head: () => ({
    meta: [
      { title: `Pricing · ${NAME}` },
      {
        name: 'description',
        content:
          'Simple plans for individuals, teams and enterprises. Bring your own model keys, pay your provider directly with no markup, and pay us for the agent team and its private workspaces.',
      },
    ],
  }),
  component: PricingPage,
})
