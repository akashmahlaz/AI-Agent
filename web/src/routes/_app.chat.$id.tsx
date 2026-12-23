import { createFileRoute } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Chat } from '@/components/chat'
import { conversationQuery } from '@/lib/queries'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: ConversationPage,
})

function ConversationPage() {
  const { id } = Route.useParams()
  const { run } = Route.useSearch()
  const { data } = useSuspenseQuery(conversationQuery(id))
  // Keyed by id so switching chats resets the composer and stream state.
  return <Chat key={id} conversationId={id} messages={data.messages} runId={run} repo={data.repo ?? undefined} />
}
