import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ProductPage } from '@/site/pages/product/product-page'

export const Route = createFileRoute('/_site/product')({
  head: () => ({
    meta: [
      { title: `Product: from a sentence to a pull request · ${NAME}` },
      {
        name: 'description',
        content:
          'How a task goes from one sentence to a reviewed pull request: a team of agents plans, writes, tests and reviews inside a private cloud workspace, and nothing reaches your repository until you open the pull request.',
      },
    ],
  }),
  component: ProductPage,
})
