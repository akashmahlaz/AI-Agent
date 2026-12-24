import { createFileRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import { NAME } from '@/lib/brand'
import { conversationQuery } from '@/lib/queries'
import { changesQuery, RealReview } from '@/app/review/real-review'
import { ReviewPage } from '@/app/review/review-page'
import { SAMPLE_ID } from '@/app/review/review.data'
import { buildSample } from '@/app/review/source'

// /review/$id reviews a task's changes before its pull request opens.
// /review/sample shows the design's sample task, where nothing is sent.
export const Route = createFileRoute('/_app/review/$id')({
  loader: ({ context, params }) => {
    if (params.id === SAMPLE_ID) return
    void context.queryClient.prefetchQuery(conversationQuery(params.id))
    void context.queryClient.prefetchQuery(changesQuery(params.id))
  },
  head: () => ({ meta: [{ title: `Review changes · ${NAME}` }] }),
  component: ReviewRoute,
})

function ReviewRoute() {
  const { id } = Route.useParams()
  return id === SAMPLE_ID ? <SampleReview /> : <RealReview id={id} />
}

function SampleReview() {
  const model = useMemo(buildSample, [])
  return <ReviewPage model={model} />
}
