import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { conversationsQuery, runsQuery, type RunLog } from '@/lib/queries'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/_app/activity')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(runsQuery)
    void context.queryClient.prefetchQuery(conversationsQuery)
  },
  component: ActivityPage,
})

const DOT: Record<string, string> = {
  completed: 'bg-[var(--success)]',
  failed: 'bg-destructive',
  cancelled: 'bg-muted-foreground',
  running: 'bg-primary animate-pulse',
  queued: 'bg-primary/60',
  paused: 'bg-amber-500',
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function duration(run: RunLog) {
  if (!run.startedAt || !run.completedAt) return null
  const s = Math.max(0, Math.round((Date.parse(run.completedAt) - Date.parse(run.startedAt)) / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

function ActivityPage() {
  const { data: runs = [], isLoading, refetch, isFetching } = useQuery({
    ...runsQuery,
    // Keep live runs moving without a manual refresh.
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'running' || r.status === 'queued') ? 3000 : false),
  })
  const { data: chats = [] } = useQuery(conversationsQuery)
  const titles = new Map(chats.map((c) => [c._id, c.title]))
  const failed = runs.filter((r) => r.status === 'failed').length

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-3xl gap-6 px-4 pb-10 pt-14">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
            <p className="text-sm text-muted-foreground">
              {runs.length === 1 ? 'Your last agent run' : `Your last ${runs.length} agent runs`}
              {failed > 0 && `, ${failed} failed`}.
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Refresh" onClick={() => void refetch()}>
            <RefreshCw className={cn(isFetching && 'animate-spin')} />
          </Button>
        </div>
        {isLoading ? null : runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No runs yet. Start a chat and they show up here.</p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card text-sm">
            {runs.map((r) => (
              <li key={r.runId}>
                <Link
                  to="/chat/$id"
                  params={{ id: r.conversationId }}
                  search={{ run: undefined }}
                  className="grid gap-0.5 px-4 py-3 hover:bg-muted/50"
                >
                  <div className="flex items-center gap-2">
                    <span className={cn('size-2 shrink-0 rounded-full', DOT[r.status] ?? 'bg-muted-foreground')} title={r.status} />
                    <span className="min-w-0 flex-1 truncate font-medium">{titles.get(r.conversationId) ?? 'Chat'}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{when.format(new Date(r.createdAt))}</span>
                  </div>
                  <div className="flex gap-3 pl-4 text-xs text-muted-foreground">
                    <span className="capitalize">{r.status}</span>
                    <span className="truncate">{r.model}</span>
                    {duration(r) && <span>{duration(r)}</span>}
                  </div>
                  {r.lastError && <p className="line-clamp-2 pl-4 text-xs text-destructive">{r.lastError}</p>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
