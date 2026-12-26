import { createFileRoute, notFound } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { PostPage } from '@/site/pages/blog-post/post-page'

export const Route = createFileRoute('/_site/blog/$slug')({
  // The posts load with this page, not with every page of the site: the
  // post page's own code needs the same file, so both arrive together.
  loader: async ({ params }) => {
    const { findPost } = await import('@/site/pages/blog/blog.data')
    const post = findPost(params.slug)
    if (!post) throw notFound()
    return { post }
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
