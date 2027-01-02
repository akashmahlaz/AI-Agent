import { Link, useNavigate } from '@tanstack/react-router'
import { useState, type KeyboardEvent } from 'react'
import { G } from '@/app/org/data'
import { chooseRepos } from '@/lib/github'
import { cx } from '@/app/ui-kit/cx'
import { REVIEW, VIEW, needsAttention, type RepoInfo } from './repos.data'
import { ReposFrame, RepoIcon, WARN16, askedFor, canManage, canStartIn, type ReposApi } from './frame'
import { repoStore, useRepos } from './store'

// /repos: every repository the agents can work in, its groups, review rule,
// environment and activity, and the ones GitHub can see but aren't connected.

type Filter = 'all' | 'mine' | 'att'

export function Spark({ a, w = 86, h = 24 }: { a: number[]; w?: number; h?: number }) {
  const m = Math.max(...a) || 1
  const pts = a.map((v, i) => [(i / (a.length - 1)) * w, h - 2 - (v / m) * (h - 4)] as const)
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
  const last = pts[pts.length - 1]!
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <path d={`${d} L${w} ${h} L0 ${h}Z`} fill="var(--series)" opacity=".12" />
      <path d={d} fill="none" stroke="var(--series)" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.2" fill="var(--series)" />
    </svg>
  )
}

export function Env({ r }: { r: RepoInfo }) {
  if (r.env === 'ok')
    return (
      <span className="env ok">
        <i />
        <span>
          Healthy
          <small className="muted" style={{ fontSize: 12 }}>
            built {r.envWhen}
          </small>
        </span>
      </span>
    )
  if (r.env === 'fail')
    return (
      <span className="env fail">
        <i />
        <span>
          Setup failing<small style={{ fontSize: 12, opacity: 0.8 }}>{r.envWhen}</small>
        </span>
      </span>
    )
  return (
    <span className="env none">
      <i />
      <span>
        Not set up<small style={{ fontSize: 12 }}>default image</small>
      </span>
    </span>
  )
}

export function ReposList() {
  return <ReposFrame>{(api) => <ListBody api={api} />}</ReposFrame>
}

