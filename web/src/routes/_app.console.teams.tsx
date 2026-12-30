import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { TeamsPage } from '@/app/console/people'

export const Route = createFileRoute('/_app/console/teams')({
  head: () => ({ meta: [{ title: `Teams · Console · ${NAME}` }] }),
  component: TeamsPage,
})
