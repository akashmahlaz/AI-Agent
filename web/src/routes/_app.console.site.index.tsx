import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PostsPage } from '@/app/console/site/posts'

export const Route = createFileRoute('/_app/console/site/')({
  head: () => ({ meta: [{ title: `Blog · Console · ${NAME}` }] }),
  component: PostsPage,
})
