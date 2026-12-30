// The shared thread's People and Log tabs: add someone, set who steers, change
// roles, follow someone, review; and what everyone did, in order.
import { Bones } from '@/components/boot'
import { useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { ago } from '@/lib/time'
import { thread, threadEventsQuery, threadStepsQuery, type Person, type ThreadView } from './api'
import { Avatar, ROLE } from './bar'
import './delta.css'

export function PeopleTab({ id, data, others, follow, onFollow }: { id: string; data: ThreadView; others: Person[]; follow: string | null; onFollow: (u: string | null) => void }) {
  const owner = data.me.role === 'owner'
  const [note, setNote] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['thread', id] })
  const run = (p: Promise<unknown>) =>
    p.then(refresh).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'That didn’t work'))

  return (
    <div className="dl-tab">
      {err && <p className="dl-err">{err}</p>}
      {note && <p className="dl-note">{note}</p>}
      {data.me.canJoin && (
        <button type="button" className="dl-btn primary" onClick={() => run(thread.join(id))}>
          Join this thread
        </button>
      )}
      {owner && (
        <div className="dl-settings">
          <label>
            Who can join
            <select value={data.access} onChange={(e) => run(thread.settings(id, { access: e.target.value }))}>
              <option value="invited">Only people I add</option>
              <option value="workspace">Anyone who can see this task</option>
            </select>
          </label>
          <label>
            Who steers the agent
            <select value={data.steer} onChange={(e) => run(thread.settings(id, { steer: e.target.value }))}>
              <option value="owner">Only me (others suggest)</option>
              <option value="editors">Me and editors</option>
            </select>
          </label>
          <AddPerson id={id} onAdded={(n) => {
              setNote(n)
              refresh()
            }} onError={setErr} />
        </div>
      )}
      <ul className="dl-list">
        {data.people.map((p) => (
          <li key={p.userId}>
            <Avatar p={p} size={28} />
            <span className="dl-name">
              <b>{p.name}</b>
              <small>
                {p.userId === data.me.userId ? 'You · ' : ''}
                {ROLE[p.role]}
                {p.verdict ? ` · ${p.verdict === 'approve' ? 'approved' : 'asked for changes'}` : ''}
                {p.here && p.focus?.path ? ` · in ${p.focus.path.split('/').pop()}` : ''}
              </small>
            </span>
            {p.userId !== data.me.userId && p.here && (
              <button type="button" className="dl-mini" aria-pressed={follow === p.userId} onClick={() => onFollow(follow === p.userId ? null : p.userId)}>
                {follow === p.userId ? 'Following' : 'Follow'}
              </button>
            )}
            {owner && p.role !== 'owner' && (
              <>
                <select
                  className="dl-mini"
                  aria-label={`${p.name}'s role`}
                  value={p.role === 'editor' && p.steers && data.steer !== 'editors' ? 'steer' : p.role}
                  onChange={(e) =>
                    run(
                      thread.role(id, p.userId, e.target.value as 'editor' | 'steer' | 'viewer').then((r) => {
                        if (r.note) setNote(r.note)
                      }),
                    )
                  }
                >
                  <option value="editor">Editor</option>
                  <option value="steer">Editor, steers</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button type="button" className="iconbtn" aria-label={`Remove ${p.name}`} onClick={() => run(thread.remove(id, p.userId))}>
                  <Ic.Close />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <CopyLink id={id} />
      {!owner && (data.me.role === 'editor' || data.me.role === 'viewer') && <Verdict id={id} onError={setErr} />}
      {!owner && (data.me.role === 'editor' || data.me.role === 'viewer') && (
        <button type="button" className="dl-link" onClick={() => run(thread.remove(id, data.me.userId))}>
          Leave this thread
        </button>
      )}
      <p className="dl-fine">
        {data.steer === 'owner'
          ? 'Messages from the owner steer the agent. Editors’ messages reach it as suggestions.'
          : 'Messages from the owner and editors steer the agent.'}{' '}
        Viewers read, comment and replay, and never see the task’s secrets. Steering uses the owner’s run and usage. {others.length === 0 && owner ? 'Add someone to work on this task together.' : ''}
      </p>
    </div>
  )
}

function CopyLink({ id }: { id: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="dl-btn"
      onClick={() =>
        void navigator.clipboard.writeText(`${location.origin}/chat/${id}?view=room`).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 2000)
        })
      }
    >
      {done ? <Ic.Check /> : <Ic.Link />} {done ? 'Copied' : 'Copy link for people you added'}
    </button>
  )
}

function AddPerson({ id, onAdded, onError }: { id: string; onAdded: (note: string | null) => void; onError: (e: string) => void }) {
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'editor' | 'steer' | 'viewer'>('editor')
  const found = useQuery({ queryKey: ['thread-people', id, q], queryFn: () => thread.people(id, q), enabled: q.trim().length > 0, staleTime: 30_000 })
  const add = useMutation({
    mutationFn: (userId: string) => thread.add(id, userId, role),
    onSuccess: (r) => {
      setQ('')
      onAdded(r.note)
    },
    onError: (e) => onError(e instanceof Error ? e.message : 'Could not add them'),
  })
  return (
    <div className="dl-add">
      <div className="dl-addrow">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add someone by name or email" aria-label="Add someone" />
        <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'steer' | 'viewer')} aria-label="Their role">
          <option value="editor">Editor</option>
          <option value="steer">Editor, steers</option>
          <option value="viewer">Viewer</option>
        </select>
      </div>
      {q.trim() && (
        <ul className="dl-found">
          {(found.data ?? []).map((p) => (
            <li key={p.userId}>
              <button type="button" disabled={add.isPending} onClick={() => add.mutate(p.userId)}>
                <b>{p.name}</b> <small>{p.email}</small>
              </button>
            </li>
          ))}
          {found.data?.length === 0 && <li className="dl-fine">Nobody else in this workspace matches.</li>}
        </ul>
      )}
    </div>
  )
}

