import { Link } from '@tanstack/react-router'
import type { KeyboardEvent, ReactNode } from 'react'
import { NAME } from '@/lib/brand'
import { route } from '@/app/org/routes'
import { cx } from '@/app/ui-kit/cx'
import { ANY, APPR, AGS, RES, TRIG, cap, type Automation, type RunResult } from './automations.data'
import { Ags, SRC_ICON } from './icons'

// One automation in the list: its header (source, title, the sentence, the
// repository, agents and approver, the last runs, the switch) and, when
// open, its instructions, limits, recent runs and actions.

const mono = (s: string) => <span className="mono">{s}</span>
const isRef = (b: string) => b === 'main' || b === 'develop' || b.startsWith('release')

/** "When an issue gets the label agent:fix in kirana-app, the whole team starts from main, and Meera Iyer approves it…" */
function Sentence({ a }: { a: Automation }) {
  const [pre, code, post] = TRIG[a.trig].plain(a.p, NAME)
  const G = AGS[a.ag]
  return (
    <span className="sent">
      {pre}
      <code>{code}</code>
      {post} in {a.repo === ANY ? 'any repository' : mono(a.repo)}, {G[0]} {G[1]} from {isRef(a.br) ? mono(a.br) : a.br}, and{' '}
      {APPR[a.appr].t} approves it before the pull request opens.
    </span>
  )
}

// Without a task of its own a result links to the page that explains it (the sample review only in development).
const RUN_LINK: Record<RunResult, string | null> = { ok: import.meta.env.DEV ? '/review/sample' : '/board', wait: '/inbox', fail: '/environments', run: '/board', skip: null }

function ResultLink({ r, task, why }: { r: RunResult; task?: string; why?: string }) {
  const body: ReactNode = (
    <>
      {r === 'run' ? <span className="spin" /> : <i />}
      {r === 'skip' && why ? `Skipped: ${why}` : RES[r]}
    </>
  )
  // A real run links to its own task.
  if (task && (r === 'ok' || r === 'wait'))
    return (
      <Link className={'res ' + r} to="/review/$id" params={{ id: task }}>
        {body}
      </Link>
    )
  if (task && r === 'run')
    return (
      <Link className={'res ' + r} to="/chat/$id" params={{ id: task }}>
        {body}
      </Link>
    )
  const to = RUN_LINK[r]
  return to ? (
    <Link className={'res ' + r} to={route(to)}>
      {body}
    </Link>
  ) : (
    <a className={'res ' + r} href="#">
      {body}
    </a>
  )
}

const svg13 = { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true } as const

