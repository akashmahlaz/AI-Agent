import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { jobsQuery } from '@/lib/queries'
import { CareersPage } from '@/site/pages/careers/careers-page'

export const Route = createFileRoute('/_site/careers')({
  loader: ({ context }) => void context.queryClient.prefetchQuery(jobsQuery),
  head: () => ({
    meta: [
      { title: `Careers · ${NAME}` },
      { name: 'description', content: 'Join a small remote team building the place where engineers and agents ship software together.' },
    ],
  }),
  component: CareersPage,
})
