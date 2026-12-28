import { createFileRoute } from '@tanstack/react-router'
import { ProjectHome } from '@/app/projects/home'
import { NAME } from '@/lib/brand'

// /projects/$id: one app's tasks, deploys, secrets and connections.
export const Route = createFileRoute('/_app/projects/$id')({
  head: () => ({ meta: [{ title: `Project · ${NAME}` }] }),
  component: ProjectRoute,
})

function ProjectRoute() {
  const { id } = Route.useParams()
  return <ProjectHome key={id} id={id} />
}
