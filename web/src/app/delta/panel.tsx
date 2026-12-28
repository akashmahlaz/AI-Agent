// The shared thread, beside the task's own chat: the code with who wrote each
// line (hover for why, comments on lines, the agent's caret as it writes,
// teammates' cursors, a replay over the steps), the people and what each may
// do, comments, the steps to undo or bring back, and the log. The
// conversation itself is never repeated here: it is right next to it.
import { Grip } from '@/components/grip'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import * as Ic from '@/components/icons'
import { listen } from '@/lib/live'
import type { ConversationDetail } from '@/lib/queries'
import { ago } from '@/lib/time'
import { agentOfKey } from '../team'
import {
  blameQuery,
  threadCommentsQuery,
  threadStepsQuery,
  type BlameLine,
  type BlameStep,
  type Person,
  type ThreadComment,
  type ThreadStep,
  type ThreadView,
} from './api'
import { Chain, CommentsPanel, LineThread } from './comments'
import { LogTab, PeopleTab } from './people'
import { StepsList } from './steps'
import { focusNow, useThread } from './use-thread'
import { colourLines, langOf, type Span } from './highlight'
import './panel.css'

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

/** A file an agent is writing now, as it streams in. */
interface Typing {
  id: string
  agent: string
  tool: 'write_file' | 'edit_file' | 'apply_patch'
  path: string | null
  text: string
  at: number
}

// ── The panel ───────────────────────────────────────────────────────────

export type ThreadTab = 'code' | 'people' | 'comments' | 'steps' | 'log'

export function ThreadPanel({ conversation, tab, onTab, onClose }: { conversation: ConversationDetail; tab: ThreadTab; onTab: (t: ThreadTab) => void; onClose: () => void }) {
  const id = conversation._id
  const { data: th } = useThread(id)
  const colour = useColours(th?.people)
  const [live, setLive] = useState(true)
  const [upto, setUpto] = useState<number | null>(null)
  const [step, setStep] = useState<string | null>(null)
  // A file and line someone asked for: a comment's place, or where the
  // person being followed looks.
  const [want, setWant] = useState<Want | null>(null)
  const go = (path: string, line?: number) => {
    setWant((w) => ({ path, line, n: (w?.n ?? 0) + 1 }))
    onTab('code')
  }
  const [follow, setFollow] = useState<string | null>(null)
  const followed = th?.people.find((p) => p.userId === follow)
  const at = followed?.focus?.path ? `${followed.focus.path}:${followed.focus.line ?? ''}` : ''
  useEffect(() => {
    if (followed?.focus?.path) go(followed.focus.path, followed.focus.line)
    // Runs when the place changes, not on every reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at])

  const steps = useQuery(threadStepsQuery(id))
  const comments = useQuery(threadCommentsQuery(id))
  const open = (comments.data ?? []).filter((c) => !c.parentId && c.state === 'open').length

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
            agent: typeof d.agent === 'string' ? d.agent : 'main',
            tool: d.tool === 'apply_patch' || d.tool === 'edit_file' ? d.tool : 'write_file',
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
    return conversation.messages.findLast((m) => m.role === 'assistant' && m.agentKey)?.agentKey ?? 'main'
  }, [th?.running, conversation.messages])

  const tabs: [ThreadTab, string][] = [
    ['code', 'Code'],
    ['people', 'People'],
    ['comments', open ? `Comments ${open}` : 'Comments'],
    ['steps', 'Steps'],
    ['log', 'Log'],
  ]
  return (
    <aside aria-label="Shared thread" className="panel sh">
      <Grip of="thread" label="Width of the shared thread" />
      <header className="dr-bar">
        <div className="dl-tabs" role="tablist" aria-label="Shared thread">
          {tabs.map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => onTab(t)}>
              {label}
            </button>
          ))}
        </div>
        {followed && (
          <button type="button" className="dl-following" onClick={() => setFollow(null)} title="Stop following">
            Following {followed.name.split(' ')[0]} <Ic.Close />
          </button>
        )}
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          <Ic.Close />
        </button>
      </header>
      {!th ? (
        <p className="dl-fine">Opening…</p>
      ) : tab === 'code' ? (
        <div className="dr-room">
          <Editor
            id={id}
            th={th}
            colour={colour}
            steps={steps.data ?? []}
            live={live}
            upto={upto}
            busyAgent={busyAgent}
            typing={th.running ? typing : null}
            want={want}
            onReplay={(k) => {
              setLive(false)
              setUpto(k)
            }}
            onLive={() => {
              setLive(true)
              setUpto(null)
            }}
            onJump={(s) => {
              setStep(s)
              onTab('steps')
            }}
          />
        </div>
      ) : tab === 'people' ? (
        <PeopleTab id={id} data={th} others={th.people.filter((p) => p.userId !== th.me.userId)} follow={follow} onFollow={setFollow} />
      ) : tab === 'comments' ? (
        <CommentsPanel id={id} onOpen={go} />
      ) : tab === 'steps' ? (
        <StepsList id={id} canUndo={th.me.canEdit} running={th.running} show={step} />
      ) : (
        <LogTab id={id} />
      )}
    </aside>
  )
}

