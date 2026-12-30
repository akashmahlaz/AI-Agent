import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ModelsPage } from '@/app/console/models'

export const Route = createFileRoute('/_app/console/models')({
  head: () => ({ meta: [{ title: `lovecode models · Console · ${NAME}` }] }),
  component: ModelsPage,
})
