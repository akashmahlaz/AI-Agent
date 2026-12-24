import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { StatusPage } from '@/site/pages/status/status-page'

export const Route = createFileRoute('/_site/status')({
  head: () => ({
    meta: [
      { title: `System status · ${NAME}` },
      { name: 'description', content: 'Live status of the web app, agents, workspaces, the GitHub App and the API, with 90 days of uptime and incident history.' },
    ],
  }),
  component: StatusPage,
})
