import { cx } from '@/app/ui-kit/cx'
import { AV_TONES, HOST, emails, n0, validE, type GroupOpt } from './workspace-new.data'
import { Check, RepoIcon, Shield } from './icons'

/** Which part of the picture settles (a soft glow) after its step is answered. */
export type SettleTarget = 'wt' | 'groups' | 'repos' | 'foot' | 'frame'

export interface ArtProps {
  name: string
  slug: string
  groups: { g: GroupOpt; e: string }[]
  repos: { name: string; colors: string[] }[]
  seats: number
  planOn: boolean
  trial: boolean
  price: number
  chips: string[]
  rulesOn: boolean
  lights: boolean
  /** The group or repository added last: it pops in. */
  pop: string | null
  settled: SettleTarget | null
  capText: string
  capDone: boolean
  built: boolean[]
}

/** The workspace address with the part you typed in bold, as in the picture's address bar. */
export function Address({ slug }: { slug: string }) {
  return (
    <>
      {HOST}
      {slug ? <b>{slug}</b> : <span style={{ opacity: 0.5 }}>your-company</span>}
    </>
  )
}

const offChip = (c: string) => /^no |open$/.test(c)

/** The workspace that assembles itself on the right as each step is answered. */
export function Art(p: ArtProps) {
  const nm = p.name.trim()
  const ghostGroups = Math.max(0, 3 - p.groups.length)
  const shown = p.repos.slice(0, 6)
  const more = p.repos.length > 6
  const ghostRepos = Math.max(0, 4 - shown.length - (more ? 1 : 0))
  const builtN = p.built.filter(Boolean).length
  const st = (t: SettleTarget) => (p.settled === t ? 'built' : undefined)
  return (
    <aside className="au-art" aria-label="Your workspace, as you set it up">
      <div className={cx('stage', p.lights && 'lights')}>
        <div className={cx('cap', p.capDone && 'done')}>
          <span className="spin" aria-hidden="true" />
          <Check size={15} stroke={2} className="ok" />
          <span key={p.capText} className="tx in">
            {p.capText}
          </span>
          <span className="pc">{p.lights ? '5 of 5 in place' : `${builtN} of 5 in place`}</span>
        </div>
        <div className={cx('frame', p.rulesOn && 'guard', st('frame'))}>
          <span className="shieldtag">
            <Shield />
            <span>{p.rulesOn ? `${p.chips.length} rules set` : 'Rules not set'}</span>
          </span>
          <div className="win">
            <div className={cx('wt', st('wt'))}>
              <span className="mark" />
              <span className={cx('wn', !nm && 'ghost')}>{nm || 'Your company'}</span>
              <span className={cx('plan', !p.planOn && 'ghost')}>{p.planOn ? (p.trial ? 'Trial' : 'Team') : 'Plan'}</span>
              <span className="url">
                <Address slug={p.slug} />
              </span>
            </div>
            <div className="wb">
              <div className="ws">
                <div className="wl">
                  <span>Groups</span>
                  <span>{p.groups.length || ''}</span>
                </div>
                <div className={st('groups')}>
                  {p.groups.map(({ g, e }) => {
                    const n = emails(e).filter(validE).length
                    return (
                      <div key={g.id} className={cx('gr', p.pop === g.id && 'pop')}>
                        <i style={{ background: g.c }} />
                        <span className="n">{g.n}</span>
                        <span className="avs">
                          {AV_TONES.slice(0, Math.min(3, n)).map((c) => (
                            <b key={c} style={{ background: c }} />
                          ))}
                        </span>
                        <span className="c">{n || ''}</span>
                      </div>
                    )
                  })}
                  {Array.from({ length: ghostGroups }, (_, i) => (
                    <div key={i} className="gr ghost" />
                  ))}
                </div>
                <div className="me">
                  <span className="av">A</span>
                  <div>
                    Akashdeep<small>Owner</small>
                  </div>
                </div>
              </div>
              <div className="wm">
                <div className="wl" style={{ padding: '0 2px' }}>
                  <span>Repositories</span>
                  <span>{p.repos.length || ''}</span>
                </div>
                <div className={cx('rgrid', st('repos'))}>
                  {shown.map((r) => (
                    <div key={r.name} className={cx('rc', p.pop === r.name && 'pop')}>
                      <RepoIcon />
                      <span className="rn">{r.name}</span>
                      <span className="gd">
                        {r.colors.map((c) => (
                          <i key={c} style={{ background: c }} />
                        ))}
                      </span>
                    </div>
                  ))}
                  {more && (
                    <div className="rc" style={{ color: '#8a8b94', justifyContent: 'center' }}>
                      +{p.repos.length - 6} more
                    </div>
                  )}
                  {Array.from({ length: ghostRepos }, (_, i) => (
                    <div key={i} className="rc ghost" />
                  ))}
                </div>
                <div className="wl" style={{ padding: '0 2px', marginTop: 2 }}>
                  <span>Rules</span>
                </div>
                <div className={cx('rulechips', !p.rulesOn && 'ghost')}>
                  {(p.rulesOn ? p.chips : p.chips.slice(0, 3)).map((c, i) => {
                    const off = p.rulesOn && offChip(c)
                    return (
                      <span key={i} style={{ animationDelay: `${i * 70}ms`, ...(off ? { background: '#fff1e8', color: '#b04a22' } : null) }}>
                        {p.rulesOn ? off ? '!' : <Check size={13} stroke={2.2} /> : null}
                        {c}
                      </span>
                    )
                  })}
                </div>
                <div className="agents">
                  {['P', 'C', 'T', 'R'].map((l) => (
                    <span key={l} className="ag">
                      {l}
                    </span>
                  ))}
                  <span className="agtx">{p.lights ? 'Planner, Coder, Tester and Reviewer are ready' : 'Agents wait for the lights'}</span>
                </div>
              </div>
            </div>
            <div className={cx('wf', !p.planOn && 'ghost', st('foot'))}>
              <span className="seats">
                {Array.from({ length: Math.min(p.seats, 60) }, (_, i) => (
                  <i key={i} className={i && !p.planOn ? 'inv' : undefined} />
                ))}
              </span>
              <span className="hm">
                <span>
                  {p.planOn
                    ? `${n0(p.seats * (p.trial ? 0 : 250) || 500)} hours in the shared pool`
                    : `${p.seats} ${p.seats > 1 ? 'seats' : 'seat'} · no plan yet`}
                </span>
                <span className="bar">
                  <i style={{ width: p.planOn ? '6%' : '0' }} />
                </span>
              </span>
              <b>{p.planOn ? (p.trial ? '$0 for 14 days' : `$${n0(p.seats * p.price)}/mo`) : ''}</b>
            </div>
          </div>
          <span className="sparkle" />
        </div>
        <div className="promise">
          {[
            'Every task runs in its own private sandbox with no network.',
            'Nothing reaches a repository until a person opens the pull request.',
            'Every choice here can be changed later by an owner or admin.',
          ].map((t) => (
            <div key={t}>
              <Check size={16} stroke={2} />
              {t}
            </div>
          ))}
        </div>
      </div>
    </aside>
  )
}

/** On phones: a small live strip of the workspace above the form. */
export function MobileBar({ name, slug, built }: { name: string; slug: string; built: boolean[] }) {
  return (
    <div className="mbar" aria-hidden="true">
      <span className="mark" />
      <span className="mn">
        {name.trim() || 'Your company'}
        <small>
          <Address slug={slug} />
        </small>
      </span>
      <span className="pc">
        {built.map((b, i) => (
          <i key={i} className={b ? 'on' : undefined}>
            {b ? <Check size={13} stroke={2.2} /> : i + 1}
          </i>
        ))}
      </span>
    </div>
  )
}
