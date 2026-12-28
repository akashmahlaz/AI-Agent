// The thread's part of the dock, over the composer: teammates' drafts as
// they type, what waits for the agent's next step (and taking it back),
// and the editors' box to write to the agent. The owner writes in the
// message box, also while the agent works. Viewers read and comment.
import { useEffect, useRef, useState } from 'react'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { thread, type Queued } from './api'
import { useThread } from './use-thread'
import './delta.css'

/** The owner's send while nobody works: everyone's waiting drafts go first. */
export async function submitDrafts(id: string) {
  const view = queryClient.getQueryData<{ drafts: { userId: string }[]; me: { userId: string } }>(['thread', id])
  if (!view || !view.drafts.some((d) => d.userId !== view.me.userId)) return
  await thread.send(id, null, true).catch(() => undefined)
}

/** The owner's message to a working agent: it reads it after this step. */
export async function steer(id: string, text: string) {
  await thread.send(id, text, true)
  void queryClient.invalidateQueries({ queryKey: ['thread', id] })
}

export function ThreadDock({ id, busy }: { id: string; busy: boolean }) {
  const { data } = useThread(id)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const saved = useRef('')
  const me = data?.me

  // The draft others see, saved a moment after typing stops.
  useEffect(() => {
    if (!me?.canSend) return
    const body = text.trim()
    if (body === saved.current) return
    const t = setTimeout(() => {
      saved.current = body
      void thread.draft(id, body).catch(() => undefined)
    }, 500)
    return () => clearTimeout(t)
  }, [text, id, me?.canSend])

  if (!data || !me) return null
  const owner = me.role === 'owner'
  const drafts = data.drafts.filter((d) => d.userId !== me.userId)
  // The owner writes to a working agent in the message box itself.
  const showBox = me.canSend && !owner
  const others = data.people.length > 1
  if (!showBox && !drafts.length && !data.queued.length && !data.suggestions.length && owner && !others) return null

  const send = () => {
    const body = text.trim()
    if (!body && !drafts.length) return
    setSending(true)
    setErr(null)
    thread
      .send(id, body || null, true)
      .then(() => {
        setText('')
        saved.current = ''
        void queryClient.invalidateQueries({ queryKey: ['thread', id] })
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not send'))
      .finally(() => setSending(false))
  }

  return (
    <div className="dl-dock">
      {data.suggestions.map((m) => (
        <Suggestion key={m.seq} id={id} m={m} owner={owner} />
      ))}
      {data.queued.length > 0 && (
        <ul className="dl-queue" aria-label="Waiting for the agent">
          {data.queued.map((m) => (
            <li key={m.seq}>
              <span className="dl-pill">{data.running ? 'After this step' : 'Next run'}</span>
              <b>{m.name ?? 'Someone'}</b>
              {m.as === 'suggestion' && <small> suggests</small>}: {m.text}
              {(m.userId === me.userId || owner) && (
                <button type="button" className="iconbtn" aria-label="Take back" title="Take back before the agent reads it" onClick={() => void thread.withdraw(id, m.seq).then(() => queryClient.invalidateQueries({ queryKey: ['thread', id] }))}>
                  <Ic.Close />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {drafts.length > 0 && (
        <ul className="dl-drafts" aria-live="polite">
          {drafts.map((d) => (
            <li key={d.userId}>
              <b>{d.name}</b> is writing: <span>{d.body}</span>
            </li>
          ))}
        </ul>
      )}
      {showBox ? (
        <div className="dl-steer">
          <textarea
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
            placeholder={
              busy
                ? me.steers
                  ? 'Write to the agent: it reads this when its current step ends'
                  : 'Suggest something: the agent weighs it against the owner’s ask'
                : 'Write to the agent: it reads this at the owner’s next run'
            }
            aria-label="Write to the agent"
          />
          <button type="button" className="dl-send" aria-label="Send to the agent" disabled={sending || (!text.trim() && !drafts.length)} onClick={send}>
            {sending ? <span className="spin" /> : <Ic.Send />}
          </button>
        </div>
      ) : !owner ? (
        <p className="dl-fine">
          {me.canJoin ? (
            <button type="button" className="dl-link" onClick={() => void thread.join(id).then(() => queryClient.invalidateQueries({ queryKey: ['thread', id] }))}>
              Join this thread
            </button>
          ) : null}{' '}
          You can read this task and comment: select words in the conversation, or click a line number in Review.
        </p>
      ) : null}
      {err && <p className="dl-err">{err}</p>}
    </div>
  )
}

/** A teammate's suggestion: it reaches the agent once the owner lets it. */
function Suggestion({ id, m, owner }: { id: string; m: Queued; owner: boolean }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(m.text)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const name = m.name ?? 'Someone'
  const act = (action: 'steer' | 'dismiss', t?: string) => {
    setBusy(true)
    setErr(null)
    thread
      .suggestion(id, m.seq, action, t)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['thread', id] })
        void queryClient.invalidateQueries({ queryKey: ['thread-events', id] })
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'That didn’t work'))
      .finally(() => setBusy(false))
  }
  return (
    <div className="dl-sugg">
      <p>
        <b>{name}</b> suggests: {!editing && m.text}
      </p>
      {editing && <textarea value={text} rows={3} aria-label="The suggestion" onChange={(e) => setText(e.target.value)} />}
      {err && <p className="dl-err">{err}</p>}
      {owner ? (
        <div className="dl-row">
          {editing ? (
            <button type="button" className="dl-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          ) : (
            <>
              <button type="button" className="dl-btn" disabled={busy} onClick={() => act('dismiss')}>
                Dismiss
              </button>
              <button type="button" className="dl-btn" disabled={busy} onClick={() => setEditing(true)}>
                Edit
              </button>
            </>
          )}
          <button type="button" className="dl-btn primary" disabled={busy || !text.trim()} onClick={() => act('steer', editing ? text : undefined)}>
            Send to the agent
          </button>
        </div>
      ) : (
        <p className="dl-fine">Waits for the owner.</p>
      )}
    </div>
  )
}
