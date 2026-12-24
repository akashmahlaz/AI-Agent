import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { CustomersPage } from '@/site/pages/customers/customers-page'

export const Route = createFileRoute('/_site/customers')({
  head: () => ({
    meta: [
      { title: `Customers: example team stories · ${NAME}` },
      {
        name: 'description',
        content:
          'Example stories of how different teams hand work to a team of agents: a small product team, a platform team, a freelancer and an open source maintainer. Illustrative examples, not testimonials.',
      },
    ],
  }),
  component: CustomersPage,
})
