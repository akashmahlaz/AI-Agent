import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Avatar, Drawer, Seg, Tag, useToast } from '@/app/ui-kit'
import { day, post, put, say, when, type Application, type Stage } from '../api'
import { Failed, Pages, Skeleton, useRead } from '../bits'
import { SiteHead } from './head'

interface Inbox { applications: Application[]; total: number; size: number; counts: Partial<Record<Stage, number>>; inbox: string | null }
const STAGES: [Stage, string][] = [['new', 'New'], ['talking', 'Talking'], ['answered', 'Answered'], ['closed', 'Closed']]
const TONE = { new: 'blue', talking: 'warn', answered: 'ok', closed: undefined } as const

export function ApplicationsPage() {
  const [stage, setStage] = useState<Stage | ''>('')
  const [page, setPage] = useState(0)
  const q = useRead<Inbox>(`/platform/site/applications?status=${stage}&page=${page}`)
  const [open, setOpen] = useState<string | null>(null)
  const [node, toast] = useToast()
  const d = q.data
  const one = d?.applications.find((a) => a.id === open) ?? null
  // The drawer keeps its words while it slides away.
  const [last, setLast] = useState<Application | null>(null)
  if (one && one !== last) setLast(one)
  const all = STAGES.reduce((n, [k]) => n + (d?.counts[k] ?? 0), 0)
  return (
    <>
      <SiteHead at="Applications">People who wrote to you from the careers page. Each is deleted after 12 months, unless they asked you to keep it.</SiteHead>
      {q.isError && !d ? <Failed q={q} /> : !d ? <Skeleton /> : all === 0 ? (
        <div className="card">
          <div className="empty">Nobody has applied yet. What they send lands here.</div>
        </div>
      ) : (
        <div className="card">
          <div className="bar">
            <Seg
              label="Show"
              value={stage}
              onChange={(s) => {
                setStage(s)
                setPage(0)
              }}
              options={[['', `All ${all}`] as const, ...STAGES.map(([k, l]) => [k, d.counts[k] ? `${l} ${d.counts[k]}` : l] as const)]}
            />
          </div>
          {d.applications.map((a) => (
            <button key={a.id} type="button" className="row st-app" onClick={() => setOpen(a.id)}>
              <Avatar name={a.name} />
              <span className="rl">
                <b>{a.name}</b>
                <small>{a.job}</small>
              </span>
              <span className="note">{a.note}</span>
              <small className="muted">{day(a.at)}</small>
              <Tag tone={TONE[a.status]}>{STAGES.find(([k]) => k === a.status)?.[1]}</Tag>
            </button>
          ))}
          {!d.applications.length && <div className="empty">None here.</div>}
          <Pages page={page} size={d.size} total={d.total} onPage={setPage} />
        </div>
      )}
      <Drawer variant="overlay" open={!!one} onClose={() => setOpen(null)} label="Application" className="st-drawer">
        {last && <Read key={last.id} a={last} inbox={d?.inbox ?? null} toast={toast} onClose={() => setOpen(null)} />}
      </Drawer>
      {node}
    </>
  )
}

function Read({ a, inbox, toast, onClose }: { a: Application; inbox: string | null; toast: (t: string) => void; onClose: () => void }) {
  const qc = useQueryClient()
  const first = a.name.split(' ')[0]
  const [text, setText] = useState(`Hi ${first},\n\n`)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const act = async (go: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      await go()
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast(done)
    } catch (e) {
      setErr(say(e))
    } finally {
      setBusy(false)
    }
  }
  const at = `/platform/site/applications/${a.id}`
  const send = (close: boolean) => act(() => post(`${at}/answer`, { text, close }), `Sent to ${first}`)
  const ready = text.trim().length > `Hi ${first},`.length + 5
  return (
    <>
      <div className="hd">
        <Avatar name={a.name} size="lg" />
        <span>
          <b>{a.name}</b>
          <small>{a.job}</small>
        </span>
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="in">
        <dl>
          <div>
            <dt>Email</dt>
            <dd>
              <a href={`mailto:${a.email}`}>{a.email}</a>
            </dd>
          </div>
          {a.link && (
            <div>
              <dt>Their work</dt>
              <dd>
                <a href={a.link} target="_blank" rel="noopener noreferrer nofollow">
                  {a.link.replace(/^https?:\/\//, '')}
                </a>
              </dd>
            </div>
          )}
          <div>
            <dt>Sent</dt>
            <dd>
              {when(a.at)}
              {a.keep && '. Asked you to keep it longer than 12 months.'}
            </dd>
          </div>
        </dl>
        <p className="say">{a.note}</p>
        <div className="fld">
          <span className="lb">Where it stands</span>
          <Seg label="Where it stands" value={a.status} onChange={(s) => void act(() => put(at, { status: s }), 'Saved')} options={STAGES} />
        </div>
        {a.answer && (
          <div className="was">
            <small>
              Answered {when(a.answeredAt!)}
              {a.answeredBy && ` by ${a.answeredBy}`}
            </small>
            <p>{a.answer}</p>
          </div>
        )}
        <div className="fld">
          <label htmlFor="ap-text">{a.answer ? 'Write again' : 'Answer'}</label>
          <textarea id="ap-text" className="inp" rows={7} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="hint">{inbox ? `We mail it to ${first}. Their reply goes to ${inbox}.` : `We mail it to ${first}. They can’t reply to it until LOVECODE_INBOX_HIRING is set on the server, so tell them where to write.`}</span>
        </div>
        {err && <div className="errbox" role="alert">{err}</div>}
      </div>
      <div className="ft">
        <button type="button" className="btn" disabled={busy || !ready} onClick={() => void send(true)}>
          Send and close
        </button>
        <button type="button" className="btn pri" disabled={busy || !ready} onClick={() => void send(false)}>
          {busy && <span className="spin" />}
          Send answer
        </button>
      </div>
    </>
  )
}
