import { createFileRoute, notFound } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { ApiError } from '@/lib/api'
import { postQuery, postsQuery } from '@/lib/queries'
import { PostPage } from '@/site/pages/blog-post/post-page'

export const Route = createFileRoute('/_site/blog/$slug')({
  loader: async ({ context, params }) => {
    void context.queryClient.prefetchQuery(postsQuery)
    try {
      return { post: await context.queryClient.ensureQueryData(postQuery(params.slug)) }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) throw notFound()
      throw e
    }
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: `${loaderData.post.title} · ${NAME}` },
          { name: 'description', content: loaderData.post.summary },
        ]
      : [],
  }),
  component: function BlogPostRoute() {
    const { post } = Route.useLoaderData()
    return <PostPage post={post} />
  },
})
