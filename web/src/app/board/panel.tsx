// The side panel a card opens: the task's state, the question waiting on
// a person (with its answers), owner (reassign), agents, thread summary,
// files, and comments with @mentions of teammates and agents.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { route } from '@/app/org/routes'
import { Check, CloseIc, Svg } from './team-base'
import { Ag, Av, Diff, Mentions, StateTag } from './bits'
import { AG, AGENT_KEYS, ME, PEOPLE, ago, type Activity, type AgentKey, type Comment, type Task } from './board.data'

function agState(t: Task, k: AgentKey) {
  const v = t.ag[k]
  if (v === 'off') return 'Not on this task'
  if (v === 'busy') {
    if (t.s === 'need' && t.q?.[0] === k) return 'Waiting for your answer'
    const s = t.steps?.[t.si ?? 0]
    return s && s.startsWith(AG[k].name) ? 'Working · ' + s.split(' · ')[1] : 'Working'
  }
  return 'Done'
}

const isAgent = (w: string): w is AgentKey => w in AG

function CommentRow({ c, fresh }: { c: Comment; fresh: boolean }) {
  const [w, text, when] = c
  return (
    <div className={'cm' + (fresh ? ' new' : '')}>
      <div>{isAgent(w) ? <Ag k={w} style={{ width: 24, height: 24 }} /> : <Av k={w} size="sm" />}</div>
      <div className="body">
        <b>{isAgent(w) ? AG[w].name : PEOPLE[w]!.name}</b>
        <small>{when}</small>
        <div>
          <Mentions text={text} />
        </div>
      </div>
    </div>
  )
}

function ActivityRow({ a }: { a: Activity }) {
  return (
    <div className="cm act">
      <Svg s={14} w={1.5}>
        {a[0] === 'reassign' ? <path d="M2.5 5h9l-2-2M13.5 11h-9l2 2" /> : <circle cx="8" cy="8" r="2.5" />}
      </Svg>
      <span>
        {a[1]} · {a[2]}
      </span>
    </div>
  )
}

type Mentionable = ['agent' | 'person', string, string]
// Read when typed: the live board swaps in the workspace's people.
const all = (): Mentionable[] => [
  ...AGENT_KEYS.map((k): Mentionable => ['agent', k, AG[k].name]),
  ...Object.keys(PEOPLE).map((k): Mentionable => ['person', k, PEOPLE[k]!.name]),
]
const AT = /@([\wá ]{0,20})$/

