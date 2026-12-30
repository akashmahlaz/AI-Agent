// Comments in the shared thread: on words in the conversation (select
// them, then Comment), on a line of a file (the line number in Review), and
// replies. Each reaches the agent at the end of its current step. A file
// comment follows its line as the code moves; when the code is gone it
// shows as outdated, with the code it was about.
import { Bones } from '@/components/boot'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { ago } from '@/lib/time'
import { agentOfKey } from '../team'
import { thread, threadCommentsQuery, type ThreadComment } from './api'
import './delta.css'

const refresh = (id: string) => void queryClient.invalidateQueries({ queryKey: ['thread-comments', id] })

function author(c: ThreadComment) {
  if (c.agent) return agentOfKey(c.agent).name
  return c.name ?? 'Someone'
}

/** Groups replies under their root comment. */
function threads(list: ThreadComment[]) {
  const roots = list.filter((c) => !c.parentId)
  const replies = new Map<string, ThreadComment[]>()
  for (const c of list) if (c.parentId) replies.set(c.parentId, [...(replies.get(c.parentId) ?? []), c])
  return roots.map((r) => ({ root: r, replies: replies.get(r.id) ?? [] }))
}

function Reply({ id, root, onDone }: { id: string; root: string; onDone?: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = () => {
    if (!text.trim()) return
    setBusy(true)
    thread
      .comment(id, { parentId: root, body: text })
      .then(() => {
        setText('')
        refresh(id)
        onDone?.()
      })
      .finally(() => setBusy(false))
  }
  return (
    <div className="dl-reply">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
        placeholder="Reply"
        aria-label="Reply"
      />
      <button type="button" className="iconbtn" aria-label="Send reply" disabled={busy || !text.trim()} onClick={send}>
        <Ic.Send />
      </button>
    </div>
  )
}

/** The agent proposed a change in its reply: ask it to make it (an editor's
 * ask waits for the owner, like any suggestion). */
function MakeChange({ id, short }: { id: string; short: string }) {
  const [said, setSaid] = useState<string | null>(null)
  if (said) return <small className="dl-fine">{said}</small>
  return (
    <button
      type="button"
      className="dl-btn primary"
      onClick={() =>
        void thread
          .send(id, `Make the change you proposed in [c:${short}].`, false)
          .then(() => setSaid('The agent makes it after its current step, or the owner decides first.'))
          .catch((e: unknown) => setSaid(e instanceof Error ? e.message : 'Could not ask for it'))
      }
    >
      Make the change
    </button>
  )
}

export function Chain({ id, root, replies, onOpen }: { id: string; root: ThreadComment; replies: ThreadComment[]; onOpen?: (path: string, line?: number) => void }) {
  const p = root.place
  const resolved = root.state === 'resolved'
  return (
    <li className={'dl-chain' + (resolved ? ' done' : '')}>
      <div className="dl-where">
        {root.target === 'file' ? (
          <button type="button" className="dl-link" onClick={() => root.path && onOpen?.(root.path, p.line ?? undefined)}>
            {root.path}
            {p.outdated ? ` · outdated (was line ${p.wasLine})` : `:${p.line}${p.edited ? ' · line edited since' : ''}`}
          </button>
        ) : (
          <q>{(root.quote ?? '').slice(0, 160)}</q>
        )}
        <small>[c:{root.short}]</small>
      </div>
      {root.target === 'file' && p.code != null && (
        <pre className={'dl-code' + (p.outdated ? ' gone' : '')}>{p.code}</pre>
      )}
      {[root, ...replies].map((c) => (
        <div key={c.id} className={'dl-c' + (c.agent ? ' agent' : '')}>
          <b>{author(c)}</b> <small>{ago(c.at)}{!c.agent && !c.delivered && !resolved ? ' · the agent reads it after its current step' : ''}</small>
          <p>{c.body}</p>
        </div>
      ))}
      {!resolved && replies.some((c) => c.agent) && (
        <div className="dl-row" style={{ justifyContent: 'flex-start' }}>
          <MakeChange id={id} short={root.short} />
        </div>
      )}
      <div className="dl-row">
        <Reply id={id} root={root.id} />
        <button
          type="button"
          className="dl-mini"
          onClick={() => void thread.patchComment(id, root.id, { state: resolved ? 'open' : 'resolved' }).then(() => refresh(id))}
        >
          {resolved ? 'Reopen' : 'Resolve'}
        </button>
      </div>
    </li>
  )
}

export function CommentsPanel({ id, onOpen }: { id: string; onOpen?: (path: string, line?: number) => void }) {
  const { data, isLoading } = useQuery(threadCommentsQuery(id))
  const [showDone, setShowDone] = useState(false)
  const all = useMemo(() => threads(data ?? []), [data])
  const list = all.filter((t) => showDone || t.root.state === 'open')
  if (isLoading) return <Bones rows={5} />
  return (
    <div className="dl-tab">
      {all.length === 0 ? (
        <p className="dl-fine">No comments yet. Select words in the conversation, or click a line number in Review, to comment on that exact place.</p>
      ) : (
        <>
          <ul className="dl-chains">
            {list.map((t) => (
              <Chain key={t.root.id} id={id} root={t.root} replies={t.replies} onOpen={onOpen} />
            ))}
          </ul>
          {all.some((t) => t.root.state === 'resolved') && (
            <button type="button" className="dl-link" onClick={() => setShowDone((s) => !s)}>
              {showDone ? 'Hide resolved' : 'Show resolved'}
            </button>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Comment on words in the conversation: select text inside the scroller
 * and a Comment button appears by the selection.
 */
export function SelectionComment({ id, scroller }: { id: string; scroller: React.RefObject<HTMLDivElement | null> }) {
  const [sel, setSel] = useState<{ quote: string; messageId?: string; x: number; y: number } | null>(null)
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onUp = () =>
      setTimeout(() => {
        const s = window.getSelection()
        const quote = s?.toString().trim() ?? ''
        if (!s || s.rangeCount === 0 || quote.length < 2 || quote.length > 1000 || !el.contains(s.anchorNode)) {
          if (!writing) setSel(null)
          return
        }
        const node = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement
        const key = node?.closest<HTMLElement>('[data-key]')?.dataset.key ?? ''
        const messageId = /^[0-9a-f-]{36}/.exec(key)?.[0]
        const r = s.getRangeAt(0).getBoundingClientRect()
        const host = el.getBoundingClientRect()
        setSel({ quote, messageId, x: r.left - host.left + r.width / 2, y: r.top - host.top + el.scrollTop })
        setWriting(false)
        setErr(null)
      }, 0)
    el.addEventListener('mouseup', onUp)
    el.addEventListener('keyup', onUp)
    return () => {
      el.removeEventListener('mouseup', onUp)
      el.removeEventListener('keyup', onUp)
    }
  }, [scroller, writing])

  if (!sel) return null
  const send = () => {
    if (!text.trim()) return
    thread
      .comment(id, { target: 'message', messageId: sel.messageId, quote: sel.quote, body: text })
      .then(() => {
        setText('')
        setSel(null)
        setWriting(false)
        refresh(id)
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not comment'))
  }
  return (
    <div ref={box} className="dl-selbox" style={{ left: sel.x, top: sel.y }} onMouseUp={(e) => e.stopPropagation()}>
      {writing ? (
        <div className="dl-compose">
          <q>{sel.quote.slice(0, 120)}</q>
          <textarea autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Your comment on these words" onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
            if (e.key === 'Escape') {
              e.preventDefault()
              setSel(null)
            }
          }} />
          {err && <p className="dl-err">{err}</p>}
          <div className="dl-row">
            <button type="button" className="dl-btn" onClick={() => setSel(null)}>
              Cancel
            </button>
            <button type="button" className="dl-btn primary" disabled={!text.trim()} onClick={send}>
              Comment
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="dl-btn primary" onMouseDown={(e) => e.preventDefault()} onClick={() => setWriting(true)}>
          <Ic.Bubble /> Comment
        </button>
      )}
    </div>
  )
}

/**
 * Comments placed on one line of a file in Review, and the box to add one
 * (opened by clicking the line number).
 */
export function LineThread({ id, path, line, open, onClose }: { id: string; path: string; line: number; open: boolean; onClose: () => void }) {
  const { data } = useQuery(threadCommentsQuery(id))
  const here = useMemo(() => threads((data ?? []).filter((c) => c.path === path)).filter((t) => t.root.place.line === line && t.root.state === 'open'), [data, path, line])
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  if (!open && here.length === 0) return null
  const send = () => {
    if (!text.trim()) return
    thread
      .comment(id, { target: 'file', path, line, body: text })
      .then(() => {
        setText('')
        onClose()
        refresh(id)
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not comment'))
  }
  return (
    <div className="dl-line">
      {here.length > 0 && (
        <ul className="dl-chains">
          {here.map((t) => (
            <Chain key={t.root.id} id={id} root={t.root} replies={t.replies} />
          ))}
        </ul>
      )}
      {open && (
        <div className="dl-compose">
          <textarea autoFocus rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Comment on line ${line}`} onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }} />
          {err && <p className="dl-err">{err}</p>}
          <div className="dl-row">
            <button type="button" className="dl-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="dl-btn primary" disabled={!text.trim()} onClick={send}>
              Comment
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
