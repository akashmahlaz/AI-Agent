import { lazy, Suspense, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { FolderTree } from 'lucide-react'
import { Chat } from '@/components/chat'
import { Button } from '@/components/ui/button'
import { conversationQuery } from '@/lib/queries'

export const Route = createFileRoute('/_app/chat/$id')({
  validateSearch: (s: Record<string, unknown>): { run?: string } => ({
    run: typeof s.run === 'string' ? s.run : undefined,
  }),
  loader: ({ context, params }) => context.queryClient.ensureQueryData(conversationQuery(params.id)),
  component: ConversationPage,
})

// The files panel (and its editor) is a separate chunk, fetched on first open.
const WorkspacePanel = lazy(() => import('@/components/workspace-panel'))

function ConversationPage() {
  const { id } = Route.useParams()
  const { run } = Route.useSearch()
  const { data } = useSuspenseQuery(conversationQuery(id))
  const [files, setFiles] = useState(false)
  // Keyed by id so switching chats resets the composer and stream state.
  return (
    <div className="flex min-h-0 flex-1">
      <div className={files ? 'hidden min-w-0 flex-1 flex-col md:flex' : 'flex min-w-0 flex-1 flex-col'}>
        <Chat key={id} conversationId={id} messages={data.messages} runId={run} repo={data.repo ?? undefined} />
      </div>
      {files ? (
        <Suspense fallback={null}>
          <WorkspacePanel key={id} conversationId={id} onClose={() => setFiles(false)} />
        </Suspense>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute right-2 top-2 z-10"
          aria-label="Show files"
          title="Files"
          onMouseEnter={() => void import('@/components/workspace-panel')}
          onClick={() => setFiles(true)}
        >
          <FolderTree />
        </Button>
      )}
    </div>
  )
}
