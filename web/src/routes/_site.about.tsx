import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { AboutPage } from '@/site/pages/about/about-page'

export const Route = createFileRoute('/_site/about')({
  head: () => ({
    meta: [
      { title: `About · ${NAME}` },
      { name: 'description', content: 'Why we exist and what we believe about people and agents building software together.' },
    ],
  }),
  component: AboutPage,
})