/** The comment box, with @mention suggestions under the caret's word. */
function CommentBox({ onSend }: { onSend: (text: string) => void }) {
  const ta = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [sel, setSel] = useState(0)
  const [closed, setClosed] = useState(false)
  const m = text.slice(0, caret).match(AT)
  const q = m ? m[1]!.toLowerCase() : null
  const items = q === null ? [] : all().filter((i) => i[2].toLowerCase().startsWith(q) || i[2].toLowerCase().includes(' ' + q)).slice(0, 6)
  const open = !closed && items.length > 0
  const cur = Math.min(sel, Math.max(0, items.length - 1))

  const grow = () => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 140) + 'px'
  }
  const pick = (i: number) => {
    const it = items[i]
    const el = ta.current
    if (!it || !el) return
    const before = text.slice(0, caret).replace(AT, '@' + it[2] + ' ')
    const next = before + text.slice(caret)
    setText(next)
    setCaret(before.length)
    requestAnimationFrame(() => {
      el.focus()
      el.selectionStart = el.selectionEnd = before.length
    })
  }
  const send = () => {
    const v = text.trim()
    if (!v) return ta.current?.focus()
    onSend(v)
    setText('')
    setCaret(0)
    if (ta.current) ta.current.style.height = ''
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setSel((cur + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        pick(cur)
        return
      }
      if (e.key === 'Escape') {
        e.stopPropagation()
        setClosed(true)
        return
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      send()
    }
  }
  return (
    <div className="cbox">
      <textarea
        ref={ta}
        rows={1}
        placeholder="Comment, or @mention a teammate or an agent"
        aria-label="Comment"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setCaret(e.target.selectionStart)
          setSel(0)
          setClosed(false)
          grow()
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={onKey}
      />
      <div className="crow">
        <span>Agents read comments that mention them</span>
        <button type="button" className="btn pri sm" onClick={send}>
          Comment
        </button>
      </div>
      <div className={'pop mpop' + (open ? ' open' : '')} role="listbox">
        {open && (
          <>
            <div className="lab">Mention</div>
            {items.map((i, x) => (
              <button key={i[1]} type="button" className={'opt' + (x === cur ? ' kb' : '')} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(x)}>
                {i[0] === 'agent' ? <span className={`ag ${AG[i[1] as AgentKey].tone}`}>{i[1]}</span> : <Av k={i[1]} />}
                <span>{i[2]}</span>
                <span className="end">{i[0] === 'agent' ? 'agent' : PEOPLE[i[1]]!.group}</span>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

export function Panel({
  t,
  open,
  comments,
  activity,
  freshFrom,
  onClose,
  onReassign,
  onAnswer,
  onComment,
  taskId,
  onShare,
}: {
  t: Task | null
  /** The server's id for the task (the live board): links open the real task. */
  taskId?: string
  /** Makes a share link for the task and opens it (the live board). */
  onShare?: () => void
  open: boolean
  comments: Comment[]
  activity: Activity[]
  /** Comments from this index on slide in (added while the panel is open). */
  freshFrom: number
  onClose: () => void
  onReassign: (who: string) => void
  onAnswer: (answer: string) => void
  onComment: (text: string) => void
}) {
  const body = useRef<HTMLDivElement>(null)
  // A different task opens at the top of the panel.
  useEffect(() => body.current?.scrollTo({ top: 0 }), [t?.id])
  return (
    <aside className={'panel' + (open ? ' open' : '')} aria-label="Task details" aria-hidden={!open} inert={!open}>
      {t && (
        <>
          <div className="ph">
            <div className="h">
              <div>
                <StateTag s={t.s} />
              </div>
              <h2>{t.t}</h2>
              <div className="acts">
                {t.s === 'rev' && (
                  <Link className="btn pri sm" to="/review/$id" params={{ id: taskId ?? 'sample' }}>
                    Review PR #{t.pr}
                  </Link>
                )}
                {taskId ? (
                  <Link className="btn sm" to="/chat/$id" params={{ id: taskId }}>
                    Open task
                  </Link>
                ) : (
                  <Link className="btn sm" to="/chat">
                    Open task
                  </Link>
                )}
                {onShare ? (
                  <button type="button" className="btn sm ghost" onClick={onShare}>
                    {t.s !== 'done' ? 'Share' : 'View summary'}
                  </button>
                ) : (
                  <Link className="btn sm ghost" to="/share/$id" params={{ id: t.br.replace(/^lc\//, '') }}>
                    {t.s !== 'done' ? 'Share' : 'View summary'}
                  </Link>
                )}
              </div>
            </div>
            <button type="button" className="iconbtn" aria-label="Close details" onClick={onClose}>
              <CloseIc />
            </button>
          </div>
          <div className="pb" ref={body}>
            {t.s === 'need' && t.q && (
              <div className="psec">
                <h3>Waiting on a person</h3>
                <div className="ask">
                  <div className="awho">
                    <span className={`ag ${AG[t.q[0]].tone}`}>{t.q[0]}</span>
                    {AG[t.q[0]].name} asked {ago(t.min)} ago
                  </div>
                  <p>{t.q[1]}</p>
                  <div className="opts">
                    {t.q[2].map((o) => (
                      <button key={o} type="button" className="btn sm" onClick={() => onAnswer(o)}>
                        {o}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div className="psec">
              <dl className="meta">
                <dt>Owner</dt>
                <dd>
                  <Av k={t.own} size="sm" />
                  <select className="sel" aria-label="Reassign owner" value={t.own} onChange={(e) => onReassign(e.target.value)}>
                    {Object.keys(PEOPLE).map((k) => (
                      <option key={k} value={k}>
                        {PEOPLE[k]!.name}
                        {k === ME ? ' (you)' : ''}
                      </option>
                    ))}
                  </select>
                </dd>
                <dt>Group</dt>
                <dd>{t.g}</dd>
                <dt>Repository</dt>
                <dd className="mono">{t.repo}</dd>
                <dt>Branch</dt>
                <dd className="mono">{t.br}</dd>
                <dt>Changes</dt>
                <dd className="mono">
                  <Diff t={t} />
                </dd>
                {t.pr && (
                  <>
                    <dt>Pull request</dt>
                    <dd>
                      #{t.pr} {t.s === 'done' ? '· merged' : '· open'}
                    </dd>
                  </>
                )}
              </dl>
            </div>
            <div className="psec">
              <h3>Agents</h3>
              {AGENT_KEYS.map((k) => (
                <div key={k} className={'agrow' + (t.ag[k] === 'off' ? ' off' : '')}>
                  <span className={`ag ${AG[k].tone}`}>{k}</span>
                  <b>{AG[k].name}</b>
                  <span className="s">{agState(t, k)}</span>
                  {t.ag[k] === 'busy' ? (
                    <span className="spin" />
                  ) : t.ag[k] === 'done' ? (
                    <span style={{ color: 'var(--add)' }}>
                      <Check />
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
            <div className="psec">
              <h3>
                Thread summary
                <span className="sp" />
                {taskId ? (
                  <Link to="/chat/$id" params={{ id: taskId }} style={{ color: 'var(--blue)', fontWeight: 400 }}>
                    Read the thread
                  </Link>
                ) : (
                  <Link to="/chat" style={{ color: 'var(--blue)', fontWeight: 400 }}>
                    Read the thread
                  </Link>
                )}
              </h3>
              <ul className="sum">
                {t.sum.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            {t.files.length > 0 && (
              <div className="psec">
                <h3>Files changed</h3>
                <ul className="files">
                  {t.files.map((f) => (
                    <li key={f[0]}>
                      <span>{f[0]}</span>
                      <span className="a">+{f[1]}</span>
                      {f[2] > 0 && <span className="d">−{f[2]}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="psec">
              <h3>Comments and activity</h3>
              <div className="tl">
                {activity.map((a, i) => (
                  <ActivityRow key={'a' + i} a={a} />
                ))}
                {comments.map((c, i) => (
                  <CommentRow key={'c' + i} c={c} fresh={i >= freshFrom} />
                ))}
              </div>
              <CommentBox key={t.id} onSend={onComment} />
            </div>
          </div>
        </>
      )}
    </aside>
  )
}
