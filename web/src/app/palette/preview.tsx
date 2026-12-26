// The palette's right-hand preview of the selected result, as the design
// draws each kind. On a phone it shows only for "start a task".
import { Link } from '@tanstack/react-router'
import { route } from '@/app/org/routes'
import { AG } from '@/app/board/board.data'
import { useStatusSummary, type Level } from '@/site/live'
import { I } from './icons'
import { ST, type Entry, type TaskEntry } from './palette.data'
import { branchFor, type Row } from './search'

type Props = {
  r: Row | undefined
  loading: boolean
  /** Runs the selected row (Start task, Run, Open). */
  onRun: () => void
  onCompose: (repo: string) => void
  onNavigate: () => void
  /** Every task searched, for a person's "Working on". */
  tasks: Entry[]
  /** Makes a share link for a workspace task and opens it. */
  onShare: (id: string) => void
}

const Kbd = ({ k }: { k: string }) => <kbd>{k}</kbd>

const Tag = ({ cls, t }: { cls: string; t: string }) => (
  <span className={cls} style={{ height: 20 }}>
    <i />
    {t}
  </span>
)
const SANDBOX: Record<Level, [string, string]> = {
  ok: ['tag ok', 'Ready'],
  deg: ['tag warn', 'Slow to start'],
  part: ['tag warn', 'Some don’t start'],
  maj: ['tag warn', 'Not starting'],
  mnt: ['tag', 'Under maintenance'],
}
/** Sandboxes as the status checker last found them. */
function SandboxTag() {
  const { data } = useStatusSummary()
  const lvl = data?.components.find((c) => c.key === 'sandbox')?.state
  return lvl ? <Tag cls={SANDBOX[lvl][0]} t={SANDBOX[lvl][1]} /> : <Tag cls="tag" t="Checking…" />
}

