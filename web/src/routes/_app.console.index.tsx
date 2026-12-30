import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { OverviewPage } from '@/app/console/overview'

export const Route = createFileRoute('/_app/console/')({
  head: () => ({ meta: [{ title: `Overview · Console · ${NAME}` }] }),
  component: OverviewPage,
})
