// The thread's people in the top bar: who is here (full colour) and who
// visited (dimmed), verdict badges, and a panel to share the thread, set
// who steers, change roles, follow someone, review, and read the log.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { queryClient } from '@/lib/query'
import { ago } from '@/lib/time'
import { useMenu } from '../use-menu'
import { thread, threadCommentsQuery, threadEventsQuery, threadStepsQuery, type Person, type ThreadView } from './api'
import { useThread } from './use-thread'
import { CommentsPanel } from './comments'
import { StepsList } from './steps'
import './delta.css'

const initials = (name: string) =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'

const ROLE: Record<string, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer', reader: 'Can read' }

function Avatar({ p, size = 26 }: { p: Person; size?: number }) {
  const visited = !p.here && p.lastSeen && Date.now() - Date.parse(p.lastSeen) < 86_400_000
  return (
    <span
      className={'dl-av' + (p.here ? ' here' : visited ? ' seen' : ' away')}
      style={{ width: size, height: size }}
      title={`${p.name} · ${ROLE[p.role]}${p.here ? ' · here now' : p.lastSeen ? ` · last here ${ago(p.lastSeen)} ago` : ''}`}
    >
      {initials(p.name)}
      {p.verdict && <i className={'dl-verdict ' + p.verdict}>{p.verdict === 'approve' ? <Ic.Check /> : '!'}</i>}
    </span>
  )
}

export function ThreadBar({ id, onFollow, onRoom }: { id: string; onFollow?: (path: string, line?: number) => void; onRoom?: () => void }) {
  const q = useThread(id)
  const comments = useQuery(threadCommentsQuery(id))
  const menu = useMenu()
  const [tab, setTab] = useState<'people' | 'comments' | 'steps' | 'log'>('people')
  const [follow, setFollow] = useState<string | null>(null)
  const data = q.data
  const open = (comments.data ?? []).filter((c) => !c.parentId && c.state === 'open').length

  // Follow: open what the followed person looks at.
  const followed = data?.people.find((p) => p.userId === follow)
  const where = followed?.focus?.path ? `${followed.focus.path}:${followed.focus.line ?? ''}` : ''
  useEffect(() => {
    if (followed?.focus?.path) onFollow?.(followed.focus.path, followed.focus.line)
    // Runs when the place changes, not on every reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where])

  if (!data) return null
  const others = data.people.filter((p) => p.userId !== data.me.userId)
  const shown = data.people.slice(0, 5)
  return (
    <div className="dl-bar" ref={menu.ref} onKeyDown={menu.onKeyDown}>
      <button type="button" className="dl-people" aria-label="People in this thread" aria-expanded={menu.open} onClick={() => menu.setOpen((o) => !o)}>
        {shown.map((p) => (
          <Avatar key={p.userId} p={p} />
        ))}
        {data.people.length > shown.length && <span className="dl-more">+{data.people.length - shown.length}</span>}
        {data.people.length === 1 && <Ic.People />}
        {open > 0 && (
          <span className="dl-count" title={`${open} open comment${open === 1 ? '' : 's'}`}>
            <Ic.Bubble />
            {open}
          </span>
        )}
      </button>
      {onRoom && (
        <button type="button" className="dl-mini dl-room" onClick={onRoom} title="Open the shared thread: who is here, the file live, replay">
          <span className="dl-livedot" />
          <span className="dl-roomname">Shared thread</span>
        </button>
      )}
      {follow && followed && (
        <button type="button" className="dl-following" onClick={() => setFollow(null)} title="Stop following">
          Following {followed.name.split(' ')[0]} <Ic.Close />
        </button>
      )}
      {menu.open && (
        <div className="dl-pop" role="dialog" aria-label="Shared thread">
          <div className="dl-tabs" role="tablist">
            {(['people', 'comments', 'steps', 'log'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                {t === 'people' ? 'People' : t === 'comments' ? `Comments${open ? ` ${open}` : ''}` : t === 'steps' ? 'Steps' : 'Log'}
              </button>
            ))}
          </div>
          {tab === 'people' && <PeopleTab id={id} data={data} others={others} follow={follow} onFollow={setFollow} />}
          {tab === 'comments' && <CommentsPanel id={id} onOpen={(path, line) => onFollow?.(path, line)} />}
          {tab === 'steps' && <StepsList id={id} canUndo={data.me.canEdit} running={data.running} />}
          {tab === 'log' && <LogTab id={id} />}
        </div>
      )}
    </div>
  )
}

function PeopleTab({ id, data, others, follow, onFollow }: { id: string; data: ThreadView; others: Person[]; follow: string | null; onFollow: (u: string | null) => void }) {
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
                  value={p.role}
                  onChange={(e) =>
                    run(
                      thread.role(id, p.userId, e.target.value as 'editor' | 'viewer').then((r) => {
                        if (r.note) setNote(r.note)
                      }),
                    )
                  }
                >
                  <option value="editor">Editor</option>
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
        Steering uses the owner’s run and usage. {others.length === 0 && owner ? 'Add someone to work on this task together.' : ''}
      </p>
    </div>
  )
}

function AddPerson({ id, onAdded, onError }: { id: string; onAdded: (note: string | null) => void; onError: (e: string) => void }) {
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'editor' | 'viewer'>('editor')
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
        <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'viewer')} aria-label="Their role">
          <option value="editor">Editor</option>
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

function LogTab({ id }: { id: string }) {
  const { data, isLoading } = useQuery(threadEventsQuery(id))
  // Steps load with the log, so undo history reads in one place.
  useQuery(threadStepsQuery(id))
  const list = useMemo(() => [...(data?.events ?? [])].reverse(), [data])
  if (isLoading) return <p className="dl-fine">Loading…</p>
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
