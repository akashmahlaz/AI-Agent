// The shared thread room (design: delta.html in the design site). Three
// columns: the thread (people's and agents' messages, steps, suggestions
// that wait for the owner, a card when two asks disagree, what waits for
// the agent's next step, the composer), the file (each line coloured by who
// wrote it, hover for why, comments pinned to lines, the agent's caret as it
// writes, teammates' cursors, a replay slider over the steps), and a rail
// (who can do what, steps to undo or bring back, credit on the pull request).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { api } from '@/lib/api'
import { listen } from '@/lib/live'
import { queryClient } from '@/lib/query'
import { providersQuery, type ConversationDetail, type Message } from '@/lib/queries'
import { createRun, respondRun } from '@/lib/stream'
import { ago } from '@/lib/time'
import { parsed } from '../reply'
import { TEAM, agentOfKey } from '../team'
import { ReviewLink } from '../review-link'
import {
  blameQuery,
  creditsQuery,
  thread,
  threadCommentsQuery,
  threadEventsQuery,
  threadStepsQuery,
  type BlameLine,
  type BlameStep,
  type Person,
  type ThreadComment,
  type ThreadEvent,
  type ThreadStep,
  type ThreadView,
} from './api'
import { Chain, LineThread } from './comments'
import { focusNow, useThread } from './use-thread'
import { colourLines, langOf, type Span } from './highlight'
import './room.css'

// ── Colours: one per person, one per agent ─────────────────────────────

const PEOPLE = ['#ff7a4d', '#8b5cf6', '#0ea5a4', '#3b6cff', '#e2477a', '#2d8a52', '#e8813b', '#6366f1']
const TONE: Record<string, string> = { p1: '#e8813b', p2: '#3b6cff', p3: '#e2477a', p4: '#2d8a52' }

function useColours(people: Person[] | undefined) {
  return useMemo(() => {
    const m = new Map<string, string>()
    ;(people ?? []).forEach((p, i) => m.set(p.userId, PEOPLE[i % PEOPLE.length]!))
    return (userId: string | null | undefined) => (userId && m.get(userId)) || '#8c8d96'
  }, [people])
}

const initials = (name: string | null | undefined) =>
  (name ?? '?')
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?'

const first = (name: string | null | undefined) => (name ?? 'Someone').split(' ')[0]!

function Av({ name, colour, size = 26 }: { name: string | null | undefined; colour: string; size?: number }) {
  return (
    <span className="dr-av" style={{ background: colour, width: size, height: size, fontSize: size < 24 ? 8.5 : 10 }}>
      {initials(name)}
    </span>
  )
}

function AgentAv({ agentKey, size = 26 }: { agentKey: string; size?: number }) {
  const a = agentOfKey(agentKey)
  return (
    <span className={'dr-av ag ' + a.tone} style={{ width: size, height: size, fontSize: size < 24 ? 9 : 10.5 }}>
      {a.name[0]}
    </span>
  )
}

const ROLE_LINE: Record<string, string> = {
  owner: 'Started it · steers',
  editor: 'Editor · suggests',
  viewer: 'Viewer · reads and comments, no secrets',
  reader: 'Can read',
}

/** A file an agent is writing now, as it streams in. */
interface Typing {
  id: string
  agent: string
  tool: 'write_file' | 'apply_patch'
  path: string | null
  text: string
  at: number
}

// ── The room ───────────────────────────────────────────────────────────

export function Room({ conversation, onBack }: { conversation: ConversationDetail; onBack: () => void }) {
  const id = conversation._id
  const { data: th } = useThread(id)
  const colour = useColours(th?.people)
  const [live, setLive] = useState(true)
  const [upto, setUpto] = useState<number | null>(null)
  const [invite, setInvite] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [jump, setJump] = useState<{ step: string; n: number } | null>(null)
  const say = (t: string) => {
    setToast(t)
    setTimeout(() => setToast(null), 2600)
  }

  // While an agent works, the transcript and the team's question refresh.
  const team = useQuery({
    queryKey: ['team', id],
    queryFn: () => api<{ state: string; question: { id: string; runId: string; agent: string | null; question: string; options: string[] } | null }>(`/agent/conversations/${id}/team`),
    refetchInterval: th?.running ? 3000 : false,
  })
  const teamAt = team.dataUpdatedAt
  useEffect(() => {
    if (th?.running) void queryClient.invalidateQueries({ queryKey: ['conversation', id] })
  }, [teamAt, th?.running, id])

  const steps = useQuery(threadStepsQuery(id))

  // The agent's caret: what it writes arrives as it writes it.
  const [typing, setTyping] = useState<Typing | null>(null)
  const ws = th?.workspaceId
  useEffect(() => {
    if (!ws) return
    return listen(ws, (e) => {
      const d = e.data as Record<string, unknown> | undefined
      if (!d || d.task !== id) return
      if (e.type === 'thread.typing') {
        const call = String(d.id)
        const from = Number(d.from ?? 0)
        const chunk = String(d.chunk ?? '')
        setTyping((t) => {
          const base = t && t.id === call ? t.text : ''
          if (from > base.length) return t
          return {
            id: call,
            agent: typeof d.agent === 'string' ? d.agent : 'C',
            tool: d.tool === 'apply_patch' ? 'apply_patch' : 'write_file',
            path: typeof d.path === 'string' ? d.path : (t?.id === call ? t.path : null),
            text: base.slice(0, from) + chunk,
            at: Date.now(),
          }
        })
      }
      // The step landed: the file shows what was saved.
      if (e.type === 'thread.step') setTyping(null)
    })
  }, [ws, id])
  useEffect(() => {
    if (!typing) return
    const t = setTimeout(() => setTyping(null), 30_000)
    return () => clearTimeout(t)
  }, [typing])

  const busyAgent = useMemo(() => {
    if (!th?.running) return null
    return conversation.messages.findLast((m) => m.role === 'assistant' && m.agentKey)?.agentKey ?? 'C'
  }, [th?.running, conversation.messages])

  if (!th) return <div className="dr-room dr-loading">Opening the thread…</div>
  const state = team.data?.question ? 'waiting for you' : th.running ? `the ${agentOfKey(busyAgent ?? 'C').name} is ${busyAgent === 'T' ? 'testing' : busyAgent === 'R' ? 'reviewing' : busyAgent === 'P' ? 'planning' : 'writing'}` : (conversation.taskState ?? 'idle').replace(/_/g, ' ')

  return (
    <div className="dr-room">
      <header className="dr-top">
        <button type="button" className="dr-back" onClick={onBack} title="Back to the task">
          <Ic.ChevR className="dr-flip" />
          <span className="mark" />
        </button>
        <div className="dr-crumb">
          <b>{conversation.title}</b>
          <small>
            {conversation.repo && <span>{conversation.repo}</span>}
            {conversation.workBranch && <span className="mono">{conversation.workBranch}</span>}
            <span>· {state}</span>
          </small>
        </div>
        <span className="dr-sp" />
        <Here th={th} colour={colour} busyAgent={busyAgent} />
        <button type="button" className="dr-btn" onClick={() => setInvite(true)} disabled={th.me.role !== 'owner'} title={th.me.role === 'owner' ? undefined : 'Only the owner invites'}>
          <Ic.Plus /> Invite
        </button>
        <div className="dr-seg" role="group" aria-label="View">
          <button type="button" aria-pressed={live} onClick={() => {
              setLive(true)
              setUpto(null)
            }}>
            <span className="dr-live" />
            Live
          </button>
          <button type="button" aria-pressed={!live} onClick={() => {
              setLive(false)
              setUpto(0)
            }}>
            <Ic.Retry /> Replay
          </button>
        </div>
        {conversation.repo && (
          <ReviewLink id={id} className="dr-btn pri">
            Open pull request
          </ReviewLink>
        )}
      </header>

      <div className="dr-body">
        <Feed
          conversation={conversation}
          th={th}
          colour={colour}
          steps={steps.data ?? []}
          question={team.data?.question ?? null}
          jump={jump}
          busyAgent={busyAgent}
          onToast={say}
        />
        <Editor
          id={id}
          th={th}
          colour={colour}
          steps={steps.data ?? []}
          live={live}
          upto={upto}
          busyAgent={busyAgent}
          typing={th.running ? typing : null}
          onReplay={(k) => {
            setLive(false)
            setUpto(k)
          }}
          onLive={() => {
            setLive(true)
            setUpto(null)
          }}
          onJump={(step) => setJump((j) => ({ step, n: (j?.n ?? 0) + 1 }))}
          onToast={say}
        />
        <Rail id={id} th={th} colour={colour} steps={steps.data ?? []} onToast={say} />
      </div>
      {invite && <Invite id={id} onClose={() => setInvite(false)} onToast={say} />}
      {toast && <div className="dr-toast">{toast}</div>}
    </div>
  )
}

