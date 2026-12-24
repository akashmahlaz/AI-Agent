import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ChangelogPage } from '@/site/pages/changelog/changelog-page'

export const Route = createFileRoute('/_site/changelog')({
  head: () => ({
    meta: [
      { title: `Changelog · ${NAME}` },
      { name: 'description', content: 'Every release in the order we shipped it: what changed, why, and what it looks like.' },
    ],
  }),
  component: ChangelogPage,
})
