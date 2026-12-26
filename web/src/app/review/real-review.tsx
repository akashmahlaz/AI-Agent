// A real task's review: its conversation, its diff and new files, the run
// API for change requests, and the server's pull request endpoint.
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { api, post } from '@/lib/api'
import { conversationQuery, githubBranchesQuery } from '@/lib/queries'
import { askAgent } from './agent'
import type { PrOpened, PrRequest } from './pull-request'
import s from './review.module.css'
import { ReviewPage } from './review-page'
import { buildReal, type ApiNote, type Changes, type TeamView } from './source'
import { changesQuery } from './queries'
export { changesQuery }
import type { LiveAgent } from './use-review'

/** The same cache entries the files panel uses, so both stay in step. */
const fileQuery = (id: string, path: string) => ({
  queryKey: ['file', id, path] as const,
  queryFn: () => api<{ content: string }>(`/agent/conversations/${id}/files/content?path=${encodeURIComponent(path)}`),
  staleTime: Infinity,
})

/** New files git does not track yet are read one by one; past this many they are left out. */
const MAX_NEW_FILES = 30

export function RealReview({ id }: { id: string }) {
  const client = useQueryClient()
  const conv = useQuery(conversationQuery(id))
  const changes = useQuery({ ...changesQuery(id), enabled: Boolean(conv.data?.repo) })
  const branches = useQuery({ ...githubBranchesQuery(conv.data?.repo ?? ''), enabled: Boolean(conv.data?.repo) })
  // What the Tester recorded and the Reviewer's verdict and line notes.
  const team = useQuery({ queryKey: ['team', id], queryFn: () => api<TeamView>(`/agent/conversations/${id}/team`) })
  const notes = useQuery({ queryKey: ['review-notes', id], queryFn: () => api<{ comments: ApiNote[] }>(`/agent/conversations/${id}/review-comments`).then((r) => r.comments) })
  const untrackedPaths = useMemo(() => (changes.data?.untracked ?? []).slice(0, MAX_NEW_FILES), [changes.data])
  const untracked = useQueries({
    queries: untrackedPaths.map((p) => fileQuery(id, p)),
    combine: (results) => Object.fromEntries(untrackedPaths.map((p, i) => [p, results[i]?.data?.content])) as Record<string, string | undefined>,
  })
  const waiting = (conv.data?.repo && (changes.isLoading || untrackedPaths.some((p) => untracked[p] === undefined))) || team.isLoading || notes.isLoading
  const model = useMemo(
    () => (conv.data && !waiting ? buildReal(conv.data, changes.data, untracked, branches.data, team.data, notes.data) : null),
    // untracked is rebuilt each render; its contents are what matter.
    [conv.data, changes.data, branches.data, waiting, team.data, notes.data, JSON.stringify(untracked)], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const live: LiveAgent = useMemo(
    () => ({
      ask: (prompt, signal) => askAgent(id, prompt, signal),
      refresh: () => {
        void client.invalidateQueries({ queryKey: ['changes', id] })
        void client.invalidateQueries({ queryKey: ['conversation', id] })
        void client.invalidateQueries({ queryKey: ['file', id] })
        void client.invalidateQueries({ queryKey: ['team', id] })
      },
      saveNote: (n) => post<ApiNote>(`/agent/conversations/${id}/review-comments`, n).then((x) => x.id),
      noteState: (noteId, state) => api(`/agent/conversations/${id}/review-comments/${noteId}`, { method: 'PATCH', body: JSON.stringify({ state }) }).then(() => {}),
    }),
    [client, id],
  )

  // Opens the pull request on GitHub through the server, which pushes the
  // task's branch first. Nothing reaches the repository before this.
  const sendPr = useCallback(
    (req: PrRequest) =>
      post<PrOpened>(`/agent/conversations/${id}/pull-request`, req).finally(() => {
        void client.invalidateQueries({ queryKey: ['conversation', id] })
        void client.invalidateQueries({ queryKey: ['conversations'] })
      }),
    [client, id],
  )

  if (conv.error) return <Message text={conv.error.message} />
  if (!model) return <Message text="Loading the changes…" />
  return <ReviewPage key={id} model={model} live={live} sendPr={sendPr} />
}

function Message({ text }: { text: string }) {
  return (
    <div className={s.root}>
      <p className={s.sub} style={{ margin: 'auto', padding: 24, textAlign: 'center' }}>
        {text}
      </p>
    </div>
  )
}
