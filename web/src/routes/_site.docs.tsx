import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { DocsPage } from '@/site/pages/docs/docs-page'

export const Route = createFileRoute('/_site/docs')({
  head: () => ({
    meta: [
      { title: `Docs · ${NAME}` },
      { name: 'description', content: 'Documentation: connect GitHub, pick a repository and branch, write your first task, and review the work before you open a pull request.' },
    ],
  }),
  component: DocsPage,
})
