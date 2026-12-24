import { createFileRoute, redirect } from '@tanstack/react-router'
import { getToken } from '@/lib/api'
import { NAME } from '@/lib/brand'
import { HomePage } from '@/site/pages/home/home-page'

export const Route = createFileRoute('/_site/')({
  beforeLoad: () => {
    if (getToken()) throw redirect({ to: '/chat' })
  },
  head: () => ({ meta: [{ title: `${NAME}: your engineering team in the cloud` }] }),
  component: HomePage,
})