// ── Who is here ────────────────────────────────────────────────────────

function Here({ th, colour, busyAgent }: { th: ThreadView; colour: (u: string | null | undefined) => string; busyAgent: string | null }) {
  return (
    <div className="dr-here" aria-label="Here now">
      <small>Here</small>
      {th.people.map((p) => {
        const visited = !p.here && p.lastSeen && Date.now() - Date.parse(p.lastSeen) < 86_400_000
        const where = p.focus?.path ? ` · looking at ${p.focus.path.split('/').pop()}${p.focus.line ? ` line ${p.focus.line}` : ''}` : ''
        const away = !p.here && p.lastSeen ? ` · away for ${ago(p.lastSeen)}` : ''
        return (
          <span key={p.userId} className={'dr-face' + (p.here ? '' : visited ? ' seen' : ' away')} style={{ background: colour(p.userId) }}>
            {initials(p.name)}
            <span className="st" style={p.here ? undefined : { background: 'var(--faint)' }} />
            {p.verdict && <i className={'dr-verdict ' + p.verdict}>{p.verdict === 'approve' ? <Ic.Check /> : '!'}</i>}
            <span className="tip">
              {p.name} · {p.role === 'owner' ? 'started this task · steers' : p.role === 'editor' ? (p.steers ? 'editor · steers' : 'editor') : 'viewer'}
              {p.here ? where : away}
            </span>
          </span>
        )
      })}
      {TEAM.map((a, i) => (
        <span key={a.role} className={'dr-face ag ' + a.tone} style={i === 0 ? { marginLeft: 4 } : undefined}>
          {a.letter}
          {busyAgent === a.letter && <span className="st busy" />}
          <span className="tip">
            {a.name} · {busyAgent === a.letter ? 'working now' : th.running ? 'waiting' : 'idle'}
          </span>
        </span>
      ))}
    </div>
  )
}

// ── The thread ─────────────────────────────────────────────────────────

type Item =
  | { key: string; at: number; kind: 'person'; userId: string | null; name: string | null; role?: string; text: string }
  | { key: string; at: number; kind: 'agent'; agent: string; text: string; step?: string }
  | { key: string; at: number; kind: 'step'; step: ThreadStep; index: number }
  | { key: string; at: number; kind: 'ev'; html: React.ReactNode }

const messageText = (m: Message) =>
  parsed(m)
    .blocks.map((b) => (b.kind === 'text' ? b.text : ''))
    .filter(Boolean)
    .join('\n\n')
    .trim()

