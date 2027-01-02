import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { UsagePage } from '@/app/console/usage'

export const Route = createFileRoute('/_app/console/usage')({
  head: () => ({ meta: [{ title: `Usage · Console · ${NAME}` }] }),
  component: UsagePage,
})
