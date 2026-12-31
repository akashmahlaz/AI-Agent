import { createFileRoute } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { postsQuery } from '@/lib/queries'
import { isTopic, type Topic } from '@/site/pages/blog/topics'
import { BlogPage } from '@/site/pages/blog/blog-page'

type BlogSearch = { topic?: Topic }

export const Route = createFileRoute('/_site/blog/')({
  // An unknown topic is dropped (set to undefined, so the raw value is not kept).
  validateSearch: (search: Record<string, unknown>): BlogSearch => ({ topic: isTopic(search.topic) ? search.topic : undefined }),
  loader: ({ context }) => void context.queryClient.prefetchQuery(postsQuery),
  head: () => ({
    meta: [
      { title: `Blog · ${NAME}` },
      { name: 'description', content: 'Notes from the team: how the agents work, why we made the choices we made, and what we learned along the way.' },
    ],
  }),
  component: function BlogRoute() {
    const { topic } = Route.useSearch()
    return <BlogPage topic={topic} />
  },
})