function ListBody({ api }: { api: ReposApi }) {
  const S = useRepos()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const V = VIEW[S.viewer]
  const inGroups = (r: RepoInfo, n: string) => (S.live ? !!S.live.extra[n]?.can : r.groups.some((g) => V.groups.includes(g)))
  const mine = (r: RepoInfo, n: string) => canStartIn(S, n, r.groups)
  const owner = canManage(S)
  const month = S.live ? new Date().toLocaleString(undefined, { month: 'long' }) : 'December'
  const all = Object.values(S.repos)
  const loading = api.state === 'loading'
  const error = api.state === 'error'
  const rows = Object.entries(S.repos).filter(
    ([n, r]) => (filter === 'all' || (filter === 'mine' ? inGroups(r, n) : needsAttention(r))) && n.includes(q.trim().toLowerCase()),
  )
  const open = (n: string) => void navigate({ to: '/repos/$name', params: { name: n } })
  const key = (e: KeyboardEvent<HTMLDivElement>, n: string) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      open(n)
    }
  }
  const tasks = all.reduce((a, r) => a + r.tasks, 0)
  const fail = all.filter((r) => r.env === 'fail').length
  const ns = all.filter((r) => r.env === 'none').length
  const none = all.filter((r) => r.review === 'none').length

  return (
    <div className="wrap">
      <div className="phead">
        <div className="tx">
          <h1>Repositories</h1>
          <p>Every repository the agents can work in, who can start tasks there, and how a change reaches its main branch. Click one to open its home.</p>
        </div>
      </div>
      <div className="strip">
        {loading ? (
          <>
            <span className="chipst sk" style={{ width: 110 }}>
              .
            </span>
            <span className="chipst sk" style={{ width: 150 }}>
              .
            </span>
            <span className="chipst sk" style={{ width: 130 }}>
              .
            </span>
          </>
        ) : (
          <>
            <span className="chipst">
              <b>{all.length}</b> connected
            </span>
            <span className="chipst">
              <b>{tasks}</b> tasks in {month}
            </span>
            {fail > 0 && (
              <span className="chipst r">
                <b>{fail}</b> environment failing
              </span>
            )}
            {ns > 0 && (
              <span className="chipst">
                <b>{ns}</b> not set up
              </span>
            )}
            {none > 0 && (
              <span className="chipst w">
                <b>{none}</b> skip human review
              </span>
            )}
          </>
        )}
      </div>
      <div className="tools">
        <div className="seg" role="group" aria-label="Show">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            All <span className="muted">{all.length}</span>
          </button>
          <button type="button" aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>
            Your groups
          </button>
          <button type="button" aria-pressed={filter === 'att'} onClick={() => setFilter('att')}>
            Needs attention
          </button>
        </div>
        {!S.live && (
        <div className="seg viewas" role="group" aria-label="See this page as">
          {(['me', 'ishaan'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={S.viewer === v}
              onClick={() => {
                repoStore.setViewer(v)
                api.toast(v === 'me' ? 'Back to your own view' : 'Showing what Ishaan Mehta, a Payments member, sees')
              }}
            >
              {v === 'me' ? 'You, owner' : 'As a member'}
            </button>
          ))}
        </div>
        )}
        <label className="srch">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <input className="inp" placeholder="Find a repository" aria-label="Find a repository" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="card">
        {loading ? (
          <div style={{ padding: '8px 0' }}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="sk" style={{ height: 46, margin: '10px 18px' }} />
            ))}
          </div>
        ) : (
          <>
            {error && (
              <div style={{ padding: '12px 12px 0' }}>
                <div className="errbox">
                  {WARN16}
                  <span>
                    {S.live
                      ? "GitHub didn't answer, so languages and descriptions are missing. Tasks keep running; connecting waits until GitHub is back."
                      : "GitHub didn't answer, so this list is from 10:42. Tasks keep running; connecting and disconnecting wait until GitHub is back."}
                  </span>
                  <span className="sp" />
                  <Retry
                    onDone={() => {
                      api.refetch()
                      api.setState('filled')
                    }}
                  />
                </div>
              </div>
            )}
            <div className="rl2">
              <div className="rr hd">
                <span>Repository</span>
                <span>Groups</span>
                <span>Review rule</span>
                <span>Environment</span>
                <span>Tasks · 30 days</span>
                <span className="lac">Last activity</span>
                <span />
              </div>
              {rows.length ? (
                rows.map(([n, r]) => {
                  const rv = REVIEW[r.review]
                  return (
                    <div
                      key={n}
                      className="rr"
                      role="link"
                      tabIndex={0}
                      aria-label={`Open ${n}`}
                      style={error ? { opacity: 0.7 } : undefined}
                      onClick={() => open(n)}
                      onKeyDown={(e) => key(e, n)}
                    >
                      <span className="rn">
                        <RepoIcon lang={r.lang} />
                        <span>
                          <b>{n}</b>
                          <small>
                            {r.lang} · {r.d}
                          </small>
                        </span>
                      </span>
                      <span className="gps">
                        {r.groups.map((g) => (
                          <span key={g} className="gp">
                            <i style={{ background: G[g].c }} />
                            {G[g].n}
                          </span>
                        ))}
                      </span>
                      <span className={cx('rv', r.review === 'none' && 'none')}>
                        {rv[0]}
                        <small>{r.rnote || rv[1]}</small>
                      </span>
                      <span className="envc">
                        <Env r={r} />
                      </span>
                      <span className="spk">
                        <Spark a={r.sp} />
                        <b>{r.tasks}</b>
                      </span>
                      <span className="la lac">
                        {r.last}
                        <small>{r.lastWhat}</small>
                      </span>
                      <span className="ra">
                        {mine(r, n) ? (
                          <Link
                            className="btn"
                            to="/chat"
                            title={inGroups(r, n) ? undefined : 'Owners can start tasks in every repository'}
                            onClick={(e) => e.stopPropagation()}
                          >
                            Start a task
                          </Link>
                        ) : askedFor(S, n) ? (
                          <span className="req">
                            <span className="spin" style={{ width: 10, height: 10, animationDuration: '2s' }} />
                            Requested
                          </span>
                        ) : (
                          <button
                            className="btn"
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              api.openReq(n)
                            }}
                          >
                            Request access
                          </button>
                        )}
                      </span>
                    </div>
                  )
                })
              ) : (
                <div className="empty">
                  No repositories match{q.trim() ? ` “${q.trim()}”` : ''}.{' '}
                  <button
                    className="btn sm ghost"
                    type="button"
                    onClick={() => {
                      setFilter('all')
                      setQ('')
                    }}
                  >
                    Show all
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <div className="blk mt">
        <h2>
          In GitHub, not connected <small>The GitHub App can see these, but agents can't work in them yet</small>
        </h2>
        <div className="card">
          {loading ? (
            <div className="sk" style={{ height: 46, margin: '12px 18px' }} />
          ) : error ? (
            <div className="empty">Can’t check GitHub for other repositories right now.</div>
          ) : (
            <>
              {S.nc.slice(0, 24).map(([n, d, l, arch]) => (
                <div key={n} className={cx('nc', arch && 'arch')}>
                  <RepoIcon lang={l} />
                  <span>
                    <b>{n}</b>
                    <small>
                      {l} · {d}
                    </small>
                  </span>
                  {arch ? (
                    <span className="tag">Archived</span>
                  ) : owner ? (
                    <button className="btn sm" type="button" onClick={() => api.openConnect(n)}>
                      Connect
                    </button>
                  ) : (
                    <span className="tag">Admins connect</span>
                  )}
                </div>
              ))}
              {S.nc.length > 24 && (
                <div className="nc">
                  <span>
                    <b>…and {S.nc.length - 24} more</b>
                    <small>Type a name in Connect a repository to find any of them.</small>
                  </span>
                </div>
              )}
              <div className="cfoot">
                <small>Don't see a repository? The GitHub App only sees the ones it was given on GitHub.</small>
                <button className="btn sm ghost" type="button" onClick={() =>
                    S.live?.manageUrl ? chooseRepos(S.live.manageUrl) : api.toast('Opens the GitHub App settings for kirana-labs on GitHub')
                  }>
                  Change on GitHub
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** "Try again": checks for a moment, then shows the page filled. */
export function Retry({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      className="btn sm"
      type="button"
      onClick={() => {
        setBusy(true)
        setTimeout(onDone, 900)
      }}
    >
      {busy ? (
        <>
          <span className="spin" />
          Checking
        </>
      ) : (
        'Try again'
      )}
    </button>
  )
}
