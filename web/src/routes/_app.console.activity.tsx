import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ActivityPage } from '@/app/console/payments'

export const Route = createFileRoute('/_app/console/activity')({
  head: () => ({ meta: [{ title: `Activity · Console · ${NAME}` }] }),
  component: ActivityPage,
})
