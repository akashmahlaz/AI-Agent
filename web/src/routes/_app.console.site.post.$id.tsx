import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { EditorPage } from '@/app/console/site/editor'

export const Route = createFileRoute('/_app/console/site/post/$id')({
  head: () => ({ meta: [{ title: `Write · Console · ${NAME}` }] }),
  component: function EditorRoute() {
    const { id } = Route.useParams()
    return <EditorPage key={id} id={id} />
  },
})
