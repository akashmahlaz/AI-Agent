import { NAME } from '@/lib/brand'
import { Check, GitHubIcon, Plus, SendArrow } from '../icons'
import { INSTALL, langColor, type Place } from './onboarding.data'

export type Bump = 'me' | 'repo'

interface Props {
  login: string | null
  /** Repositories for the sidebar; undefined while loading. */
  repos: { name: string; language?: string | null }[] | undefined
  /** The model a task starts with, by name. */
  model: string | null
  /** Set on the last step: the terminal is shown in place of the browser. */
  place: Place
  bumps: Partial<Record<Bump, number>>
}

const hl = (n: number | undefined, base: string) => (n ? `${base} hl` : base)

/** The product, reacting on the right as you set it up. */
export function Preview(p: Props) {
  if (p.place === 'terminal')
    return (
      <section className="right" aria-label="Preview of love in a terminal">
        <span className="label">
          <i />
          love, in your terminal
        </span>
        <div className="tv" aria-hidden="true">
          <p>
            <i>$</i> {INSTALL}
          </p>
          <p>
            <i>$</i> love "the cart total is wrong with a coupon"
          </p>
          <p className="d">Read cart.py, tests/test_cart.py</p>
          <p>
            Update(cart.py) <em>+3</em> <del>−1</del>
          </p>
          <p>Bash(python -m pytest) · 24 passed</p>
          <p>The coupon was taken off after tax. It comes off before it now.</p>
          {p.model && <p className="d">{p.model}</p>}
        </div>
      </section>
    )
  return (
    <section className="right" aria-label="Preview of your workspace">
      <span className="label">
        <i />
        Your workspace, as you set it up
      </span>
      <div className="pv">
        <aside className="sd">
          <div className="brand">
            <span className="mark" />
            <span>{NAME}</span>
          </div>
          <div className="nt">
            <Plus />
            New task
          </div>
          <div className="grp">Repositories</div>
          <div>
            {p.login === null ? (
              <div className="empty-t">Connect GitHub to see them</div>
            ) : (
              p.repos?.map((r, i) => (
                <div key={r.name} className="tk rp">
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
            <b>New task</b>
          </div>
          <div className="stage">
            <div className="es">
              <h3>What are we building today?</h3>
              <p className="l">{p.login ? 'Pick a repository, or start something new.' : 'Start something new, or connect GitHub for your own code.'}</p>
              <div className="cmp">
                <div className="tx">Describe a task</div>
                <div className="crow">
                  <span key={p.bumps.repo} className={hl(p.bumps.repo, 'chip dash')}>
                    {p.login ? <Check size={12} stroke={2.2} /> : <GitHubIcon size={12} />}
                    <span>{p.login ? 'Pick a repository' : 'New project'}</span>
                  </span>
                  <span className="sp" />
                  {p.model && (
                    <span className="chip">
                      <b>{p.model}</b>
                    </span>
                  )}
                  <span className="snd">
                    <SendArrow size={14} />
                  </span>
                </div>
              </div>
            </div>
            <p className="hint2">Nothing reaches your repository until you open the pull request.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
