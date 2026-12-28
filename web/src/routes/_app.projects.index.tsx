import { createFileRoute } from '@tanstack/react-router'
import { ProjectsList } from '@/app/projects/list'
import { NAME } from '@/lib/brand'

// /projects: every app the workspace works on.
export const Route = createFileRoute('/_app/projects/')({
  head: () => ({ meta: [{ title: `Projects · ${NAME}` }] }),
  component: ProjectsList,
})
