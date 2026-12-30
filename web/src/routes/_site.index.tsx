import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { HomePage } from '@/site/pages/home/home-page'

export const Route = createFileRoute('/_site/')({
  head: () => ({ meta: [{ title: `${NAME}: your engineering team in the cloud` }] }),
  component: HomePage,
})