interface Want {
  path: string
  line?: number
  n: number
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
  want: Want | null
}) {
  const { id, th, colour, steps, live, upto, busyAgent, typing, want, onReplay, onLive, onJump } = props
  // Files the agents changed, the latest first; the one being written leads.
  const files = useMemo(() => {
    const seen: string[] = typing?.path ? [typing.path] : []
    for (const s of [...steps].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))) for (const f of s.files) if (!seen.includes(f)) seen.push(f)
    // A file the agent didn't touch, asked for by a comment or a teammate.
    if (want && !seen.includes(want.path)) seen.unshift(want.path)
    return seen
  }, [steps, typing?.path, want])
  // A tab the reader picked stays; otherwise the view follows the agent.
  const [path, setPath] = useState<string | null>(want?.path ?? null)
  useEffect(() => {
    if (want) setPath(want.path)
  }, [want])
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

  // The asked-for line comes into view once its file is here.
  const went = useRef(0)
  const loaded = blame.data?.path === want?.path && !!blame.data?.lines.length
  useEffect(() => {
    if (!want?.line || went.current === want.n || !loaded || current !== want.path) return
    went.current = want.n
    code.current?.querySelector(`[data-i="${want.line - 1}"]`)?.scrollIntoView({ block: 'center' })
  }, [want, loaded, current])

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
    if (l.step === 0) return TONE[agentOfKey(streaming?.agent ?? busyAgent ?? 'main').tone] ?? '#3b6cff'
    if (l.step) {
      const s = byStep(l.step)
      if (s?.asked?.length) return colour(s.asked[0]!.userId)
      return TONE[agentOfKey(s?.agent ?? 'main').tone] ?? '#3b6cff'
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
        else m.set(agentOfKey(s?.agent ?? 'main').name, TONE[agentOfKey(s?.agent ?? 'main').tone] ?? '#3b6cff')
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
        {files.slice(0, 12).map((f) => (
          <button key={f} type="button" role="tab" className="dr-ftab" title={f} aria-selected={f === current} onClick={() => setPath(f)}>
            {f.split('/').pop()}
          </button>
        ))}
      </div>
      <div className="dr-legendrow">
        <span className="dr-path">{current}</span>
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
      {streaming && streaming.tool !== 'write_file' && (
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
                <div key={k} className={streaming.tool === 'edit_file' || (l.startsWith('+') && !l.startsWith('+++')) ? 'p' : l.startsWith('-') && !l.startsWith('---') ? 'm' : ''}>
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
              {whyStep ? <AgentAv agentKey={whyStep.agent ?? 'main'} /> : <Av name={whyLine.name ?? 'Repository'} colour={whyLine.person !== undefined ? colour(whyLine.person) : '#8c8d96'} />}
              <b>{whyStep ? (whyStep.agentName ?? agentOfKey(whyStep.agent ?? 'main').name) : whyLine.person !== undefined ? (whyLine.name ?? 'A person') : 'The repository'}</b>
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
                    Show the step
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
                ? `${agentOfKey(busyAgent).name} is working`
                : `${steps.length} step${steps.length === 1 ? '' : 's'} changed this file`
              : cur
                ? `${cur.agentName ?? agentOfKey(cur.agent ?? 'main').name} · ${(cur.note ?? '').split(/(?<=[.!?])\s/)[0]?.slice(0, 90) ?? ''}`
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
            <i key={s.id} className={s.index <= upto ? 'on' : ''} style={{ background: s.asked.length ? colour(s.asked[0]!.userId) : TONE[agentOfKey(s.agent ?? 'main').tone] }} />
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

