// The workspaces table: owner, members, hours against the pool, spend and
// drift for each workspace in the enterprise account.
import { Link } from '@tanstack/react-router'
import { fmt, money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { Square, Svg, Warn } from './bits'
import { MiniTicks } from './tiles'
import { poolOf, spendOf, totals, type Workspace } from './workspaces.data'

/** "1 looser · 1 changed · 2 stricter", or "Matches". */
export function DriftText({ w }: { w: Workspace }) {
  const v = Object.values(w.d)
  const u = v.filter((x) => x.dir === 'up').length
  const s = v.filter((x) => x.dir === 'sd').length
  const d = v.filter((x) => x.dir === 'down').length
  if (!u && !s && !d) return <span style={{ color: 'var(--add)' }}>Matches</span>
  const parts: React.ReactNode[] = []
  if (u) parts.push(<span key="u" style={{ color: 'var(--warn)' }}>{u} looser</span>)
  if (s) parts.push(s + ' changed')
  if (d) parts.push(d + ' stricter')
  return <>{parts.flatMap((p, i) => (i ? [' · ', p] : [p]))}</>
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

export function WorkspaceList({
  wss,
  share,
  error,
  retrying,
  onRetry,
  onOpen,
}: {
  wss: Workspace[]
  share: boolean
  error?: boolean
  retrying?: boolean
  onRetry: () => void
  onOpen: (w: Workspace) => void
}) {
  const T = totals(wss, share)
  return (
    <div className="card">
      {error && (
        <div style={{ padding: '12px 12px 0' }}>
          <div className="errbox">
            <Warn />
            <span>Kirana Labs Gulf didn't answer. Its numbers are from 09:40 today, and moves into or out of it are paused until it's back. Its tasks keep running.</span>
            <span className="sp" />
            <button className="btn sm" type="button" onClick={onRetry} disabled={retrying}>
              {retrying ? (
                <>
                  <span className="spin" />
                  Checking
                </>
              ) : (
                'Try again'
              )}
            </button>
          </div>
        </div>
      )}
      <div className="wsl">
        <div className="wr hd">
          <span>Workspace</span>
          <span>Owner</span>
          <span>Members</span>
          <span>Hours · December</span>
          <span className="sp2">Spend</span>
          <span className="dc">Drift from baseline</span>
          <span />
        </div>
        {wss.map((w, i) => {
          const pool = poolOf(w)
          const pct = Math.min(100, (w.hours / pool) * 100)
          const over = w.hours > pool
          const inner = (
            <>
              <span className="nm">
                <Square w={w} />
                <span>
                  <b>
                    {w.n}
                    {w.you && <span className="you">You are here</span>}
                  </b>
                  <small>
                    {w.sub} · {plural(w.groups.length, 'group', 'groups')} · {plural(w.repos.length, 'repository', 'repositories')}
                  </small>
                </span>
              </span>
              <span className="own">
                <Avatar name={w.owner} />
                <span>{w.owner}</span>
              </span>
              <span className="num mc">{w.members}</span>
              <span className="hb">
                <span>
                  {fmt(w.hours)} <span className="muted">of {fmt(pool)}</span>
                  {over && !share && (
                    <>
                      {' · '}
                      <span style={{ color: 'var(--warn)' }}>{fmt(w.hours - pool)} over</span>
                    </>
                  )}
                </span>
                <span className="bar">
                  <i className={over ? 'over' : undefined} style={{ width: pct + '%' }} />
                </span>
              </span>
              <span className="num sp2">{money(spendOf(w, i, T, share))}</span>
              <span className="mini dc">
                <MiniTicks list={[w]} />
                <span>
                  <DriftText w={w} />
                </span>
              </span>
              <Svg className="go">
                <path d="M6 3.5L10.5 8 6 12.5" />
              </Svg>
            </>
          )
          const style = error && w.id === 'gulf' ? { opacity: 0.55 } : undefined
          return w.you ? (
            <Link key={w.id} className="wr" to={route('/admin')} style={style}>
              {inner}
            </Link>
          ) : (
            <a
              key={w.id}
              className={cx('wr')}
              href={'#ws-' + w.id}
              style={style}
              onClick={(e) => {
                e.preventDefault()
                onOpen(w)
              }}
            >
              {inner}
            </a>
          )
        })}
      </div>
    </div>
  )
}

export const ListLoading = () => (
  <div className="card">
    <div style={{ padding: '8px 0' }}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sk sk-row" />
      ))}
    </div>
  </div>
)

export const ListOne = ({ name = 'Kirana Labs', ent = 'Kirana Group' }: { name?: string; ent?: string }) => (
  <div className="card">
    <div className="emptyent">
      <div className="ghosts" aria-hidden>
        <span className="wsq q1">{name[0]}</span>
        <i />
        <i />
      </div>
      <b>One workspace so far</b>
      <small>
        {name} is the only workspace in {ent}. A second workspace gets its own members, repositories and admins, and still follows the ten company rules below. People and repositories can move between them later.
      </small>
      <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Link className="btn pri" to={route('/workspace/new')}>
          Create a workspace
        </Link>
        <Link className="btn" to={route('/admin')}>
          Open {name} admin
        </Link>
      </div>
    </div>
  </div>
)
