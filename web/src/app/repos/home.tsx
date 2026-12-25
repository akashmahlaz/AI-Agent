import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { G, MEMBERS, WORKSPACE } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Avatar, avatarTone, initials } from '@/app/ui-kit/avatar'
import { KitLayer } from '@/app/ui-kit/layer'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { VIEW, dotsFor, gatesFor, langColor, replayFor, rulesFor, type Dot, type RepoInfo, type Replay } from './repos.data'
import { Mono, ReposFrame, RepoIcon, WARN16, type ReposApi } from './frame'
import { Retry } from './list'
import { repoStore, useRepos } from './store'

// /repos/$name: a repository's home. Its special moment is the path to main:
// five gates every change passes, the tasks on their way as dots, and a
// replay of one merged change walking through them.

const CHECK = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const MERGED = (s: number, className?: string) => (
  <svg className={className} width={s} height={s} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
    <circle cx="4" cy="3.5" r="1.6" />
    <circle cx="4" cy="12.5" r="1.6" />
    <circle cx="12" cy="8" r="1.6" />
    <path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" />
  </svg>
)
const PLAY = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
    <path d="M4.5 2.8v10.4L13 8z" />
  </svg>
)

export function RepoHome({ name }: { name: string }) {
  return <ReposFrame home={name}>{(api) => (api.state === 'loading' ? <ListLoading /> : <HomeBody name={name} api={api} />)}</ReposFrame>
}

/** Loading always shows the list's skeleton, as in the design. */
function ListLoading() {
  return (
    <div className="wrap">
      <div className="phead">
        <div className="tx">
          <h1>Repositories</h1>
          <p>Every repository the agents can work in, who can start tasks there, and how a change reaches its main branch. Click one to open its home.</p>
        </div>
      </div>
      <div className="strip">
        {[110, 150, 130].map((w) => (
          <span key={w} className="chipst sk" style={{ width: w }}>
            .
          </span>
        ))}
      </div>
      <div className="card">
        <div style={{ padding: '8px 0' }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="sk" style={{ height: 46, margin: '10px 18px' }} />
          ))}
        </div>
      </div>
    </div>
  )
}

function HomeBody({ name, api }: { name: string; api: ReposApi }) {
  const S = useRepos()
  const navigate = useNavigate()
  const r = S.repos[name]
  const [missing] = useState(!r)
  useEffect(() => {
    if (r) return
    if (missing) api.toast('That repository isn’t connected')
    void navigate({ to: '/repos', search: (p: Record<string, unknown>) => p as never })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r])
  if (!r) return null
  return <Home key={name} n={name} r={r} api={api} />
}

