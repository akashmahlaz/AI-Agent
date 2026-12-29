import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { OverviewPage } from '@/app/admin/overview/overview-page'

// /admin: the admin console's overview. ?state=loading|empty|error previews
// the page's other states.
export const Route = createFileRoute('/_app/admin/')({
  head: () => ({ meta: [{ title: `Overview · Settings · ${NAME}` }] }),
  component: OverviewPage,
})