function Verdict({ id, onError }: { id: string; onError: (e: string) => void }) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const give = (v: 'approve' | 'changes') =>
    thread
      .verdict(id, v, v === 'changes' ? note : undefined)
      .then(() => {
        setAsking(false)
        setNote('')
        void queryClient.invalidateQueries({ queryKey: ['thread', id] })
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : 'Could not save your verdict'))
  return (
    <div className="dl-verdictbox">
      {asking ? (
        <>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should change? The agent reads this too." rows={3} />
          <div className="dl-row">
            <button type="button" className="dl-btn" onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="dl-btn primary" disabled={!note.trim()} onClick={() => void give('changes')}>
              Request changes
            </button>
          </div>
        </>
      ) : (
        <div className="dl-row">
          <button type="button" className="dl-btn" onClick={() => setAsking(true)}>
            Request changes
          </button>
          <button type="button" className="dl-btn primary" onClick={() => void give('approve')}>
            <Ic.Check /> Approve
          </button>
        </div>
      )}
    </div>
  )
}

const SAID: Record<string, string> = {
  message: 'wrote to the agent',
  'message.withdrawn': 'took back a message',
  comment: 'commented',
  'file.edited': 'edited',
  'member.added': 'added',
  'member.joined': 'joined',
  'member.left': 'left',
  'member.removed': 'removed someone',
  settings: 'changed the thread’s settings',
  verdict: 'gave a verdict',
  'step.undone': 'undid an agent step',
}

export function LogTab({ id }: { id: string }) {
  const { data, isLoading } = useQuery(threadEventsQuery(id))
  // Steps load with the log, so undo history reads in one place.
  useQuery(threadStepsQuery(id))
  const list = useMemo(() => [...(data?.events ?? [])].reverse(), [data])
  if (isLoading) return <Bones rows={6} />
  if (!list.length) return <p className="dl-fine">Nothing yet. What people do in this thread shows here, in order.</p>
  return (
    <ul className="dl-log">
      {list.map((e) => {
        const b = e.body as Record<string, string | undefined>
        const what =
          e.kind === 'file.edited'
            ? `edited ${b.path}`
            : e.kind === 'member.added'
              ? `added ${b.name} as ${b.role}`
              : e.kind === 'verdict'
                ? b.verdict === 'approve'
                  ? 'approved'
                  : 'asked for changes'
                : (SAID[e.kind] ?? e.kind)
        return (
          <li key={e.seq}>
            <b>{e.name ?? 'Someone'}</b> {what}
            {e.kind === 'message' && b.text ? <q>{String(b.text).slice(0, 140)}</q> : null}
            {e.kind === 'message' && e.pending ? <em> · waiting for the agent</em> : null}
            <small>{ago(e.at)}</small>
          </li>
        )
      })}
    </ul>
  )
}
