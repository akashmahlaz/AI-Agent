import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ApplicationsPage } from '@/app/console/site/applications'

export const Route = createFileRoute('/_app/console/site/applications')({
  head: () => ({ meta: [{ title: `Applications · Console · ${NAME}` }] }),
  component: ApplicationsPage,
})
