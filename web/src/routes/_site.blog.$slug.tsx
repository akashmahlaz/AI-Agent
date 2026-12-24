import { createFileRoute, notFound } from '@tanstack/react-router'
import { NAME } from '@/lib/brand'
import { findPost } from '@/site/pages/blog/blog.data'
import { PostPage } from '@/site/pages/blog-post/post-page'

export const Route = createFileRoute('/_site/blog/$slug')({
  loader: ({ params }) => {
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
