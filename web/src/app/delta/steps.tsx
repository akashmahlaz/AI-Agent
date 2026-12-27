// Agent steps that changed files, newest first. Undo takes one step's
// changes out of the task's files and keeps everything done after it; when
// a later change touched the same lines nothing is undone and the page
// says which files.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { ago } from '@/lib/time'
import { thread, threadStepsQuery } from './api'

export function StepsList({ id, canUndo, running }: { id: string; canUndo: boolean; running: boolean }) {
  const { data, isLoading } = useQuery(threadStepsQuery(id))
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (isLoading) return <p className="dl-fine">Loading…</p>
  if (!data?.length) return <p className="dl-fine">No agent step has changed files yet. Each one that does shows here and can be undone on its own.</p>
  const undo = (sid: string) => {
    setBusy(sid)
    setMsg(null)
    thread
      .undo(id, sid)
      .then((r) => {
        setMsg({ ok: true, text: `Undone in ${r.files.join(', ')}. The agent hears of it before its next edit.` })
        void queryClient.invalidateQueries({ queryKey: ['thread-steps', id] })
        void queryClient.invalidateQueries({ predicate: (q) => ['files', 'changes', 'new-file'].includes(q.queryKey[0] as string) && q.queryKey[1] === id })
      })
      .catch((e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not undo that step' }))
      .finally(() => setBusy(null))
  }
  return (
    <div className="dl-tab">
      {msg && <p className={msg.ok ? 'dl-note' : 'dl-err'}>{msg.text}</p>}
      {running && canUndo && <p className="dl-fine">Undo works once the agent stops.</p>}
      <ul className="dl-steps">
        {data.map((s) => (
          <li key={s.id} className={s.undoneAt ? 'done' : ''}>
            <span>
              <b>{s.agentName ?? (s.agent ? s.agent : 'Agent')}</b> changed {s.files.length} file{s.files.length === 1 ? '' : 's'}
              <small>
                {s.files.slice(0, 3).join(', ')}
                {s.files.length > 3 ? ` and ${s.files.length - 3} more` : ''} · {ago(s.at)}
                {s.undoneAt ? ` · undone by ${s.undoneBy ?? 'someone'}` : ''}
              </small>
            </span>
            {canUndo && !s.undoneAt && (
              <button type="button" className="dl-mini" disabled={running || busy !== null} onClick={() => undo(s.id)}>
                {busy === s.id ? <span className="spin" /> : <Ic.Retry />} Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
