// Move people and repositories between workspaces, with a preview of
// everything that changes before anything moves, and the recent moves.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { ArrowRight, Book, Lock, Square, Svg } from './bits'
import { groupRepos, NEXT_BILL, type MoveKind, type Mover, type MovingRepo, type World, type Workspace, type WsId } from './workspaces.data'

export interface MoveRequest {
  kind: MoveKind
  index: number
  to: WsId
  group: string
  when: 'now' | 'jan'
}

const ICON: Record<string, ReactNode> = {
  seat: (
    <Svg size={12} sw={1.7}>
      <rect x="1.8" y="3.5" width="12.4" height="9" rx="2" />
      <path d="M1.8 6.5h12.4" />
    </Svg>
  ),
  plus: (
    <Svg size={12} sw={2}>
      <path d="M8 3v10M3 8h10" />
    </Svg>
  ),
  minus: (
    <Svg size={12} sw={2}>
      <path d="M3 8h10" />
    </Svg>
  ),
  rule: (
    <Svg size={12} sw={1.7}>
      <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
    </Svg>
  ),
  run: <span className="spin" style={{ width: 11, height: 11 }} />,
  lock: <Lock />,
  same: (
    <Svg size={12} sw={2}>
      <path d="M3.5 8.5l3 3 6-7" />
    </Svg>
  ),
}

const Li = ({ tone, icon, h, s }: { tone?: 'g' | 'r' | 'b'; icon: keyof typeof ICON; h: ReactNode; s?: ReactNode }) => (
  <li>
    <span className={cx('ii', tone)}>{ICON[icon]}</span>
    <span>
      {h}
      {s && <small>{s}</small>}
    </span>
  </li>
)

const Codes = ({ list }: { list: string[] }) => (
  <>
    {list.map((r, i) => (
      <span key={r}>
        {i ? ', ' : ''}
        <code>{r}</code>
      </span>
    ))}
  </>
)

/** The groups a moved person or repository can join in a workspace. */
const groupOptions = (kind: MoveKind, to: Workspace) => (kind === 'repo' && to.groups.length > 1 ? [`All groups in ${to.n}`] : []).concat(to.groups)

/** The default destination, as the design picks it: keep the last one when it still fits. */
function pickTo(kind: MoveKind, from: WsId, prev: WsId | '', wss: Workspace[]): WsId {
  const opts = wss.filter((w) => w.id !== from)
  if (opts.some((w) => w.id === prev)) return prev as WsId
  if (from === 'labs') return kind === 'person' ? 'pay' : 'gulf'
  return opts[0]!.id
}