/** The agents on a task and what each is doing, from the design's rule. */
function Agents({ t }: { t: TaskEntry }) {
  const lastStarted = t.wait ?? [...t.ag].reverse().find((x) => x === x.toUpperCase())
  return (
    <div className="pv-team">
      {[...t.ag].map((c) => {
        const k = c.toUpperCase() as keyof typeof AG
        const on = c === k
        const run = t.live?.[k]
        const state = !on
          ? 'Not started'
          : t.s === 'need' && k === lastStarted
            ? 'Waiting for an answer'
            : run
              ? run === 'busy'
                ? 'Working'
                : 'Done'
          : t.s === 'done'
            ? 'Done'
            : t.s === 'run' && 'CT'.includes(k) && (k === 'C' ? true : t.ag.includes('T'))
              ? 'Working'
              : t.s === 'need' && k === lastStarted
                ? 'Waiting for an answer'
                : 'Done'
        return (
          <div key={c} className={'st' + (state === 'Working' ? ' on' : '')} style={{ paddingBottom: 8 }}>
            <span className={'ag ' + AG[k].tone} style={on ? undefined : { opacity: 0.35 }}>
              {k}
            </span>
            <div>
              <b>{AG[k].name}</b>
              {state}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function Preview({ r, loading, onRun, onCompose, onNavigate, tasks, onShare }: Props) {
  if (loading)
    return (
      <>
        <div className="skel" style={{ height: 18, width: '60%' }} />
        <div className="skel" style={{ height: 12, width: '90%' }} />
        <div className="skel" style={{ height: 12, width: '70%' }} />
        <div className="skel" style={{ height: 120, borderRadius: 12, marginTop: 6 }} />
      </>
    )
  if (!r)
    return (
      <div className="pv-h">
        <span className="kind">Tip</span>
        <h3>Type what you want done</h3>
        <p>If nothing matches, a sentence becomes a task. The palette picks the repository from your words and names the branch for you.</p>
      </div>
    )
  if (r.type === 'new') {
    const { text, repo } = r
    return (
      <>
        <div className="pv-h">
          <span className="kind">{I.plus} New task</span>
          <h3>{text ? text[0]!.toUpperCase() + text.slice(1) : 'Describe the task'}</h3>
        </div>
        <dl className="pv-dl">
          <dt>Repository</dt>
          <dd>
            <span className="mono">{repo}</span>
          </dd>
          {r.why && (
            <>
              <dt />
              <dd className="guess">
                <i>Guessed {r.why}</i>
              </dd>
            </>
          )}
          <dt>From</dt>
          <dd className="mono">{r.from ?? 'main'}</dd>
          <dt>Branch</dt>
          <dd>
            <span className="brn">
              {branchFor(text)}
              <span className="typing" />
            </span>
          </dd>
        </dl>
        <div className="pv-act" style={{ marginTop: 0 }}>
          <button type="button" className="btn sm pri" disabled={!text} onClick={onRun}>
            Start task <Kbd k="⌘↵" />
          </button>
          <span style={{ fontSize: 12, color: 'var(--faint)', alignSelf: 'center' }}>or keep typing</span>
        </div>
        <div className="pv-team">
          <div className="st on">
            <span className="ag p1">P</span>
            <div>
              <b>Planner</b>Reads {repo} and splits the work
            </div>
          </div>
          <div className="st">
            <span className="ag p2">C</span>
            <div>
              <b>Coder</b>Makes the change in a private sandbox
            </div>
          </div>
          <div className="st">
            <span className="ag p3">T</span>
            <div>
              <b>Tester</b>Runs the tests and tries to break it
            </div>
          </div>
          <div className="st">
            <span className="ag p4">R</span>
            <div>
              <b>Reviewer</b>Reads every line before you see it
            </div>
          </div>
        </div>
        <p style={{ fontSize: 12, color: 'var(--faint)' }}>Nothing reaches {repo} until you open the pull request.</p>
      </>
    )
  }
  if (r.type === 'task') {
    const st = ST[r.s]
    if (r.s === 'mine')
      return (
        <>
          <div className="pv-h">
            <span className="kind">
              <span className={st[1]} style={{ height: 20 }}>
                {I.task}
                {st[0]}
              </span>
            </span>
            <h3>{r.title}</h3>
            <p>{r.sum}</p>
          </div>
          <dl className="pv-dl">
            <dt>Repository</dt>
            <dd className="mono">{r.r}</dd>
            <dt>Updated</dt>
            <dd>{r.when === 'now' ? 'Just now' : `${r.when} ago`}</dd>
          </dl>
          <div className="pv-act">
            <button type="button" className="btn sm pri" onClick={onRun}>
              Open task <Kbd k="↵" />
            </button>
          </div>
        </>
      )
    return (
      <>
        <div className="pv-h">
          <span className="kind">
            <span className={st[1]} style={{ height: 20 }}>
              <i />
              {st[0]}
            </span>
          </span>
          <h3>{r.title}</h3>
          <p>{r.sum}</p>
        </div>
        <dl className="pv-dl">
          <dt>Repository</dt>
          <dd className="mono">{r.r}</dd>
          <dt>Branch</dt>
          <dd className="mono">{r.b}</dd>
          <dt>Owner</dt>
          <dd>{r.o}</dd>
          <dt>Group</dt>
          <dd>{r.g}</dd>
          {r.d[0] > 0 && (
            <>
              <dt>Changes</dt>
              <dd className="mono">
                <span className="a">+{r.d[0].toLocaleString()}</span> <span className="d">−{r.d[1].toLocaleString()}</span>
              </dd>
            </>
          )}
          {r.pr && (
            <>
              <dt>Pull request</dt>
              <dd>#{r.pr}</dd>
            </>
          )}
        </dl>
        <Agents t={r} />
        <div className="pv-act">
          <button type="button" className="btn sm pri" onClick={onRun}>
            {r.s === 'rev' ? 'Open the review' : 'Open task'} <Kbd k="↵" />
          </button>
          {r.uid ? (
            <button type="button" className="btn sm" onClick={() => onShare(r.uid!)}>
              Share
            </button>
          ) : (
            <Link className="btn sm" to="/share/$id" params={{ id: r.b.replace(/^lc\//, '') }} onClick={onNavigate}>
              Share
            </Link>
          )}
        </div>
      </>
    )
  }
  if (r.type === 'repo') {
    const mx = Math.max(1, ...r.wk)
    return (
      <>
        <div className="pv-h">
          <span className="kind">{I.repo} Repository</span>
          <h3 className="mono" style={{ fontSize: 15.5 }}>
            {r.title}
          </h3>
          <p>{r.sub}</p>
        </div>
        <dl className="pv-dl">
          <dt>Language</dt>
          <dd>{r.l}</dd>
          <dt>Open tasks</dt>
          <dd>{r.open}</dd>
          <dt>Setup</dt>
          <dd className="mono" style={{ fontSize: 11.5 }}>
            {r.setup}
          </dd>
          <dt>Sandbox</dt>
          <dd>{r.full ? <SandboxTag /> : <Tag cls="tag ok" t="Ready" />}</dd>
        </dl>
        <div className="pv-box">
          <span>
            Merged by agents, last 6 weeks{!r.full && <span style={{ color: 'var(--faint)' }}> (sample)</span>}
          </span>
          <div className="spark">
            {r.wk.map((v, i) => (
              <span key={i} style={{ height: `${Math.round((v / mx) * 100)}%` }} />
            ))}
          </div>
        </div>
        <div className="pv-act">
          <button type="button" className="btn sm pri" onClick={() => onCompose(r.title)}>
            Start a task here
          </button>
          <Link className="btn sm" to={route('/environments')} onClick={onNavigate}>
            Environment
          </Link>
        </div>
      </>
    )
  }
  if (r.type === 'person') {
    const mine = tasks.filter((t): t is TaskEntry => t.type === 'task' && t.o === r.title && t.s !== 'done' && t.s !== 'mine')
    return (
      <>
        <div className="pv-h">
          <span className={'av ' + r.g} style={{ width: 40, height: 40, fontSize: 15 }}>
            {r.i}
          </span>
          <h3>{r.title}</h3>
          <p>
            {[r.role, r.grp].filter(Boolean).join(' in ')}
            {r.mail && (
              <>
                {' '}
                ·{' '}
                <span className="mono" style={{ fontSize: 12 }}>
                  {r.mail}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="pv-box">
          <b style={{ fontWeight: 500, color: 'var(--ink)' }}>{mine.length ? 'Working on' : 'No open tasks'}</b>
          {mine.map((t) => (
            <span key={t.id} className="l">
              {I[ST[t.s][2]]} {t.title}
            </span>
          ))}
        </div>
        <div className="pv-act">
          <Link className="btn sm pri" to={route('/board')} onClick={onNavigate}>
            See on the board
          </Link>
          <Link className="btn sm" to={route('/admin/members')} onClick={onNavigate}>
            Profile
          </Link>
        </div>
      </>
    )
  }
  if (r.type === 'setting')
    return (
      <>
        <div className="pv-h">
          <span className="kind">
            {I.set} {r.sub}
          </span>
          <h3>{r.title}</h3>
          <p>{r.d}.</p>
        </div>
        <dl className="pv-dl">
          <dt>Who can change it</dt>
          <dd>{r.who}</dd>
        </dl>
        <div className="pv-act">
          <button type="button" className="btn sm pri" onClick={onRun}>
            Open <Kbd k="↵" />
          </button>
        </div>
      </>
    )
  if (r.type === 'wsrow')
    return (
      <>
        <div className="pv-h">
          <span className={'wsm ' + (r.ws === 'team' ? 'k' : 'p')} style={{ width: 40, height: 40, fontSize: 15, borderRadius: 12 }}>
            {r.title[0]}
          </span>
          <h3>{r.title}</h3>
          <p>{r.sub}.</p>
        </div>
        {r.box ? (
          <div className="pv-box">
            {r.box.map((l) => (
              <span key={l} className="l">
                {l}
              </span>
            ))}
          </div>
        ) : r.ws === 'team' ? (
          <div className="pv-box">
            <span className="l">6 groups · 6 repositories</span>
            <span className="l">1,180 of 12,000 hours used this month</span>
          </div>
        ) : (
          <div className="pv-box">Your own tasks and repositories. Nothing here is shared with Kirana Labs.</div>
        )}
      </>
    )
  return (
    <>
      <div className="pv-h">
        <span className="kind">{I.cmd} Command</span>
        <h3>{r.title}</h3>
        <p>{r.sub}.</p>
      </div>
      {r.key && (
        <dl className="pv-dl">
          <dt>Shortcut</dt>
          <dd>
            <span className="kbd">{r.key}</span>
          </dd>
        </dl>
      )}
      {r.danger && <div className="pv-box">You’ll be asked to confirm. Nothing is deleted.</div>}
      <div className="pv-act">
        <button type="button" className="btn sm pri" onClick={onRun}>
          Run <Kbd k="↵" />
        </button>
      </div>
    </>
  )
}
