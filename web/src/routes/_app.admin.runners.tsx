import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { RunnersPage } from '@/app/admin/runners/runners-page'

// /admin/runners: the data region, company runner pools, where each
// repository runs and what crosses the company's wall.
// ?state=loading|empty|error previews the page's other states.
export const Route = createFileRoute('/_app/admin/runners')({
  head: () => ({ meta: [{ title: `Runners and data region · Admin console · ${NAME}` }] }),
  component: RunnersPage,
})
