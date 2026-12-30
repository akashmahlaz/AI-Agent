import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PeoplePage } from '@/app/console/people'

export const Route = createFileRoute('/_app/console/people')({
  head: () => ({ meta: [{ title: `People · Console · ${NAME}` }] }),
  component: PeoplePage,
})