export function AutoCard({
  a,
  open,
  flash,
  reconnecting,
  onToggleOpen,
  onSwitch,
  onAct,
}: {
  a: Automation
  open: boolean
  flash: boolean
  reconnecting: boolean
  onToggleOpen: () => void
  onSwitch: (on: boolean) => void
  onAct: (act: 'edit' | 'dup' | 'del' | 'run' | 'reconnect') => void
}) {
  const T = TRIG[a.trig]
  const A = APPR[a.appr]
  const title = T.short(a.p, NAME)
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault()
      onToggleOpen()
    }
  }
  return (
    <article className={cx('au', !a.on && 'off', open && 'open', flash && 'flash')}>
      <div className="ah" role="button" tabIndex={0} aria-expanded={open} onClick={onToggleOpen} onKeyDown={key}>
        <span className={'src ' + T.src}>{SRC_ICON[T.ic]}</span>
        <div className="tt">
          <b>
            {title}
            {a.attn && (
              <span className="tag red">
                <i />
                Needs attention
              </span>
            )}
            {!a.on && <span className="tag">Paused</span>}
          </b>
          <Sentence a={a} />
          <span className="am">
            {a.repo === ANY ? 'All repositories' : mono(a.repo)}
            <span className="dot" />
            <Ags set={a.ag} />
            <span className="dot" />
            <span className="appr">
              <span className={'av ' + A.g}>{A.av}</span>
              {cap(A.t.replace(/^the /, ''))}
            </span>
          </span>
        </div>
        <div className="rcol">
          <div className="runs" aria-hidden>
            {a.runs.slice(-12).map((r, i) => (
              <i key={i} className={r} />
            ))}
          </div>
          <div className="runs-l">{a.on ? `${a.week} run${a.week === 1 ? '' : 's'} this week` : 'Paused Dec 18'}</div>
        </div>
        <input
          type="checkbox"
          className="sw"
          checked={a.on}
          aria-label={`Turn on ${title}`}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onSwitch(e.target.checked)}
        />
      </div>
      <div className="ad">
        {a.attn && (
          <div className="callout red" style={{ marginTop: 14 }}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 1 }} aria-hidden>
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.8v3.6M8 10.8v.2" />
            </svg>
            <span>
              <b>Jira stopped sending events at 08:12.</b> Its access token was revoked. Two events are waiting and will run, in order, when Jira is
              reconnected.
            </span>
            <button type="button" className="btn sm" disabled={reconnecting} onClick={() => onAct('reconnect')}>
              {reconnecting ? (
                <>
                  <span className="spin" />
                  Reconnecting
                </>
              ) : (
                'Reconnect Jira'
              )}
            </button>
          </div>
        )}
        <div className="adg">
          <div>
            <span className="lab2">Instructions</span>
            <div className="instr">{a.instr}</div>
            <span className="lab2">Limits</span>
            <div className="guards">
              <div>
                <svg {...svg13}>
                  <circle cx="8" cy="8" r="5.8" />
                  <path d="M8 4.8V8l2.2 1.6" />
                </svg>
                At most {a.max} run{a.max === 1 ? '' : 's'} a day; each stops after {a.hrs} hour{a.hrs === 1 ? '' : 's'}.
              </div>
              {a.dup && (
                <div>
                  <svg {...svg13}>
                    <rect x="2.5" y="4.5" width="8" height="9" rx="1.5" />
                    <path d="M5.5 2.5h7a1 1 0 011 1v7" />
                  </svg>
                  Skips an item that already has an open task.
                </div>
              )}
              <div>
                <svg {...svg13}>
                  <rect x="3" y="7" width="10" height="7" rx="1.6" />
                  <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
                </svg>
                <span>
                  Works offline in the{' '}
                  <Link className="lnk" to="/environments">
                    {a.repo === ANY ? "repository's" : a.repo} environment
                  </Link>
                  .
                </span>
              </div>
            </div>
          </div>
          <div>
            <span className="lab2">Recent runs</span>
            <table className="tbl rtbl" style={{ margin: '0 -18px', width: 'calc(100% + 36px)' }}>
              <tbody>
                {a.recent.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <div className="ev">
                        <span>{r[1]}</span>
                        <small>
                          {r[0]} · {r[2]}
                        </small>
                      </div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <ResultLink r={r[3]} task={r[4]} why={r[5]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="afoot">
          <small className="muted" style={{ fontSize: 12.5 }}>
            Made by {a.by} · {a.at}
          </small>
          <span className="sp" />
          {a.trig === 'cron' && (
            <button type="button" className="btn sm" onClick={() => onAct('run')}>
              <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
                <path d="M4.5 2.8v10.4L13 8z" />
              </svg>
              Run now
            </button>
          )}
          <button type="button" className="btn sm" onClick={() => onAct('dup')}>
            Duplicate
          </button>
          <button type="button" className="btn sm" onClick={() => onAct('edit')}>
            Edit
          </button>
          <button type="button" className="btn sm red" onClick={() => onAct('del')}>
            Delete
          </button>
        </div>
      </div>
    </article>
  )
}

/** The first load's three skeleton rows. */
export function Skeleton() {
  return (
    <>
      {[1, 2, 3].map((k) => (
        <div key={k} className="au">
          <div className="ah" style={{ cursor: 'default' }}>
            <span className="src sk" />
            <div className="tt">
              <b className="sk" style={{ width: '38%', height: 16 }} />
              <span className="sk" style={{ width: '82%', height: 13, marginTop: 4 }} />
              <span className="sk" style={{ width: '46%', height: 13, marginTop: 6 }} />
            </div>
            <span />
            <span className="sk" style={{ width: 36, height: 21, borderRadius: 999 }} />
          </div>
        </div>
      ))}
    </>
  )
}
