import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { AnalyticsPage } from '@/app/analytics/analytics-page'

// /analytics: what the agents shipped with the team, by group and range.
// ?state=loading|empty|quiet|whatif|people|error previews the page's other states.
export const Route = createFileRoute('/_app/analytics')({
  head: () => ({ meta: [{ title: `Analytics · ${NAME}` }] }),
  component: AnalyticsPage,
})
