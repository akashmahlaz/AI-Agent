import '@/app/ui-kit/kit.css'
import './support.css'
// The support team's side (no design of its own): every ticket not solved,
// the most urgent first, and the thread with a reply box. Only people on
// the server's staff list reach it; anyone else gets "no such page".
// Replies go to the thread and by email to the customer side.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, ApiError, post } from '@/lib/api'
import { cx } from '@/app/ui-kit/cx'
import { toTicket, type ApiTicket } from './support.api'
import { Message } from './tickets'

type StaffTicket = ApiTicket & { workspace?: string }

export function StaffPage() {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['support-staff'], queryFn: () => api<{ tickets: StaffTicket[] }>('/support/staff/tickets'), retry: false })
  const [cur, setCur] = useState<string | null>(() => new URLSearchParams(location.search).get('ticket'))
  const id = cur ?? list.data?.tickets[0]?.id ?? null
  const one = useQuery({ queryKey: ['support-staff', id], queryFn: () => api<StaffTicket>(`/support/staff/tickets/${id}`), enabled: !!id, retry: false })
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const send = async (solve: boolean) => {
    if (!id || !text.trim()) return setErr('Write a reply first.')
    setBusy(true)
    setErr('')
    try {
      const t = await post<StaffTicket>(`/support/staff/tickets/${id}/messages`, { body: text.trim(), solve })
      qc.setQueryData(['support-staff', id], t)
      void qc.invalidateQueries({ queryKey: ['support-staff'], exact: true })
      setText('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'The reply didn’t send.')
    } finally {
      setBusy(false)
    }
  }

  if (list.error) {
    const gone = list.error instanceof ApiError && list.error.status === 404
    return (
      <div className="kit kpage">
        <div className="wrap pg-support">
          <div className="phead">
            <div className="tx">
              <h1>{gone ? 'No such page' : 'Support queue'}</h1>
              <p>{gone ? 'This page is for the support team.' : 'The queue didn’t load. Try again in a moment.'}</p>
            </div>
          </div>
        </div>
      </div>
    )
  }
  const t = one.data ? toTicket(one.data) : null
  return (
    <div className="kit kpage">
      <div className="wrap pg-support">
        <div className="phead">
          <div className="tx">
            <h1>Support queue</h1>
            <p>Every ticket not solved, the most urgent first. Replies reach the customer in the app and by email.</p>
          </div>
        </div>
        <div className="card">
          <div className="tk">
            <div className="tlist">
              <div className="rows" role="listbox" aria-label="Tickets">
                {(list.data?.tickets ?? []).map((x) => (
                  <button key={x.id} type="button" className="trow" role="option" aria-selected={x.id === id} onClick={() => setCur(x.id)}>
                    <span className={'sv s' + x.sev}>S{x.sev}</span>
                    <b>{x.subject}</b>
                    <small>
                      <span className="mono">{x.number}</span>·<span>{x.workspace}</span>·
                      <span className={cx('st', x.status === 'waiting_us' && 'you')}>{x.status === 'waiting_us' ? 'Waiting on us' : x.status === 'waiting_you' ? 'Waiting on them' : 'Solved'}</span>
                    </small>
                  </button>
                ))}
                {list.data && !list.data.tickets.length && <div className="empty">Nothing in the queue.</div>}
              </div>
            </div>
            <div className="thread">
              {t && (
                <>
                  <div className="th">
                    <div className="tx">
                      <h3>{t.t}</h3>
                      <p>
                        <span className="mono">{t.id}</span>·<span>opened by {t.by} {t.when}</span>
                        {one.data && (
                          <>
                            ·<span>first reply due {new Date(one.data.due).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="msgs">
                    {t.msgs.map((m, i) => (
                      <Message key={i} m={m} />
                    ))}
                  </div>
                  <div className="reply">
                    <textarea className={cx('inp', !!err && 'bad')} rows={3} placeholder={`Reply to ${t.by.split(' ')[0]}`} aria-label="Reply" value={text} onChange={(e) => setText(e.target.value)} />
                    <div className="rr">
                      <small>{err || 'Goes to the thread and by email.'}</small>
                      <button type="button" className="btn sm" disabled={busy} onClick={() => void send(true)}>
                        Reply and solve
                      </button>
                      <button type="button" className="btn sm pri" disabled={busy} onClick={() => void send(false)}>
                        Reply
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