export function Moves({ world, loading: loadingProp, onMove }: { world: World; loading?: boolean; onMove: (m: MoveRequest) => void }) {
  const { wss } = world
  const WS = (id: WsId) => wss.find((w) => w.id === id) ?? wss[0]!
  const [kind, setKind] = useState<MoveKind>('person')
  const [who, setWho] = useState(0)
  const [to, setTo] = useState<WsId>(() => pickTo('person', (world.people[0] ?? world.repos[0])?.ws ?? wss[0]!.id, '', wss))
  const [group, setGroup] = useState(() => groupOptions('person', WS(to))[0]!)
  const [when, setWhen] = useState<'now' | 'jan'>('now')
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const list: (Mover | MovingRepo)[] = kind === 'person' ? world.people : world.repos
  // Nobody to move (only owners, or no repositories): the form waits like it does while loading.
  const loading = loadingProp || !list.length
  const x: Mover | MovingRepo = list[who] ?? list[0] ?? { n: '', ws: wss[0]!.id, g: '', running: 0 }

  // Choose what moves: the destination and group follow, as the design's form does.
  const choose = (k: MoveKind, i: number, prevTo: WsId | '', l: (Mover | MovingRepo)[] = k === 'person' ? world.people : world.repos) => {
    const t = pickTo(k, l[i]!.ws, prevTo, wss)
    setKind(k)
    setWho(i)
    setTo(t)
    setGroup(groupOptions(k, WS(t))[0]!)
  }

  const from = WS(x.ws)
  const dest = WS(to)
  const whenText = when === 'jan' ? 'from ' + NEXT_BILL : 'from today'
  let title: ReactNode
  let items: ReactNode
  let label: string
  if (kind === 'person') {
    const p = x as Mover
    const first = p.n.split(' ')[0]!
    const lose = groupRepos(world, p.ws, p.g)
    const gain = groupRepos(world, to, group)
    const rc: string[] = []
    if (dest.eff.parallel !== from.eff.parallel) rc.push(`up to ${dest.eff.parallel} tasks at once (was ${from.eff.parallel})`)
    if (dest.eff.review !== from.eff.review) rc.push(`${dest.eff.review} approve before a pull request opens`)
    if (dest.eff.time !== from.eff.time) rc.push(`a task works up to ${dest.eff.time} minutes (was ${from.eff.time})`)
    title = (
      <>
        <span className="who">
          <Avatar name={p.n} />
        </span>
        What changes for {first}
      </>
    )
    items = (
      <>
        <Li icon="seat" h={`The seat moves to ${dest.n}’s line on the bill`} s={`${whenText}. The seat costs the same; its credits go to ${dest.n} from then on.`} />
        <Li tone="r" icon="minus" h={`Leaves ${p.g} in ${from.n}`} s={lose.length ? <>No longer starts tasks in <Codes list={lose} /></> : undefined} />
        <Li tone="g" icon="plus" h={`Joins ${group} in ${dest.n}`} s={gain.length ? <>Can start tasks in <Codes list={gain} /></> : undefined} />
        {rc.length ? <Li tone="b" icon="rule" h={`Rules change to ${dest.n}’s`} s={rc.join('; ') + '.'} /> : <Li icon="same" h="Rules stay the same" s={`${dest.n} follows the same rules as ${from.n} for this person.`} />}
        {p.running ? (
          <Li icon="run" h={`${p.running} running ${p.running > 1 ? 'tasks finish' : 'task finishes'} in ${from.n}`} s="The move waits for them. Their history stays in both audit logs." />
        ) : (
          <Li icon="same" h="No running tasks" s={`Past tasks and pull requests stay in ${from.n}.`} />
        )}
        <Li icon="lock" h="Sign-in stays the same" s={world.ent ? `${world.ent}’s sign-in rule covers every workspace.` : 'Okta covers every workspace in Kirana Group.'} />
      </>
    )
    label = `Move ${first}`
  } else {
    const r = x as MovingRepo
    title = (
      <>
        <span className="ii" style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center', background: 'var(--chip)', color: 'var(--soft)' }}>
          <Book />
        </span>
        What changes for{' '}
        <span className="mono" style={{ fontSize: 13.5 }}>
          {r.n}
        </span>
      </>
    )
    items = (
      <>
        <Li icon="same" h="Its environment and rules file move with it" s={r.env + '. Nothing is rebuilt.'} />
        {r.secrets > 0 && <Li icon="lock" h={`${r.secrets} sealed ${r.secrets > 1 ? 'secrets move' : 'secret moves'} with it, still sealed`} s="Nobody sees the values during the move, admins included." />}
        <Li tone="r" icon="minus" h={`${r.g.join(' and ')} in ${from.n} can no longer use it`} s={`${r.g.length > 1 ? 'They keep' : 'It keeps'} the history of past tasks.`} />
        <Li tone="g" icon="plus" h={`${group.startsWith('All groups') ? 'Every group in ' + dest.n : group} can start tasks in it`} s={`Review rule: ${dest.eff.review} approve.`} />
        {r.running > 0 && <Li icon="run" h={`${r.running} running ${r.running > 1 ? 'tasks finish' : 'task finishes'} first`} s="New tasks wait until the move is done, usually under a minute." />}
        <Li icon="same" h="Nothing changes on GitHub" s="Same GitHub App, same repository settings and branches." />
      </>
    )
    label = 'Move ' + r.n
  }

  const go = () => {
    setBusy(true)
    timer.current = setTimeout(
      () => {
        setBusy(false)
        onMove({ kind, index: who, to, group, when })
        // The form starts again from the first in the list, keeping the destination when it fits.
        const l = kind === 'person' ? world.people : world.repos
        const moved = { ...l[who]!, ws: to }
        const next = l.map((y, i) => (i === who ? moved : y))
        choose(kind, 0, to, next)
      },
      reducedMotion() ? 100 : 900,
    )
  }

  return (
    <div className="blk mt" id="moves">
      <h2>
        Move people and repositories <small>See what changes before anything moves</small>
      </h2>
      <div className="card">
        <div className="mv">
          <div className="mf">
            <div className="seg" role="group" aria-label="What to move">
              {(['person', 'repo'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => choose(k, 0, to)}>
                  {k === 'person' ? (
                    <Svg size={13}>
                      <circle cx="8" cy="5.5" r="2.5" />
                      <path d="M3 14c.6-3 2.6-4.5 5-4.5s4.4 1.5 5 4.5" />
                    </Svg>
                  ) : (
                    <Book />
                  )}
                  {k === 'person' ? 'A person' : 'A repository'}
                </button>
              ))}
            </div>
            <div className="fld">
              <label htmlFor="mvWho">{kind === 'person' ? 'Person' : 'Repository'}</label>
              <select className="sel" id="mvWho" value={loading ? '' : who} onChange={(e) => choose(kind, +e.target.value, to)}>
                {!loading &&
                  list.map((y, i) => (
                    <option key={y.n} value={i}>
                      {y.n} · {WS(y.ws).n}
                      {kind === 'person' ? ' · ' + (y as Mover).g : ''}
                    </option>
                  ))}
              </select>
            </div>
            <div className="fromto">
              <div className="fld">
                <span className="lb">From</span>
                <div className="ro">
                  {!loading && (
                    <>
                      <Square w={from} />
                      {from.n}
                    </>
                  )}
                </div>
              </div>
              <span className="arr" aria-hidden>
                <ArrowRight size={16} />
              </span>
              <div className="fld">
                <label htmlFor="mvTo">To</label>
                <select
                  className="sel"
                  id="mvTo"
                  value={loading ? '' : to}
                  onChange={(e) => {
                    const t = e.target.value as WsId
                    setTo(t)
                    setGroup(groupOptions(kind, WS(t))[0]!)
                  }}
                >
                  {!loading &&
                    wss
                      .filter((w) => w.id !== x.ws)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.n}
                        </option>
                      ))}
                </select>
              </div>
            </div>
            <div className="fld">
              <label htmlFor="mvGroup">{kind === 'person' ? 'Joins the group' : 'Groups that can use it there'}</label>
              <select className="sel" id="mvGroup" value={loading ? '' : group} onChange={(e) => setGroup(e.target.value)}>
                {!loading &&
                  groupOptions(kind, dest).map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="mvWhen">When</label>
              <select className="sel" id="mvWhen" value={when} onChange={(e) => setWhen(e.target.value as 'now' | 'jan')}>
                <option value="now">Now, after running tasks finish</option>
                <option value="jan">On {NEXT_BILL}, with the new bill</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 }}>
              <button className="btn pri" type="button" disabled={busy} onClick={() => !loading && go()}>
                {busy ? (
                  <>
                    <span className="spin" />
                    Moving
                  </>
                ) : loading ? (
                  'Move'
                ) : (
                  label
                )}
              </button>
              <span className="muted" style={{ fontSize: 12.5 }}>
                An admin of both workspaces gets a copy in their audit log.
              </span>
            </div>
          </div>
          <div className="mi" aria-live="polite">
            <h3>{loading ? 'What changes' : title}</h3>
            {/* A new key replays the list's fade-in whenever the preview changes. */}
            <ul className="imp" key={loading ? 'l' : `${kind}-${who}-${to}-${group}-${when}`}>
              {!loading && items}
            </ul>
          </div>
        </div>
        <div className="cfoot">
          <small>Recent moves</small>
        </div>
        <div className="moves">
          {!loadingProp &&
            (world.moves.length ? (
              world.moves.map((m, i) => (
                <div key={i + m.n + m.when} className="mvr">
                  {m.kind === 'person' ? (
                    <Avatar name={m.n} />
                  ) : (
                    <span className="ri">
                      <Book full={false} />
                    </span>
                  )}
                  <span>
                    {m.kind === 'person' ? <b>{m.n}</b> : <span className="mono">{m.n}</span>} moved from {m.from} to <b>{m.to}</b>
                    <span className="muted"> · by {m.by}</span>
                  </span>
                  <small>{m.when}</small>
                </div>
              ))
            ) : (
              <div className="empty">No moves yet. People and repositories you move show here.</div>
            ))}
        </div>
      </div>
    </div>
  )
}
