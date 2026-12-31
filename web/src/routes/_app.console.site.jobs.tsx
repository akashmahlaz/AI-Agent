import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { JobsPage } from '@/app/console/site/jobs'

export const Route = createFileRoute('/_app/console/site/jobs')({
  head: () => ({ meta: [{ title: `Jobs · Console · ${NAME}` }] }),
  component: JobsPage,
})
