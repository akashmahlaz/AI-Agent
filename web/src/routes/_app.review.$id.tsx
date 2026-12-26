import { createFileRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import { NAME } from '@/lib/brand'
import { conversationQuery } from '@/lib/queries'
import { RealReview } from '@/app/review/real-review'
import { changesQuery, SAMPLE_ID } from '@/app/review/queries'
import { ReviewPage } from '@/app/review/review-page'
import { buildSample } from '@/app/review/source'

// /review/$id reviews a task's changes before its pull request opens.
// /review/sample shows the design's sample task in development, where nothing is sent.
export const Route = createFileRoute('/_app/review/$id')({
  loader: ({ context, params }) => {
    if (params.id === SAMPLE_ID && import.meta.env.DEV) return
    void context.queryClient.prefetchQuery(conversationQuery(params.id))
    void context.queryClient.prefetchQuery(changesQuery(params.id))
  },
  head: () => ({ meta: [{ title: `Review changes · ${NAME}` }] }),
  component: ReviewRoute,
})

function ReviewRoute() {
  const { id } = Route.useParams()
  // The sample is a design tool: outside development "sample" is just an id the server doesn't know.
  return id === SAMPLE_ID && import.meta.env.DEV ? <SampleReview /> : <RealReview id={id} />
}

function SampleReview() {
  const model = useMemo(buildSample, [])
  return <ReviewPage model={model} />
}
