import { useNavigate, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { Dialog, Tag } from '@/app/ui-kit'
import { topicOf } from '@/site/pages/blog/topics'
import { day, post, say, when, type OwnPost } from '../api'
import { Actions, Failed, Skeleton, useRead } from '../bits'
import { CoverView } from './cover'
import { SiteHead } from './head'

export const stateOf = (p: Pick<OwnPost, 'state' | 'publishAt'>) => (p.state === 'live' && p.publishAt && Date.parse(p.publishAt) > Date.now() ? 'timed' : p.state)

export function StateTag({ p }: { p: Pick<OwnPost, 'state' | 'publishAt'> }) {
  const s = stateOf(p)
  if (s === 'live') return <Tag tone="ok" dot>Live</Tag>
  if (s === 'timed') return <Tag tone="blue" dot>Goes out {when(p.publishAt!)}</Tag>
  if (s === 'soon') return <Tag tone="warn" dot>Announced</Tag>
  return <Tag>Draft</Tag>
}

export function PostsPage() {
  const q = useRead<{ posts: OwnPost[]; readers: number }>('/platform/site/posts')
  const [make, setMake] = useState(false)
  const list = q.data?.posts
  const out = list?.filter((p) => stateOf(p) === 'live') ?? []
  const rest = list?.filter((p) => stateOf(p) !== 'live') ?? []
  return (
    <>
      <SiteHead
        at="Blog"
        acts={
          <button type="button" className="btn pri" onClick={() => setMake(true)}>
            New post
          </button>
        }
      >
        What people read on the public site. Write a post and see it as they will, then publish it now or at a time you choose.
      </SiteHead>
      {q.isError && !list ? <Failed q={q} /> : !list ? <Skeleton /> : !list.length ? (
        <div className="card">
          <div className="empty">Nothing here yet. Start with a title.</div>
        </div>
      ) : (
        <>
          {rest.length > 0 && <Shelf title="On the workbench" list={rest} />}
          {out.length > 0 && <Shelf title="Out" list={out} />}
        </>
      )}
      {make && <NewPost onClose={() => setMake(false)} />}
    </>
  )
}

function Shelf({ title, list }: { title: string; list: OwnPost[] }) {
  return (
    <section className="st-shelf">
      <h2>{title}</h2>
      <ul className="card">
        {list.map((p) => (
          <li key={p.id}>
            <Link className="st-post" to="/console/site/post/$id" params={{ id: p.id }}>
              <CoverView cover={p.cover} motif={p.motif} />
              <span className="tx">
                <b>{p.title}</b>
                <small>
                  {topicOf(p.topic).label}
                  {stateOf(p) === 'live' ? `, ${day(p.publishAt!)}` : p.words ? `, ${p.words.toLocaleString('en-US')} words so far` : ', nothing written yet'}
                </small>
              </span>
              {p.mailedAt && <small className="less">Mailed {day(p.mailedAt)}</small>}
              <StateTag p={p} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

function NewPost({ onClose }: { onClose: () => void }) {
  const go = useNavigate()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true)
    try {
      const { id } = await post<{ id: string }>('/platform/site/posts', { title })
      await go({ to: '/console/site/post/$id', params: { id } })
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="New post" actions={<Actions busy={busy} ok="Start writing" />} onSubmit={(v) => { if (v === 'ok') { void save(); return false } }}>
      <div className="fld">
        <label htmlFor="np-title">Title</label>
        <input id="np-title" className="inp" required maxLength={160} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
        <span className="hint">Only you see it until you publish.</span>
      </div>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
