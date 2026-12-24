// A real task's review: its conversation, its diff and new files, and the
// run API for change requests and for opening the pull request.
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { api } from '@/lib/api'
import { conversationQuery, githubBranchesQuery } from '@/lib/queries'
import { askAgent } from './agent'
import type { PrRequest } from './pull-request'
import s from './review.module.css'
import { ReviewPage } from './review-page'
import { buildReal, type Changes } from './source'
import type { LiveAgent } from './use-review'

/** The same cache entries the files panel uses, so both stay in step. */
export const changesQuery = (id: string) => ({
  queryKey: ['changes', id] as const,
  queryFn: () => api<Changes>(`/agent/conversations/${id}/changes`),
})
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
  const untrackedPaths = useMemo(() => (changes.data?.untracked ?? []).slice(0, MAX_NEW_FILES), [changes.data])
  const untracked = useQueries({
    queries: untrackedPaths.map((p) => fileQuery(id, p)),
    combine: (results) => Object.fromEntries(untrackedPaths.map((p, i) => [p, results[i]?.data?.content])) as Record<string, string | undefined>,
  })
  const waiting = conv.data?.repo && (changes.isLoading || untrackedPaths.some((p) => untracked[p] === undefined))
  const model = useMemo(
    () => (conv.data && !waiting ? buildReal(conv.data, changes.data, untracked, branches.data) : null),
    // untracked is rebuilt each render; its contents are what matter.
    [conv.data, changes.data, branches.data, waiting, JSON.stringify(untracked)], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const live: LiveAgent = useMemo(
    () => ({
      ask: (prompt, signal) => askAgent(id, prompt, signal),
      refresh: () => {
        void client.invalidateQueries({ queryKey: ['changes', id] })
        void client.invalidateQueries({ queryKey: ['conversation', id] })
        void client.invalidateQueries({ queryKey: ['file', id] })
      },
    }),
    [client, id],
  )

  const sendPr = useCallback(
    (req: PrRequest, onText: (t: string) => void) => {
      const prompt = [
        `Open a pull request on GitHub for this task's branch into \`${req.base}\`${req.draft ? ', as a draft' : ''}.`,
        '',
        `Title: ${req.title}`,
        '',
        'Description:',
        req.description,
        ...(req.reviewers.length ? ['', `Ask for review from: ${req.reviewers.join(', ')}`] : []),
        ...(req.comments.length ? ['', 'Post these as review comments on the pull request:', ...req.comments.map((c) => `- ${c}`)] : []),
        ...(req.keepAgents ? ['', 'Stay on the pull request: if a check fails or a reviewer asks for changes, push the fix to the same branch.'] : []),
        '',
        'Reply with the pull request link.',
      ].join('\n')
      const ctrl = new AbortController()
      return askAgent(id, prompt, ctrl.signal, onText).finally(() => {
        void client.invalidateQueries({ queryKey: ['conversation', id] })
      })
    },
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
