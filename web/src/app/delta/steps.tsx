// Agent steps that changed files, in order. Undo takes one step's changes out
// of the task's files and keeps everything done after it; it can be brought
// back. When a later change touched the same lines nothing is undone and the
// page says which files.
import { Bones } from '@/components/boot'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { queryClient } from '@/lib/query'
import { ago } from '@/lib/time'
import { agentOfKey } from '../team'
import { creditsQuery, thread, threadStepsQuery, type ThreadStep } from './api'

export function StepsList({ id, canUndo, running, show }: { id: string; canUndo: boolean; running: boolean; show?: string | null }) {
  const { data, isLoading } = useQuery(threadStepsQuery(id))
  const credits = useQuery(creditsQuery(id))
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  // The step a line of code came from comes into view, marked.
  const list = useRef<HTMLOListElement>(null)
  const ready = !!data?.length
  useEffect(() => {
    if (show && ready) list.current?.querySelector(`[data-step="${show}"]`)?.scrollIntoView({ block: 'center' })
  }, [show, ready])
  if (isLoading) return <Bones rows={5} />
  if (!data?.length) return <p className="dl-fine">No agent step has changed files yet. Each one that does shows here and can be undone on its own.</p>
  const chron = [...data].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const toggle = (s: ThreadStep, k: number) => {
    setBusy(s.id)
    setMsg(null)
    const call: Promise<unknown> = s.undoneAt ? thread.redo(id, s.id) : thread.undo(id, s.id)
    call
      .then(() => {
        setMsg({ ok: true, text: s.undoneAt ? `Step ${k} is back.` : `Undid step ${k}. Later edits are kept, and the agent hears of it before its next edit.` })
        void queryClient.invalidateQueries({ predicate: (q) => ['thread', 'thread-steps', 'thread-blame', 'files', 'changes', 'new-file'].includes(q.queryKey[0] as string) && q.queryKey[1] === id })
      })
      .catch((e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'That didn’t work' }))
      .finally(() => setBusy(null))
  }
  const by = [...(credits.data?.people ?? []).map((p) => p.name), ...(credits.data?.agents ?? []).map((k) => agentOfKey(k).name)]
  return (
    <div className="dl-tab">
      {msg && <p className={msg.ok ? 'dl-note' : 'dl-err'}>{msg.text}</p>}
      {running && canUndo && <p className="dl-fine">Undo works once the agent stops.</p>}
      <ol className="dl-steps" ref={list}>
        {chron.map((s, i) => (
          <li key={s.id} data-step={s.id} className={(s.undoneAt ? 'done' : '') + (show === s.id ? ' hl' : '')}>
            <span>
              <b>
                {i + 1}. {(s.note ?? '').split(/(?<=[.!?])\s/)[0]?.slice(0, 90) || `Changed ${s.files.length} file${s.files.length === 1 ? '' : 's'}`}
              </b>
              <small>
                {s.files.slice(0, 3).join(', ')}
                {s.files.length > 3 ? ` and ${s.files.length - 3} more` : ''} · {ago(s.at)}
                {s.asked.length ? ` · asked by ${s.asked[0]!.name ?? 'someone'}` : ''}
                {s.undoneAt ? ` · undone by ${s.undoneBy ?? 'someone'}` : ''}
              </small>
            </span>
            {canUndo && (
              <button type="button" className="dl-mini" disabled={running || busy !== null} onClick={() => toggle(s, i + 1)}>
                {busy === s.id ? <span className="spin" /> : s.undoneAt ? 'Bring back' : 'Undo'}
              </button>
            )}
          </li>
        ))}
      </ol>
      {by.length > 0 && <p className="dl-fine">Credited on the pull request: {by.join(', ')}.</p>}
    </div>
  )
}
