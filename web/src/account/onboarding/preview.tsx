import { NAME } from '@/lib/brand'
import { BranchIcon, Check, GitHubIcon, Plus, SendArrow } from '../icons'
import { TEAM } from '../team'
import { langColor } from './onboarding.data'

export type Bump = 'me' | 'repo' | 'branch' | 'mode' | 'task'

interface Props {
  login: string | null
  /** Repositories for the sidebar; undefined while loading. */
  repos: { name: string; language?: string | null }[] | undefined
  repo: string | null
  /** The Planner's tool row: reading the repo, then done. */
  tool: { done: boolean; count?: number; defaultBranch: string; files?: number; stack?: string[] } | null
  heading: string
  line: string
  branch: string
  mode: string
  keyLabel: string
  task: string
  /** Set once the first task starts: the thread replaces the empty state. */
  run: { title: string; seconds: number } | null
  bumps: Partial<Record<Bump, number>>
}

const hl = (n: number | undefined, base: string) => (n ? `${base} hl` : base)

/** The product, reacting on the right as you set it up. */
export function Preview(p: Props) {
  const sendOn = p.task.trim().length >= 8
  return (
    <section className="right" aria-label="Preview of your workspace">
      <span className="label">
        <i />
        Your workspace, as you set it up
      </span>
      <div className={p.run ? 'pv run' : 'pv'}>
        <aside className="sd">
          <div className="brand">
            <span className="mark" />
            <span>{NAME}</span>
          </div>
          <div className="nt">
            <Plus />
            New task
          </div>
          <div className="grp">Running</div>
          <div>
            {p.run ? (
              <div key={p.bumps.task} className={hl(p.bumps.task, 'tk')}>
                <span className="spinx" />
                <span>
                  {p.run.title}
                  <small>{p.repo} · 4 agents</small>
                </span>
              </div>
            ) : (
              <div className="empty-t">No tasks yet</div>
            )}
          </div>
          <div className="grp">Repositories</div>
          <div>
            {p.login === null ? (
              <div className="empty-t">Connect GitHub to see them</div>
            ) : p.repos === undefined ? (
              <div className="empty-t">Loading…</div>
            ) : (
              p.repos.map((r, i) => (
                <div key={r.name} className={r.name === p.repo ? 'tk rp sel' : 'tk rp'}>
                  <i className="rdot" style={{ background: langColor(r.language, i) }} />
                  <span>{r.name}</span>
                </div>
              ))
            )}
          </div>
          <div key={p.bumps.me} className={hl(p.bumps.me, p.login ? 'me on' : 'me')}>
            <span className="av">{(p.login ?? 'A').charAt(0).toUpperCase()}</span>
            <div>
              <span>{p.login ?? 'Your account'}</span>
              <small>
                <i />
                <span>{p.login ? 'GitHub connected' : 'GitHub not connected'}</span>
              </small>
            </div>
          </div>
        </aside>
        <div className="mn">
          <div className="tp">
            <b>{p.run ? p.run.title : 'New task'}</b>
            <div className={p.run ? 'team on' : 'team'} aria-hidden="true">
              {TEAM.map((a, i) => (
                <span key={a.name} className={i === 0 ? `${a.tone} busy` : a.tone}>
                  {a.letter}
                </span>
              ))}
            </div>
          </div>
          <div className="stage">
            <div className="es">
              <h3>{p.heading}</h3>
              <p className="l">{p.line}</p>
              <div className="ctx">
                <span className={p.tool ? 'tool on' : 'tool'}>
                  {p.tool &&
                    (p.tool.done ? (
                      <>
                        <Check size={13} stroke={2.2} className="okc" />
                        {p.tool.files !== undefined ? (
                          <>
                            Read <b>{p.tool.files.toLocaleString('en-US')} files</b>
                            {p.tool.stack?.length ? ` · ${p.tool.stack.slice(0, 2).join(', ')}` : ''}
                          </>
                        ) : (
                          <>
                            Read <b>{p.tool.count ?? 0} branches</b> · default {p.tool.defaultBranch}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="spinx" />
                        Reading <b>files</b> in {p.repo}
                      </>
                    ))}
                </span>
              </div>
              <div className="cmp">
                <div className={p.task.trim() ? 'tx has' : 'tx'}>{p.task.trim() || 'Describe a task for the team'}</div>
                <div className="crow">
                  <span key={p.bumps.repo} className={hl(p.bumps.repo, p.repo ? 'chip' : 'chip dash')}>
                    <GitHubIcon size={12} />
                    {p.repo ? <b>{p.repo}</b> : <span>{p.login ? 'Pick a repository' : 'Connect GitHub'}</span>}
                  </span>
                  <span key={p.bumps.branch} className={hl(p.bumps.branch, p.branch ? 'chip mono' : 'chip dash mono')}>
                    <BranchIcon />
                    <b className={p.branch ? undefined : 'empty'}>{p.branch || 'branch'}</b>
                  </span>
                  <span className="sp" />
                  <span key={p.bumps.mode} className={hl(p.bumps.mode, 'chip')}>
                    <b>{p.mode}</b>
                    <span>{p.keyLabel}</span>
                  </span>
                  <span className={sendOn ? 'snd on' : 'snd'}>
                    <SendArrow size={14} />
                  </span>
                </div>
              </div>
            </div>
            <div className="thread">
              <div className="u">{p.task.trim()}</div>
              <div className="turn">
                <div className="who">
                  <span className="tg q1">P</span>
                  Planner
                </div>
                <span className="shimmer">Thinking… {p.run?.seconds ?? 1}s</span>
              </div>
            </div>
            <p className="hint2">Nothing reaches your repository until you open the pull request.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