function Feed(props: {
  conversation: ConversationDetail
  th: ThreadView
  colour: (u: string | null | undefined) => string
  steps: ThreadStep[]
  question: { id: string; runId: string; agent: string | null; question: string; options: string[] } | null
  jump: { step: string; n: number } | null
  busyAgent: string | null
  onToast: (t: string) => void
}) {
  const { conversation, th, colour, steps, question, jump, busyAgent, onToast } = props
  const id = conversation._id
  const events = useQuery(threadEventsQuery(id))
  const feed = useRef<HTMLDivElement>(null)
  const owner = th.people.find((p) => p.role === 'owner')
  const roleOf = (u: string | null) => th.people.find((p) => p.userId === u)?.role

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []
    for (const m of conversation.messages) {
      const at = Date.parse(m.createdAt)
      const part = m.parts?.[0]
      if (m.role === 'user') {
        if (part && part.type === 'thread') {
          const list = Array.isArray(part.items) ? (part.items as { from?: string }[]) : []
          const names = [...new Set(list.map((i) => i.from ?? 'a teammate'))]
          const notes = Array.isArray(part.comments) ? part.comments.length : 0
          const what = [list.length ? `${list.length} message${list.length === 1 ? '' : 's'} from ${names.join(', ')}` : '', notes ? `${notes} comment${notes === 1 ? '' : 's'}` : '']
            .filter(Boolean)
            .join(' and ')
          out.push({ key: m._id, at, kind: 'ev', html: <>The agent read {what} after its step</> })
        } else out.push({ key: m._id, at, kind: 'person', userId: owner?.userId ?? null, name: owner?.name ?? null, role: 'started it', text: m.content })
      } else if (m.role === 'assistant') {
        const text = messageText(m)
        if (text) out.push({ key: m._id, at, kind: 'agent', agent: m.agentKey ?? 'C', text })
      }
    }
    const chron = [...steps].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    chron.forEach((s, i) => out.push({ key: 'step:' + s.id, at: Date.parse(s.at) + 1, kind: 'step', step: s, index: i + 1 }))
    for (const e of events.data?.events ?? []) {
      const ev = eventItem(e, roleOf(e.userId))
      if (ev) out.push({ ...ev, key: 'e:' + e.seq, at: Date.parse(e.at) })
    }
    return out.sort((a, b) => a.at - b.at)
    // roleOf reads th.people, which the memo lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.messages, steps, events.data, th.people, owner])

  // New items keep the feed at the bottom unless the reader scrolled up.
  const stick = useRef(true)
  useEffect(() => {
    const el = feed.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items.length, th.suggestions.length, question?.id])

  // "Show in the thread" from a line: scroll to the step and light it up.
  useEffect(() => {
    if (!jump) return
    const el = feed.current?.querySelector<HTMLElement>(`[data-step="${jump.step}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('hl')
    const t = setTimeout(() => el.classList.remove('hl'), 1800)
    return () => clearTimeout(t)
  }, [jump])

  return (
    <section className="dr-thread" aria-label="Thread">
      <div
        className="dr-feed"
        ref={feed}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        {items.map((it) =>
          it.kind === 'person' ? (
            <div key={it.key} className="dr-msg">
              <Av name={it.name} colour={colour(it.userId)} />
              <div className="b">
                <div className="h">
                  <b>{it.name ?? 'Someone'}</b>
                  {it.role && <span className="dr-role">{it.role}</span>}
                  <span>{time(it.at)}</span>
                </div>
                <p>{it.text}</p>
              </div>
            </div>
          ) : it.kind === 'agent' ? (
            <div key={it.key} className="dr-msg">
              <AgentAv agentKey={it.agent} />
              <div className="b">
                <div className="h">
                  <b>{agentOfKey(it.agent).name}</b>
                  <span>{time(it.at)}</span>
                </div>
                <p>{it.text.length > 600 ? it.text.slice(0, 600) + '…' : it.text}</p>
              </div>
            </div>
          ) : it.kind === 'step' ? (
            <StepRow key={it.key} step={it.step} index={it.index} />
          ) : (
            <div key={it.key} className="dr-ev">
              {it.html}
              <span className="line" />
            </div>
          ),
        )}
        {busyAgent && (
          <div className="dr-msg">
            <AgentAv agentKey={busyAgent} />
            <div className="b">
              <div className="h">
                <b>{agentOfKey(busyAgent).name}</b>
                <span>now</span>
              </div>
              <p className="dr-shimmer">Working on the next step</p>
            </div>
          </div>
        )}
        {th.suggestions.map((s) => (
          <Suggestion key={s.seq} id={id} s={s} th={th} colour={colour} onToast={onToast} />
        ))}
        {question && <Clash id={id} q={question} />}
      </div>
      {th.queued.length > 0 && (
        <div className="dr-waiting">
          <div className="lab">
            <span className="spin" />
            {th.running ? `Waiting for the ${agentOfKey(busyAgent ?? 'C').name}'s next step` : 'Waiting for the next run'}
          </div>
          {th.queued.map((q) => (
            <div key={q.seq} className="dr-wq">
              <Av name={q.name} colour={colour(q.userId)} size={20} />
              <p>
                <b>{first(q.name)}</b> {q.text}
              </p>
              <small>{th.running ? 'after this step' : 'next run'}</small>
              {(q.userId === th.me.userId || th.me.role === 'owner') && (
                <button
                  type="button"
                  className="dr-btn sm"
                  onClick={() =>
                    void thread
                      .withdraw(id, q.seq)
                      .then(() => {
                        onToast('Taken back before the agent read it')
                        return queryClient.invalidateQueries({ queryKey: ['thread', id] })
                      })
                      .catch((e: unknown) => onToast(e instanceof Error ? e.message : 'Could not take it back'))
                  }
                >
                  Take back
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <Composer conversation={conversation} th={th} />
    </section>
  )
}

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function eventItem(e: ThreadEvent, role: string | undefined): Omit<Extract<Item, { kind: 'ev' }>, 'key' | 'at'> | Omit<Extract<Item, { kind: 'person' }>, 'key' | 'at'> | null {
  const b = e.body as Record<string, unknown>
  const who = <b>{e.name ?? 'Someone'}</b>
  switch (e.kind) {
    case 'message':
    case 'suggestion.taken':
    case 'suggestion.dismissed': {
      if (e.kind === 'message') {
        // The owner's or a teammate's words to the agent.
        const approved = b.approvedBy ? ' · let steer' : ''
        return { kind: 'person', userId: e.userId, name: e.name, role: (b.owner ? 'started it' : (role ?? 'teammate')) + approved, text: String(b.text ?? '') }
      }
      if (e.kind === 'suggestion.dismissed') return { kind: 'ev', html: <>{who} dismissed a suggestion{b.reason ? `: ${String(b.reason)}` : ''}</> }
      return { kind: 'ev', html: <>{who}’s suggestion was let steer</> }
    }
    case 'file.edited':
      return { kind: 'ev', html: <>{who} edited {String(b.path)} by hand · the agent reads it again</> }
    case 'member.added':
      return { kind: 'ev', html: <>{who} invited {String(b.name)} as {b.steers ? 'an editor who steers' : String(b.role)}</> }
    case 'member.joined':
      return { kind: 'ev', html: <>{who} joined</> }
    case 'member.left':
      return { kind: 'ev', html: <>{who} left</> }
    case 'verdict':
      return { kind: 'ev', html: <>{who} {b.verdict === 'approve' ? 'approved' : 'asked for changes'}</> }
    case 'step.undone':
      return { kind: 'ev', html: <>{who} undid a step · later edits kept</> }
    case 'step.redone':
      return { kind: 'ev', html: <>{who} brought a step back</> }
    case 'settings':
      return { kind: 'ev', html: <>{who} changed who can join and steer</> }
    default:
      return null
  }
}

function StepRow({ step, index }: { step: ThreadStep; index: number }) {
  const said = (step.note ?? '').split(/(?<=[.!?])\s/)[0] ?? ''
  return (
    <div className={'dr-steprow' + (step.undoneAt ? ' undone' : '')} data-step={step.id}>
      <AgentAv agentKey={step.agent ?? 'C'} size={18} />
      <span>
        <b>Step {index}</b> · {said || `${step.agentName ?? 'The agent'} changed ${step.files.length} file${step.files.length === 1 ? '' : 's'}`}
      </span>
      <span className="mono">{step.files.length} file{step.files.length === 1 ? '' : 's'}</span>
    </div>
  )
}

function Suggestion({ id, s, th, colour, onToast }: { id: string; s: ThreadView['suggestions'][number]; th: ThreadView; colour: (u: string | null | undefined) => string; onToast: (t: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(s.text)
  const owner = th.me.role === 'owner'
  const ownerName = first(th.people.find((p) => p.role === 'owner')?.name)
  const act = (action: 'steer' | 'dismiss', t?: string) =>
    void thread
      .suggestion(id, s.seq, action, t)
      .then(() => {
        onToast(action === 'steer' ? 'It reaches the agent after its current step' : `Dismissed · ${first(s.name)} can see why`)
        void queryClient.invalidateQueries({ queryKey: ['thread', id] })
        void queryClient.invalidateQueries({ queryKey: ['thread-events', id] })
      })
      .catch((e: unknown) => onToast(e instanceof Error ? e.message : 'That didn’t work'))
  return (
    <div className="dr-card sugg">
      <div className="k">
        <i style={{ background: colour(s.userId) }} />
        {first(s.name)} suggests · waits for {owner ? 'you' : ownerName}
      </div>
      {editing ? <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} /> : <p>{s.text}</p>}
      {owner && (
        <div className="r">
          {editing ? (
            <>
              <button type="button" className="dr-btn sm pri" disabled={!text.trim()} onClick={() => act('steer', text)}>
                Send to the agent
              </button>
              <button type="button" className="dr-btn sm" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" className="dr-btn sm pri" onClick={() => act('steer')}>
                Let it steer
              </button>
              <button type="button" className="dr-btn sm" onClick={() => setEditing(true)}>
                Edit, then send
              </button>
              <button type="button" className="dr-btn sm" onClick={() => act('dismiss')}>
                Dismiss
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** A question the agent put to the owner, such as two asks that disagree. */
function Clash({ id, q }: { id: string; q: { id: string; runId: string; agent: string | null; question: string; options: string[] } }) {
  const [busy, setBusy] = useState(false)
  const answer = (a: string) => {
    setBusy(true)
    void respondRun(q.runId, a, q.id)
      .then(() => Promise.all([queryClient.invalidateQueries({ queryKey: ['team', id] }), queryClient.invalidateQueries({ queryKey: ['conversation', id] })]))
      .finally(() => setBusy(false))
  }
  return (
    <div className="dr-card clash">
      <div className="k">
        <i style={{ background: '#f5b25a' }} />
        {q.agent ? agentOfKey(q.agent).name : 'The agent'} asks · you decide, the agent waits
      </div>
      <p>{q.question}</p>
      {q.options.length > 0 && (
        <div className="r">
          {q.options.map((o, i) => (
            <button key={o} type="button" className={'dr-btn sm' + (i === 0 ? ' pri' : '')} disabled={busy} onClick={() => answer(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Composer({ conversation, th }: { conversation: ConversationDetail; th: ThreadView }) {
  const id = conversation._id
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const saved = useRef('')
  const { data: providers } = useQuery(providersQuery)
  const me = th.me
  const owner = me.role === 'owner'
  const typing = th.drafts.filter((d) => d.userId !== me.userId)

  // The draft others see as "is typing".
  useEffect(() => {
    if (!me.canSend) return
    const body = text.trim()
    if (body === saved.current) return
    const t = setTimeout(() => {
      saved.current = body
      void thread.draft(id, body).catch(() => undefined)
    }, 500)
    return () => clearTimeout(t)
  }, [text, id, me.canSend])

  const send = async () => {
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    setErr(null)
    try {
      if (owner && !th.running) {
        // Nobody works: the owner's message starts the next run, and
        // everyone's waiting drafts go with it.
        if (typing.length) await thread.send(id, null, true)
        await createRun({ prompt: body, conversation_id: id, model: providers?.defaultModel || undefined })
        void queryClient.invalidateQueries({ queryKey: ['conversation', id] })
      } else {
        await thread.send(id, body, true)
      }
      setText('')
      saved.current = ''
      void queryClient.invalidateQueries({ queryKey: ['thread', id] })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send')
    } finally {
      setBusy(false)
    }
  }

  if (!me.canSend) {
    return (
      <div className="dr-dock">
        {me.canJoin ? (
          <button type="button" className="dr-btn pri" onClick={() => void thread.join(id).then(() => queryClient.invalidateQueries({ queryKey: ['thread', id] }))}>
            Join this thread
          </button>
        ) : null}
        <p className="dr-hint">You can read, comment on any line and replay the steps.</p>
      </div>
    )
  }
  const ownerName = first(th.people.find((p) => p.role === 'owner')?.name)
  return (
    <div className="dr-dock">
      <form
        className="dr-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
          placeholder={th.running ? 'Message the team. It reaches the agent after this step, without stopping it.' : owner ? 'Message the team to start the next step' : 'Message the team'}
          aria-label="Message the team"
        />
        <div className="crow">
          {typing.length > 0 && (
            <span className="dr-typing">
              <i>
                <b />
                <b />
                <b />
              </i>
              {typing.map((d) => first(d.name)).join(', ')} {typing.length === 1 ? 'is' : 'are'} typing
            </span>
          )}
          <button className="dr-send" aria-label="Send" disabled={busy || !text.trim()}>
            {busy ? <span className="spin" /> : <Ic.Send />}
          </button>
        </div>
      </form>
      {err && <p className="dr-err">{err}</p>}
      <p className="dr-hint">
        {owner
          ? 'You started this task, so your messages steer. Teammates’ messages wait for you.'
          : me.steers
            ? 'Your messages steer, like the owner’s.'
            : `Your messages wait for ${ownerName} to let them steer.`}
      </p>
    </div>
  )
}

// ── The file ───────────────────────────────────────────────────────────

function Editor(props: {
  id: string
  th: ThreadView
  colour: (u: string | null | undefined) => string
  steps: ThreadStep[]
  live: boolean
  upto: number | null
  busyAgent: string | null
  typing: Typing | null
  onReplay: (k: number) => void
  onLive: () => void
  onJump: (stepId: string) => void
  onToast: (t: string) => void
}) {
  const { id, th, colour, steps, live, upto, busyAgent, typing, onReplay, onLive, onJump, onToast } = props
  // Files the agents changed, the latest first; the one being written leads.
  const files = useMemo(() => {
    const seen: string[] = typing?.path ? [typing.path] : []
    for (const s of [...steps].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) for (const f of s.files) if (!seen.includes(f)) seen.push(f)
    return seen
  }, [steps, typing?.path])
  // A tab the reader picked stays; otherwise the view follows the agent.
  const [path, setPath] = useState<string | null>(null)
  const current = path && files.includes(path) ? path : live && typing?.path ? typing.path : (files[0] ?? null)
  const streaming = live && typing && typing.path === current ? typing : null
  const lastReal = useRef(0)
  if (streaming) lastReal.current = Date.now()
  const blame = useQuery({ ...blameQuery(id, current ?? '', live ? null : upto), enabled: !!current, placeholderData: (prev) => prev })
  const comments = useQuery(threadCommentsQuery(id))
  const code = useRef<HTMLDivElement>(null)
  const [why, setWhy] = useState<{ i: number; x: number; y: number } | null>(null)
  const [pin, setPin] = useState<{ line: number; y: number; outdated?: ThreadComment } | null>(null)

  // Where this page looks, for teammates' Follow.
  useEffect(() => {
    focusNow.current = current ? { path: current, line: pin?.line } : null
  }, [current, pin?.line])

  // The agent's caret: lines its newest step just wrote type themselves in.
  const saved = blame.data?.lines ?? []
  // While write_file streams, the file shows the new text as it comes; each
  // line the agent kept keeps its author, the rest are the agent's.
  const lines = useMemo<BlameLine[]>(() => {
    if (!streaming || streaming.tool !== 'write_file') return saved
    const now = streaming.text.split('\n')
    return now.map((t, i) => (saved[i]?.t === t ? saved[i]! : { t, step: 0 }))
  }, [streaming, saved])
  const later = streaming?.tool === 'write_file' ? saved.slice(lines.length) : []
  const lang = current ? langOf(current) : 'plaintext'
  const coloured = useMemo<Span[][]>(() => colourLines(lines.map((l) => l.t).join('\n'), lang), [lines, lang])
  const fileSteps = blame.data?.steps ?? []
  const newest = Math.max(0, ...lines.map((l) => l.step ?? 0))
  const seenNewest = useRef<{ path: string | null; step: number }>({ path: null, step: 0 })
  const [typed, setTyped] = useState<{ step: number; chars: number } | null>(null)
  useEffect(() => {
    const was = seenNewest.current
    seenNewest.current = { path: current, step: newest }
    if (!live || was.path !== current || newest <= was.step || was.step === 0 || Date.now() - lastReal.current < 60_000) return
    const total = lines.filter((l) => l.step === newest).reduce((n, l) => n + l.t.length, 0)
    let chars = 0
    setTyped({ step: newest, chars: 0 })
    const t = setInterval(() => {
      chars += 6
      if (chars >= total) {
        clearInterval(t)
        setTyped(null)
      } else setTyped({ step: newest, chars })
    }, 30)
    return () => clearInterval(t)
    // Starts when a new step lands in the open file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest, current, live])

  // How much of each fresh line shows while the caret types.
  const shown = useMemo(() => {
    if (!typed) return null
    const m = new Map<number, number>()
    let left = typed.chars
    lines.forEach((l, i) => {
      if (l.step !== typed.step) return
      const n = Math.max(0, Math.min(l.t.length, left))
      m.set(i, n)
      left -= l.t.length
    })
    return m
  }, [typed, lines])
  const caretAt = shown ? [...shown.entries()].find(([i, n]) => n < lines[i]!.t.length)?.[0] : undefined

  const byStep = (k: number) => fileSteps.find((s) => s.index === k)
  const lineColour = (l: BlameLine) => {
    if (l.step === 0) return TONE[agentOfKey(streaming?.agent ?? busyAgent ?? 'C').tone] ?? '#3b6cff'
    if (l.step) {
      const s = byStep(l.step)
      if (s?.asked?.length) return colour(s.asked[0]!.userId)
      return TONE[agentOfKey(s?.agent ?? 'C').tone] ?? '#3b6cff'
    }
    if (l.person !== undefined) return colour(l.person)
    return 'transparent'
  }
  const fileComments = (comments.data ?? []).filter((c) => c.path === current && !c.parentId)
  const pinsAt = new Map<number, ThreadComment[]>()
  for (const c of fileComments) if (c.place.line && c.state === 'open') pinsAt.set(c.place.line, [...(pinsAt.get(c.place.line) ?? []), c])
  const outdated = fileComments.filter((c) => c.place.outdated && c.state === 'open')
  const replies = (c: ThreadComment) => (comments.data ?? []).filter((x) => x.parentId === c.id)
  const ghosts = th.people.filter((p) => p.here && p.userId !== th.me.userId && p.focus?.path === current && p.focus.line)

  // The legend: everyone whose hand or words are in this file.
  const legend = useMemo(() => {
    const m = new Map<string, string>()
    for (const l of lines) {
      if (l.step) {
        const s = byStep(l.step)
        if (s?.asked?.length) m.set(`${first(s.asked[0]!.name)}’s ask`, colour(s.asked[0]!.userId))
        else m.set(agentOfKey(s?.agent ?? 'C').name, TONE[agentOfKey(s?.agent ?? 'C').tone] ?? '#3b6cff')
      } else if (l.person !== undefined) m.set(l.name ?? 'By hand', colour(l.person))
    }
    return [...m.entries()]
    // byStep reads fileSteps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, fileSteps, colour])

  if (!current) {
    return (
      <section className="dr-editor" aria-label="File">
        <div className="dr-empty">No agent step has changed a file yet. When one does, the file shows here with who wrote each line, live.</div>
      </section>
    )
  }

  const whyLine = why ? lines[why.i] : undefined
  const whyStep = whyLine?.step ? byStep(whyLine.step) : undefined
  const outdatedBefore = (n: number) => outdated.filter((c) => (c.place.wasLine ?? 0) === n)

  return (
    <section className="dr-editor" aria-label="File">
      <div className="dr-ftabs" role="tablist">
        {files.slice(0, 6).map((f) => (
          <button key={f} type="button" role="tab" className="dr-ftab" aria-selected={f === current} onClick={() => setPath(f)}>
            {f}
          </button>
        ))}
        <div className="legend">
          {legend.slice(0, 4).map(([name, c]) => (
            <span key={name}>
              <i style={{ background: c }} />
              {name}
            </span>
          ))}
          <span style={{ color: 'var(--soft)' }}>Hover a line to see why</span>
        </div>
      </div>
      {streaming?.tool === 'apply_patch' && (
        <div className="dr-patch" aria-live="polite">
          <div className="h">
            <AgentAv agentKey={streaming.agent} size={18} />
            <b>{agentOfKey(streaming.agent).name}</b> is changing {current}
          </div>
          <pre>
            {streaming.text
              .split('\n')
              .slice(-14)
              .map((l, k, all) => (
                <div key={k} className={l.startsWith('+') && !l.startsWith('+++') ? 'p' : l.startsWith('-') && !l.startsWith('---') ? 'm' : ''}>
                  {l || ' '}
                  {k === all.length - 1 && (
                    <span className="dr-caret" style={{ background: TONE[agentOfKey(streaming.agent).tone] }}>
                      <b style={{ background: TONE[agentOfKey(streaming.agent).tone] }}>{agentOfKey(streaming.agent).name}</b>
                    </span>
                  )}
                </div>
              ))}
          </pre>
        </div>
      )}
      <div
        className="dr-code"
        ref={code}
        onMouseMove={(e) => {
          const ln = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
          if (!ln || !code.current || (e.target as HTMLElement).closest('.dr-pop')) return
          const i = Number(ln.dataset.i)
          if (!lines[i]?.t.trim() || lines[i]?.step === 0) return setWhy(null)
          if (why?.i === i) return
          const box = code.current.getBoundingClientRect()
          const r = ln.getBoundingClientRect()
          setWhy({ i, x: Math.min(e.clientX - box.left + 16, box.width - 350), y: r.bottom - box.top + code.current.scrollTop + 6 })
        }}
        onMouseLeave={() => setWhy(null)}
      >
        {lines.map((l, i) => {
          const n = i + 1
          const part = shown?.has(i) ? l.t.slice(0, shown.get(i)) : l.t
          const hidden = shown?.has(i) && shown.get(i) === 0 && caretAt !== i
          const pins = pinsAt.get(n)
          return (
            <div key={i}>
              {outdatedBefore(n).map((c) => (
                <div key={c.id} className="dr-ln gone">
                  <span className="gut" />
                  <span className="num" />
                  <span className="tx">{c.place.code}</span>
                  <button type="button" className="dr-cpin old" onClick={(e) => setPin({ line: n, y: (e.currentTarget.parentElement as HTMLElement).offsetTop, outdated: c })}>
                    {replies(c).length + 1} · outdated
                  </button>
                </div>
              ))}
              {!hidden && (
                <div className={'dr-ln' + ((typed && l.step === typed.step) || l.step === 0 ? ' new' : '')} data-i={i}>
                  <span className="gut">
                    <i style={{ background: lineColour(l) }} />
                  </span>
                  <button
                    type="button"
                    className="num"
                    title="Comment on this line"
                    onClick={(e) => setPin({ line: n, y: (e.currentTarget.parentElement as HTMLElement).offsetTop })}
                  >
                    {n}
                  </button>
                  <span className="tx">
                    {shown?.has(i) ? part || ' ' : (coloured[i] ?? []).length ? coloured[i]!.map((sp, k) => (sp.c ? <span key={k} className={sp.c}>{sp.v}</span> : sp.v)) : ' '}
                    {streaming?.tool === 'write_file' && i === lines.length - 1 && (
                      <span className="dr-caret" style={{ background: TONE[agentOfKey(streaming.agent).tone] }}>
                        <b style={{ background: TONE[agentOfKey(streaming.agent).tone] }}>{agentOfKey(streaming.agent).name}</b>
                      </span>
                    )}
                    {caretAt === i && busyAgent && (
                      <span className="dr-caret" style={{ background: TONE[agentOfKey(busyAgent).tone] }}>
                        <b style={{ background: TONE[agentOfKey(busyAgent).tone] }}>{agentOfKey(busyAgent).name}</b>
                      </span>
                    )}
                    {live &&
                      ghosts
                        .filter((g) => g.focus?.line === n)
                        .map((g) => (
                          <span key={g.userId} className="dr-ghost" style={{ background: colour(g.userId) }}>
                            <b style={{ background: colour(g.userId) }}>{first(g.name)}</b>
                          </span>
                        ))}
                  </span>
                  {pins && (
                    <button type="button" className="dr-cpin" style={{ background: colour(pins[0]!.userId) }} onClick={(e) => setPin({ line: n, y: (e.currentTarget.parentElement as HTMLElement).offsetTop })}>
                      {pins.reduce((k, c) => k + 1 + replies(c).length, 0)} · {first(pins[0]!.name ?? (pins[0]!.agent ? agentOfKey(pins[0]!.agent).name : null))}
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {later.map((l, k) => (
          <div key={'later' + k} className="dr-ln later">
            <span className="gut" />
            <span className="num" />
            <span className="tx">{l.t || ' '}</span>
          </div>
        ))}
        {why && whyLine && (
          <div className="dr-why dr-pop" style={{ left: why.x, top: why.y }} onMouseLeave={() => setWhy(null)}>
            <div className="h">
              {whyStep ? <AgentAv agentKey={whyStep.agent ?? 'C'} /> : <Av name={whyLine.name ?? 'Repository'} colour={whyLine.person !== undefined ? colour(whyLine.person) : '#8c8d96'} />}
              <b>{whyStep ? (whyStep.agentName ?? agentOfKey(whyStep.agent ?? 'C').name) : whyLine.person !== undefined ? (whyLine.name ?? 'A person') : 'The repository'}</b>
              <span style={{ color: 'var(--faint)' }}>{whyStep ? `· step ${whyStep.index}` : whyLine.person !== undefined ? '· by hand' : '· before this task'}</span>
              {whyStep && <small>{ago(whyStep.at)}</small>}
            </div>
            <blockquote>
              {whyStep ? (
                whyStep.asked.length ? (
                  whyStep.asked.map((a, k) => (
                    <span key={k}>
                      <b>{first(a.name)}</b>: “{a.text}”{a.approvedBy ? ` ${first(th.people.find((p) => p.role === 'owner')?.name)} let it steer.` : ''}{' '}
                    </span>
                  ))
                ) : (
                  (whyStep.note ?? 'From the plan.').slice(0, 400)
                )
              ) : whyLine.person !== undefined ? (
                `${whyLine.name ?? 'A person'} edited this line by hand. A person’s edit wins, so the agent reads the file again before it writes it.`
              ) : (
                'This line was in the repository when the task started.'
              )}
            </blockquote>
            <div className="r">
              {whyStep && (
                <>
                  <button type="button" className="dr-btn sm" onClick={() => onJump(whyStep.id)}>
                    Show in the thread
                  </button>
                  <button type="button" className="dr-btn sm" onClick={() => onReplay(whyStep.index)}>
                    Replay from here
                  </button>
                </>
              )}
              <button type="button" className="dr-btn sm" onClick={() => setPin({ line: why.i + 1, y: why.y - 28 })}>
                Comment
              </button>
            </div>
          </div>
        )}
        {pin && (
          <div className="dr-cthread dr-pop" style={{ top: pin.y + 26 }}>
            <button type="button" className="iconbtn dr-x" aria-label="Close" onClick={() => setPin(null)}>
              <Ic.Close />
            </button>
            {pin.outdated ? (
              <>
                <p className="dr-old">Outdated · this line changed since. The comment is kept, not lost.</p>
                <ul className="dl-chains">
                  <Chain id={id} root={pin.outdated} replies={replies(pin.outdated)} />
                </ul>
              </>
            ) : (
              <LineThread id={id} path={current} line={pin.line} open={!pinsAt.has(pin.line)} onClose={() => setPin(null)} />
            )}
            {!pin.outdated && pinsAt.has(pin.line) && <p className="dl-fine">Reply above, or close and click the line number again to start a new comment.</p>}
          </div>
        )}
      </div>
      <Replay
        steps={fileSteps}
        live={live}
        upto={live ? fileSteps.length : (blame.data?.upto ?? upto ?? 0)}
        busyAgent={busyAgent}
        colour={colour}
        onScrub={onReplay}
        onLive={onLive}
        onToast={onToast}
      />
    </section>
  )
}

function Replay({ steps, live, upto, busyAgent, colour, onScrub, onLive }: {
  steps: BlameStep[]
  live: boolean
  upto: number
  busyAgent: string | null
  colour: (u: string | null | undefined) => string
  onScrub: (k: number) => void
  onLive: () => void
  onToast: (t: string) => void
}) {
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const at = useRef(upto)
  at.current = upto
  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => {
      if (at.current >= steps.length) {
        setPlaying(false)
        return
      }
      onScrub(at.current + 1)
    }, 1400 / speed)
    return () => clearInterval(t)
  }, [playing, speed, steps.length, onScrub])
  const pct = (i: number) => ((i + 0.5) / Math.max(1, steps.length + 1)) * 100
  const cur = steps.find((s) => s.index === upto)
  return (
    <div className="dr-replay">
      <div className="r1">
        <button
          type="button"
          className="dr-play"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (playing) return setPlaying(false)
            if (upto >= steps.length) onScrub(0)
            setPlaying(true)
          }}
        >
          {playing ? <Ic.Stop /> : <span className="tri" />}
        </button>
        <span>
          <b>{live ? 'Live' : `Step ${upto} of ${steps.length}`}</b>{' '}
          <small>
            {live
              ? busyAgent
                ? `The ${agentOfKey(busyAgent).name} is working`
                : `${steps.length} step${steps.length === 1 ? '' : 's'} changed this file`
              : cur
                ? `${cur.agentName ?? agentOfKey(cur.agent ?? 'C').name} · ${(cur.note ?? '').split(/(?<=[.!?])\s/)[0]?.slice(0, 90) ?? ''}`
                : 'The file before any step'}
          </small>
        </span>
        <span className="dr-sp" />
        {!live && (
          <button type="button" className="dr-btn sm" onClick={onLive}>
            Back to live
          </button>
        )}
        <div className="dr-speed">
          {[1, 2, 4].map((v) => (
            <button key={v} type="button" aria-pressed={speed === v} onClick={() => setSpeed(v)}>
              {v}×
            </button>
          ))}
        </div>
      </div>
      <div className="dr-track">
        <div className="bar">
          <i className={upto >= 0 ? 'on' : ''} style={{ background: 'var(--faint)' }} />
          {steps.map((s) => (
            <i key={s.id} className={s.index <= upto ? 'on' : ''} style={{ background: s.asked.length ? colour(s.asked[0]!.userId) : TONE[agentOfKey(s.agent ?? 'C').tone] }} />
          ))}
        </div>
        {steps
          .filter((s) => s.asked.length)
          .map((s) => (
            <span key={s.id} className="mk" style={{ left: pct(s.index) + '%', background: colour(s.asked[0]!.userId) }} title={`${s.asked[0]!.name}’s words shaped step ${s.index}`}>
              {initials(s.asked[0]!.name)[0]}
            </span>
          ))}
        <span className="knob" style={{ left: pct(upto) + '%' }} />
        <input
          type="range"
          min={0}
          max={steps.length}
          step={1}
          value={upto}
          aria-label="Replay the steps"
          onChange={(e) => {
            setPlaying(false)
            onScrub(Number(e.target.value))
          }}
        />
      </div>
    </div>
  )
}

// ── The rail ───────────────────────────────────────────────────────────

function Rail({ id, th, colour, steps, onToast }: { id: string; th: ThreadView; colour: (u: string | null | undefined) => string; steps: ThreadStep[]; onToast: (t: string) => void }) {
  const credits = useQuery(creditsQuery(id))
  const owner = th.me.role === 'owner'
  const [busy, setBusy] = useState<string | null>(null)
  const chron = [...steps].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['thread', id] })
    void queryClient.invalidateQueries({ queryKey: ['thread-steps', id] })
    void queryClient.invalidateQueries({ queryKey: ['thread-blame', id] })
  }
  const toggle = (s: ThreadStep, k: number) => {
    setBusy(s.id)
    const call = s.undoneAt ? thread.redo(id, s.id) : thread.undo(id, s.id)
    void call
      .then(() => {
        onToast(s.undoneAt ? `Step ${k} is back` : `Undid step ${k}. Later edits are kept.`)
        refresh()
      })
      .catch((e: unknown) => onToast(e instanceof Error ? e.message : 'That didn’t work'))
      .finally(() => setBusy(null))
  }
  return (
    <aside className="dr-rail" aria-label="People and steps">
      <div>
        <h3>
          People <small>who can do what</small>
        </h3>
        <div className="dr-people">
          {th.people.map((p) => (
            <div key={p.userId} className="dr-person">
              <Av name={p.name} colour={colour(p.userId)} />
              <span className="t">
                <b>{p.name}</b>
                <small>{p.role === 'editor' ? (p.steers ? 'Editor · steers' : 'Editor · suggests') : ROLE_LINE[p.role]}</small>
              </span>
              {owner && p.role === 'editor' && (
                <button
                  type="button"
                  className="dr-sw"
                  role="switch"
                  aria-checked={!!p.steers}
                  aria-label={`Let ${first(p.name)} steer`}
                  title={`Let ${first(p.name)} steer without asking you`}
                  disabled={th.steer === 'editors'}
                  onClick={() =>
                    void thread
                      .role(id, p.userId, p.steers ? 'editor' : 'steer')
                      .then(() => {
                        onToast(p.steers ? `${first(p.name)}’s messages wait for you again` : `${first(p.name)}’s messages now reach the agents without asking you`)
                        refresh()
                      })
                      .catch((e: unknown) => onToast(e instanceof Error ? e.message : 'That didn’t work'))
                  }
                />
              )}
              {owner && p.role !== 'owner' && (
                <button type="button" className="iconbtn" aria-label={`Remove ${p.name}`} onClick={() => void thread.remove(id, p.userId).then(refresh)}>
                  <Ic.Close />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      <div>
        <h3>
          Steps <small>undo one, keep the rest</small>
        </h3>
        <div className="dr-steps">
          {chron.length === 0 && <p className="dr-note">Each agent step that changes files shows here.</p>}
          {chron.map((s, i) => (
            <div key={s.id} className={'dr-srow' + (s.undoneAt ? ' undone' : '')}>
              <AgentAv agentKey={s.agent ?? 'C'} size={22} />
              <span>
                <b>
                  {i + 1}. {(s.note ?? '').split(/(?<=[.!?])\s/)[0]?.slice(0, 60) || `Changed ${s.files.length} file${s.files.length === 1 ? '' : 's'}`}
                </b>
                <small>
                  {s.agentName ?? agentOfKey(s.agent ?? 'C').name}
                  {s.asked.length ? ` · ${first(s.asked[0]!.name)}’s ask` : ''} · {s.files.length} file{s.files.length === 1 ? '' : 's'}
                </small>
              </span>
              {th.me.canEdit && (
                <button type="button" className="undo" disabled={th.running || busy !== null} onClick={() => toggle(s, i + 1)} title={th.running ? 'Works once the agent stops' : undefined}>
                  {busy === s.id ? <span className="spin" /> : s.undoneAt ? 'Bring back' : 'Undo'}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
      <div>
        <h3>On the pull request</h3>
        <div className="dr-credits">
          {(credits.data?.people ?? []).map((p) => (
            <span key={p.userId}>
              <i style={{ background: colour(p.userId) }}>{initials(p.name)}</i>
              {first(p.name)}
            </span>
          ))}
          {(credits.data?.agents ?? []).map((k) => (
            <span key={k}>
              <i className={'ag ' + agentOfKey(k).tone}>{agentOfKey(k).name[0]}</i>
              {agentOfKey(k).name}
            </span>
          ))}
        </div>
        <p className="dr-note" style={{ marginTop: 8 }}>
          Everyone whose words or edits shaped the change is credited, with the agents.
        </p>
      </div>
    </aside>
  )
}

// ── Invite ─────────────────────────────────────────────────────────────

function Invite({ id, onClose, onToast }: { id: string; onClose: () => void; onToast: (t: string) => void }) {
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'editor' | 'steer' | 'viewer'>('editor')
  const [pick, setPick] = useState<{ userId: string; name: string } | null>(null)
  const found = useQuery({ queryKey: ['thread-people', id, q], queryFn: () => thread.people(id, q), enabled: q.trim().length > 0 && !pick, staleTime: 30_000 })
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  const invite = () => {
    if (!pick) return
    void thread
      .add(id, pick.userId, role)
      .then((r) => {
        onToast(r.note ?? `Invited. ${first(pick.name)} sees the thread as it is now.`)
        void queryClient.invalidateQueries({ queryKey: ['thread', id] })
        onClose()
      })
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not invite them'))
  }
  return (
    <div className="dr-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dr-modal" role="dialog" aria-modal="true" aria-label="Invite to this task">
        <h2>Invite to this task</h2>
        <p className="lead2">They join the thread live and see the code as it is written. Nothing they say reaches the agents until you let it, unless they can steer.</p>
        <div className="in">
          <input
            autoFocus
            value={pick ? pick.name : q}
            onChange={(e) => {
              setPick(null)
              setQ(e.target.value)
            }}
            placeholder="Name or email in your workspace"
          />
          <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'steer' | 'viewer')}>
            <option value="editor">Editor</option>
            <option value="steer">Can steer</option>
            <option value="viewer">Viewer</option>
          </select>
        </div>
        {!pick && q.trim() && (
          <ul className="dr-found">
            {(found.data ?? []).map((p) => (
              <li key={p.userId}>
                <button type="button" onClick={() => setPick({ userId: p.userId, name: p.name })}>
                  <b>{p.name}</b> <small>{p.email}</small>
                </button>
              </li>
            ))}
            {found.data?.length === 0 && <li className="dr-note">Nobody else in this workspace matches.</li>}
          </ul>
        )}
        <div className="rl">
          <div>
            <b>Viewer</b>Reads, comments and replays. Never sees the task’s secrets.
          </div>
          <div>
            <b>Editor</b>Edits files and suggests. You let suggestions steer.
          </div>
          <div>
            <b>Can steer</b>Their messages reach the agents directly, like yours.
          </div>
        </div>
        {err && <p className="dr-err">{err}</p>}
        <div className="foot">
          <button
            type="button"
            className="dr-btn"
            onClick={() =>
              void navigator.clipboard
                .writeText(`${location.origin}/chat/${id}?view=room`)
                .then(() => onToast('Link copied. Anyone you invite opens it in a browser, no install.'))
                .catch(() => onToast('Could not copy the link'))
            }
          >
            Copy link
          </button>
          <button type="button" className="dr-btn pri" disabled={!pick} onClick={invite}>
            Invite
          </button>
        </div>
      </div>
    </div>
  )
}