function Home({ n, r, api }: { n: string; r: RepoInfo; api: ReposApi }) {
  const S = useRepos()
  const V = VIEW[S.viewer]
  const mine = V.owner || r.groups.some((g) => V.groups.includes(g))
  const lead = G[r.groups[0]!].lead
  const gates = gatesFor(n, r)
  const dots = dotsFor(n, r)
  const replay = replayFor(n, r, lead)
  const [menu, setMenu] = useState(false)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menu])

  return (
    <div className="wrap">
      <Link className="back" to="/repos" search={(p: Record<string, unknown>) => p as never}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
          <path d="M10 3.5L5.5 8l4.5 4.5" />
        </svg>
        Repositories
      </Link>
      <div className="rhead">
        <RepoIcon lang={r.lang} />
        <div className="tx">
          <h1>{n}</h1>
          <div className="meta">
            <span>
              <i style={{ width: 9, height: 9, borderRadius: '50%', background: langColor(r.lang), display: 'inline-block' }} />
              {r.lang}
            </span>
            <span>{r.d}</span>
            <span className="mono" style={{ fontSize: 12.5 }}>
              github.com/{WORKSPACE.githubOrg}/{n}
            </span>
            <span>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                <circle cx="4.5" cy="3.5" r="1.6" />
                <circle cx="4.5" cy="12.5" r="1.6" />
                <path d="M4.5 5v6" />
              </svg>
              <span className="mono" style={{ fontSize: 12.5 }}>
                main
              </span>
            </span>
          </div>
        </div>
        <div className="acts">
          {mine ? (
            <Link className="btn pri" to="/chat">
              Start a task here
            </Link>
          ) : S.requested[S.viewer][n] ? (
            <span className="btn" aria-disabled="true" style={{ opacity: 0.6 }}>
              Access requested
            </span>
          ) : (
            <button className="btn pri" type="button" onClick={() => api.openReq(n)}>
              Request access
            </button>
          )}
          <Link className="btn" to="/agents">
            Rules
          </Link>
          <Link className="btn" to="/environments">
            Environment
          </Link>
          <button
            className="iconbtn"
            type="button"
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menu}
            style={{ border: '1px solid var(--line2)', width: 34, height: 34 }}
            onClick={(e) => {
              e.stopPropagation()
              setMenu((m) => !m)
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
              <circle cx="3.5" cy="8" r="1.3" />
              <circle cx="8" cy="8" r="1.3" />
              <circle cx="12.5" cy="8" r="1.3" />
            </svg>
          </button>
          <div className={cx('menu2', menu && 'open')} role="menu">
            <button className="opt" role="menuitem" type="button" onClick={() => api.toast('Opens github.com/kirana-labs/' + n)}>
              Open on GitHub
            </button>
            <Link className="opt" role="menuitem" to={route('/admin/policies')}>
              Change who can use it
            </Link>
            {V.owner && (
              <>
                <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '4px 0' }} />
                <button className="opt" role="menuitem" type="button" style={{ color: 'var(--del)' }} onClick={() => api.openDisc(n)}>
                  Disconnect
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      {api.state === 'error' && (
        <div className="errbox" style={{ marginBottom: 16, background: 'var(--warnbg)', color: 'var(--warn)' }}>
          {WARN16}
          <span>GitHub didn't answer, so pull requests and branches here are from 10:42. Tasks keep running in their sandboxes.</span>
          <span className="sp" />
          <Retry onDone={() => api.setState('filled')} />
        </div>
      )}
      {r.env === 'fail' && (
        <div className="errbox" style={{ marginBottom: 16 }}>
          {WARN16}
          <span>
            New tasks in {n} are waiting: setup has failed {r.envWhen} because <span className="mono">proxy.golang.org</span> isn't on the Payments network
            allowlist.
          </span>
          <span className="sp" />
          <Link className="btn sm" to="/environments">
            Fix in Environments
          </Link>
        </div>
      )}
      <Path n={n} gates={gates} dots={dots} replay={replay} />
      <div className="hcols mt">
        <div className="hcol">
          <div className="blk">
            <h2>
              Tasks <small>{r.tasks} in December</small>
              <span className="sp" />
              <Link className="btn sm" to={route('/board')}>
                Board
              </Link>
            </h2>
            <div className="card">
              <Tasks r={r} />
            </div>
          </div>
          <div className="blk">
            <h2>
              Pull requests from the agents <small>{r.prs.length || 'None yet'}</small>
            </h2>
            <div className="card">
              {r.prs.length ? (
                r.prs.map(([no, t, s, m]) => (
                  <div key={no} className="pr">
                    <span className={cx('st', s === 'merged' && 'mg', s === 'closed' && 'cl')}>
                      {s === 'merged' ? (
                        MERGED(16)
                      ) : s === 'closed' ? (
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                          <circle cx="4" cy="3.5" r="1.6" />
                          <circle cx="4" cy="12.5" r="1.6" />
                          <path d="M4 5v6M10 4l4 4M14 4l-4 4" />
                        </svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                          <circle cx="4" cy="3.5" r="1.6" />
                          <circle cx="4" cy="12.5" r="1.6" />
                          <circle cx="12" cy="12.5" r="1.6" />
                          <path d="M4 5v6M12 11V6.5c0-1.5-1-2.5-2.5-2.5H8" />
                        </svg>
                      )}
                    </span>
                    <span>
                      <b>{t}</b>{' '}
                      <span className="muted mono" style={{ fontSize: 12 }}>
                        {no}
                      </span>
                      <small>{m}</small>
                    </span>
                    {s === 'open' ? (
                      <Link className="btn sm" to={route('/review/sample')}>
                        Review
                      </Link>
                    ) : (
                      <span className={cx('tag', s !== 'merged' && 'red')}>{s === 'merged' ? 'Merged' : 'Closed'}</span>
                    )}
                  </div>
                ))
              ) : (
                <div className="empty">Pull requests the agents open here show up in this list.</div>
              )}
            </div>
          </div>
          <div className="blk">
            <h2>
              Rules for the agents <small>{n}/AGENTS.md</small>
              <span className="sp" />
              <Link className="btn sm" to="/agents">
                Edit
              </Link>
            </h2>
            <div className="card">
              <pre className="rules">
                {rulesFor(n, r)
                  .split('\n')
                  .map((l, i) => (
                    <span key={i}>
                      {i > 0 && '\n'}
                      {l.startsWith('#') ? (
                        <span className="h">{l}</span>
                      ) : (
                        l.split(/(`[^`]+`)/).map((p, j) =>
                          p.startsWith('`') && p.length > 1 ? (
                            <span key={j} className="c">
                              {p}
                            </span>
                          ) : (
                            p
                          ),
                        )
                      )}
                    </span>
                  ))}
              </pre>
            </div>
          </div>
        </div>
        <div className="hcol">
          <div className="blk">
            <h2>Environment</h2>
            <div className="card">
              <EnvCard n={n} r={r} />
            </div>
          </div>
          <div className="blk">
            <h2>
              Who can start tasks <small>{r.groups.reduce((a, g) => a + MEMBERS.filter((m) => m.groups.includes(g)).length, 0)} people</small>
            </h2>
            <div className="card who2">
              {r.groups.map((g) => {
                const ms = MEMBERS.filter((m) => m.groups.includes(g))
                return (
                  <div key={g} className="wg">
                    <span>
                      <b>
                        <i style={{ width: 8, height: 8, borderRadius: 2, background: G[g].c }} />
                        {G[g].n}
                      </b>
                      <small>
                        {ms.length} people · led by {G[g].lead}
                      </small>
                    </span>
                    <span className="stack">
                      {ms.slice(0, 5).map((m) => (
                        <Avatar key={m.n} name={m.n} size="sm" />
                      ))}
                    </span>
                  </div>
                )
              })}
              <div className="wg" style={{ borderTop: '1px solid var(--line)' }}>
                <span>
                  <small>Viewers and owners can watch tasks here. Owners and admins can change who starts them in Policies.</small>
                </span>
              </div>
              {(V.owner ? r.reqs : []).map(([w, g, why, t]) => (
                <div key={w} className="areq">
                  <Avatar name={w} />
                  <div>
                    <p>
                      <b>{w}</b> from {g} asked to start tasks here
                    </p>
                    <small>
                      “{why}” · {t}
                    </small>
                  </div>
                  <div className="acts">
                    <button
                      className="btn sm pri"
                      type="button"
                      onClick={() => {
                        repoStore.answer(n, w)
                        api.toast(`${w} can start tasks in ${n} until January 24`)
                      }}
                    >
                      Allow for 30 days
                    </button>
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => {
                        repoStore.answer(n, w)
                        api.toast(`Declined. ${w.split(' ')[0]} gets a note in their inbox.`)
                      }}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="blk">
            <h2>Protected branches</h2>
            <div className="card">
              {r.prot.map(([b, s]) => (
                <div key={b} className="pb">
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ color: 'var(--faint)' }} aria-hidden>
                    <rect x="3" y="7" width="10" height="7" rx="2" />
                    <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
                  </svg>
                  <code>{b}</code>
                  <small>{s === 'Workspace' ? 'Workspace policy' : s + ' group'}</small>
                </div>
              ))}
              <div className="cfoot">
                <small>
                  Agents push only to <span className="mono">lc/</span> branches. A person merges into these.
                </small>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The path to main: five gates, the tasks on their way, and the replay. */
function Path({ n, gates, dots, replay }: { n: string; gates: ReturnType<typeof gatesFor>; dots: Dot[]; replay: Replay | null }) {
  const [sel, setSel] = useState<number | null>(null)
  const [play, setPlay] = useState<{ step: number; done: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [tip, setTip] = useState<{ d: Dot; left: number; top: number } | null>(null)
  const gatesRef = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const runReplay = () => {
    if (!replay) return
    timers.current.forEach(clearTimeout)
    timers.current = []
    const vertical = (gatesRef.current?.offsetWidth ?? 1000) < 600
    const step = reducedMotion() ? 200 : 1300
    const f = fill.current
    setSel(null)
    setBusy(true)
    setPlay({ step: -1, done: false })
    if (f) {
      f.style.transition = 'none'
      f.style.width = ''
      f.style.height = ''
      f.style[vertical ? 'height' : 'width'] = '0'
      void f.offsetWidth
      f.style.transition = ''
    }
    replay.steps.forEach((_, i) =>
      timers.current.push(
        setTimeout(() => {
          setPlay({ step: i, done: false })
          if (f) f.style[vertical ? 'height' : 'width'] = (i / 4) * 100 + '%'
        }, i * step),
      ),
    )
    timers.current.push(
      setTimeout(() => {
        setPlay({ step: replay.steps.length, done: true })
        setBusy(false)
      }, replay.steps.length * step),
    )
  }

  const gateCls = (i: number, bad: boolean) => {
    if (!play) return cx('gate', bad && 'bad', sel === i && 'sel')
    if (play.done) return cx('gate', bad && 'bad', 'passed')
    return cx('gate', bad && 'bad', i === play.step && 'on', i < play.step && 'passed')
  }
  const foot = !play ? (
    <>
      {dots.length ? (
        <>
          <b>
            {dots.length} {dots.length > 1 ? 'tasks' : 'task'}
          </b>{' '}
          on the way to main right now.
        </>
      ) : (
        'No tasks on the way right now.'
      )}
      {replay && (
        <>
          {' '}
          Replay{' '}
          <b>
            {replay.pr} {replay.t}
          </b>{' '}
          to watch one change pass every gate.
        </>
      )}
    </>
  ) : play.done ? (
    <>
      <b>
        {replay!.pr} {replay!.t}
      </b>{' '}
      reached main in {replay!.pr === '#479' ? '1 hour 10 minutes' : 'about an hour'}, through all five gates.
    </>
  ) : play.step >= 0 ? (
    <>
      <b>
        {replay!.pr} {replay!.t}
      </b>{' '}
      · {replay!.steps[play.step]![0]} · {replay!.steps[play.step]![1]}
    </>
  ) : null

  return (
    <div className={cx('card path', play && 'replaying')}>
      <div className="phd">
        <div className="tx">
          <b>How a change reaches main in {n}</b>
          <p>Five gates, in this order, for every task. The dots are tasks on their way now; hover one to see where it is.</p>
        </div>
        {replay && (
          <button className="btn sm" type="button" disabled={busy} onClick={runReplay}>
            {PLAY}
            {play?.done ? 'Replay again' : `Replay ${replay.pr}`}
          </button>
        )}
      </div>
      <div className="gates" ref={gatesRef}>
        <span className="rail" aria-hidden>
          <span className="fill" ref={fill} />
        </span>
        {gates.map((g, i) => {
          const here = dots.filter((d) => d.g === i)
          return (
            <div key={i} className={gateCls(i, g.s[0] === 'r')}>
              <div className="lane2">
                {here.map((d) => {
                  const show = (el: HTMLElement) => {
                    const b = el.getBoundingClientRect()
                    setTip({ d, left: Math.max(8, Math.min(innerWidth - 250, b.left - 100)), top: b.top - 62 })
                  }
                  return (
                    <span
                      key={d.t}
                      className={cx('tdot av', avatarTone(d.w), d.cls)}
                      tabIndex={0}
                      onMouseEnter={(e) => show(e.currentTarget)}
                      onFocus={(e) => show(e.currentTarget)}
                      onMouseLeave={() => setTip(null)}
                      onBlur={() => setTip(null)}
                    >
                      {initials(d.w)}
                    </span>
                  )
                })}
              </div>
              <span className="gnode" aria-hidden />
              <button
                className="gcard"
                type="button"
                aria-expanded={!play && sel === i}
                onClick={() => {
                  if (play && !play.done) return
                  setPlay(null)
                  setSel((s) => (s === i ? null : i))
                }}
              >
                <span className="gk">
                  <span>{i + 1} of 5</span>
                  {here.length > 0 && <span>{here.length} here</span>}
                </span>
                <b>{g.t}</b>
                <p>
                  <Mono text={g.p} />
                </p>
                <span className={cx('gs', g.s[0] !== 'ok' && g.s[0])}>
                  {g.s[0] === 'ok' ? (
                    CHECK
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                      <path d="M8 2l6.5 11.5h-13z" />
                      <path d="M8 6.5v3" />
                    </svg>
                  )}
                  {g.s[1]}
                </span>
                <span className="stamp">
                  {replay && (
                    <>
                      <small>{replay.steps[i]![0]}</small>
                      {replay.steps[i]![1]}
                    </>
                  )}
                </span>
              </button>
            </div>
          )
        })}
      </div>
      <div className={cx('gdetail', !play && sel != null && 'on')}>
        {sel != null && (
          <div className="in">
            <b>{gates[sel]!.t}</b>
            <ul>
              {gates[sel]!.more.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="pfoot">
        <span className="tw">{foot}</span>
      </div>
      <KitLayer>
        <div className={cx('repos-tipx', tip && 'on')} role="tooltip" style={tip ? { left: tip.left, top: tip.top } : undefined}>
          {tip && (
            <>
              <b>{tip.d.t}</b>
              {tip.d.w} · <span>{tip.d.st}</span>
            </>
          )}
        </div>
      </KitLayer>
    </div>
  )
}

function Tasks({ r }: { r: RepoInfo }) {
  if (!r.running.length && !r.ready.length && !r.done.length) return <div className="empty">No tasks yet. The first task here sets up the environment as it goes.</div>
  const ags = (
    <span className="ags">
      <i className="p1">P</i>
      <i className="p2">C</i>
      <i className="p3">T</i>
      <i className="p4">R</i>
    </span>
  )
  return (
    <>
      {r.running.length > 0 && <div className="grp">Running</div>}
      {r.running.map(([t, w, m]) => (
        <Link key={t} className="tk" to="/chat">
          <span className="spin" />
          <span>
            <b>{t}</b>
            <small>
              {w} · {ags}
            </small>
          </span>
          <span className="m">{m}</span>
        </Link>
      ))}
      {r.ready.length > 0 && <div className="grp">Ready for review</div>}
      {r.ready.map(([t, w, a, d]) => (
        <Link key={t} className="tk" to={route('/review/sample')}>
          <span className="dotg" />
          <span>
            <b>{t}</b>
            <small>{w}</small>
          </span>
          <span className="m">
            <span className="a">{a}</span> <span className="d">{d}</span>
          </span>
        </Link>
      ))}
      {r.done.length > 0 && <div className="grp">Recent</div>}
      {r.done.map(([t, w, m]) => (
        <Link key={t} className="tk" to="/chat">
          {MERGED(14, 'merged')}
          <span>
            <b>{t}</b>
            <small>{w} · merged</small>
          </span>
          <span className="m">{m}</span>
        </Link>
      ))}
    </>
  )
}

function EnvCard({ n, r }: { n: string; r: RepoInfo }) {
  if (r.env === 'none')
    return (
      <div className="envh">
        <div className="top2">
          <span className="big none">
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <rect x="2" y="3" width="12" height="10" rx="2" strokeDasharray="2 2" />
            </svg>
          </span>
          <span>
            <b>Not set up</b>
            <small>Tasks use the default {r.stack} image and install what they need each time.</small>
          </span>
        </div>
        <Link className="btn" to="/environments">
          Set up the environment
        </Link>
      </div>
    )
  const builds = Array.from({ length: 24 }, (_, i) => (r.env === 'fail' && i > 20) || (i === 7 && n === 'kirana-app'))
  return (
    <div className="envh">
      <div className="top2">
        <span className={'big ' + r.env}>
          {r.env === 'ok' ? (
            CHECK
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          )}
        </span>
        <span>
          <b>{r.env === 'ok' ? 'Healthy' : 'Setup failing'}</b>
          <small>{r.env === 'ok' ? 'Last built ' + r.envWhen : 'Failing ' + r.envWhen + ' · last good build Dec 23'}</small>
        </span>
      </div>
      <div className="kv">
        <div>
          <small>Image</small>
          <b>{r.size}</b>
        </div>
        <div>
          <small>Cache hit</small>
          <b>{r.hit}%</b>
        </div>
        <div>
          <small>Services</small>
          <b style={{ fontSize: 12 }}>{r.stack.split(', ').slice(1).join(', ') || 'none'}</b>
        </div>
      </div>
      <div>
        <small className="muted" style={{ fontSize: 12 }}>
          Last 24 builds
        </small>
        <div className="builds" aria-hidden>
          {builds.map((f, i) => (
            <i key={i} className={f ? 'f' : undefined} style={{ height: `${40 + ((i * 37) % 60)}%` }} />
          ))}
        </div>
      </div>
      {r.env === 'fail' && (
        <div className="warnbox">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ marginTop: 2 }} aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
          </svg>
          <span>
            <b style={{ fontWeight: 500 }}>go mod download</b> can’t reach <span className="mono">proxy.golang.org</span>. Allow it for this repository, or ask
            Payments to add it to their allowlist.
          </span>
        </div>
      )}
    </div>
  )
}
