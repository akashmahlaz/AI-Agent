// "What can <person> do?": everything one person ends up with after the
// workspace, their groups and any exception, each line opening into the
// trace of how it was decided.
import { Avatar } from '@/app/ui-kit/avatar'
import { cx } from '@/app/ui-kit/cx'
import { GBN, GN, P, PEOPLE, R, RANK, LV, ME, type Exception, type Policy, type RuleId } from './policies.data'
import { from, valLabel, type Effective } from './policies.logic'
import { ICON, Skel } from './bits'

type Row = { id: string; ic: 'y' | 'n' | 'm'; t: React.ReactNode; s: string; trace?: RuleId }
const COMBINE: Record<string, string> = { and: 'Only what every layer allows', or: 'Anything one of the groups allows', add: 'Every layer\u2019s list, combined', num: 'The lowest number', choice: 'The stricter choice' }
const Mono = ({ children }: { children: string }) => (
  <span className="mono" style={{ fontSize: 12 }}>
    {children}
  </span>
)

/** The person picker. While the page loads it has no people yet, as designed. */
export function PersonPick({ person, solo, loading, onChange }: { person: string; solo: boolean; loading?: boolean; onChange: (id: string) => void }) {
  return (
    <span className="pick">
      <select aria-label="Person" value={loading ? '' : person} onChange={(e) => onChange(e.target.value)}>
        {!loading && <option value={ME.id}>{ME.first} (you)</option>}
        {!solo && !loading &&
          GN.map((g) => (
            <optgroup label={g} key={g}>
              {PEOPLE.filter((p) => p.groups[0] === g && p.role !== 'Owner' && p.id !== ME.id).map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <path d="M4 6l4 4 4-4" />
      </svg>
    </span>
  )
}

interface Props {
  pol: Policy
  X: Exception[]
  person: string
  groups: string[]
  E: Effective | null
  /** The rule that just changed, flashed in the list; bumped by `flash`. */
  changed?: string
  flash: number
  open: Set<string>
  onToggle: (id: string) => void
}

/** The person line and their layers, under the question. */
export function PersonHead({ person, groups, X, loading }: { person: string; groups: string[]; X: Exception[]; loading: boolean }) {
  if (loading)
    return (
      <>
        <div className="wperson">
          <Skel h={32} w={220} />
        </div>
        <div className="layers" />
      </>
    )
  const p = P[person]!
  const xs = X.filter((x) => x.person === person)
  return (
    <>
      <div className="wperson">
        <Avatar name={p.name} />
        <span>
          <b>{p.name}</b>
          {p.role + (p.lead.length ? ' · ' + p.lead.join(', ') + ' lead' : '')} ·{' '}
          <span className="mono" style={{ fontSize: 11.5 }}>
            {p.mail}
          </span>
        </span>
      </div>
      <div className="layers">
        <span className="layer">Workspace</span>
        <span className="sep">→</span>
        {!groups.length && <span className="layer">No group yet</span>}
        {groups.map((g) => (
          <span className="layer" key={g}>
            <span className="gdot" style={{ background: GBN[g]!.c }} />
            {g}
          </span>
        ))}
        {xs.length > 0 && (
          <>
            <span className="sep">→</span>
            <span className="layer x">
              {xs.length} exception{xs.length > 1 ? 's' : ''}
            </span>
          </>
        )}
      </div>
    </>
  )
}

export function Effects({ pol, person, groups, E, changed, flash, open, onToggle }: Props) {
  if (!E)
    return (
      <ul className="eff">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <li key={i}>
            <Skel h={12} w="80%" />
          </li>
        ))}
      </ul>
    )
  const p = P[person]!
  const canStart = p.rank >= LV[E.start!.fin as string]!
  const canPR = p.rank >= LV[E.prOpen!.fin as string]!
  const prov = E.providers!.fin as string[]
  const net = E.network!.fin as string[]
  const repos = E.repos!.fin as string[]
  const rv = E.reviewPer
  const kinds = [...new Set(rv.map((x) => x[1]))]
  const who = p.lead.length && RANK[p.role]! < 2 ? 'Group leads' : p.role + 's'
  const skip = rv.filter((x) => x[1] === 'none')
  const rows: Row[] = [
    { id: 'start', ic: canStart ? 'y' : 'n', t: canStart ? `Starts tasks, up to ${E.personTasks!.fin} at once` : 'Can\u2019t start tasks', s: canStart ? from(pol, E, 'personTasks') : `${R.start.labels![E.start!.fin as string]} start tasks. ${p.first} is a ${p.role}.`, trace: 'personTasks' },
    { id: 'providers', ic: prov.length ? 'y' : 'n', t: prov.length ? `Thinks with ${prov.join(', ')}` : 'Can\u2019t use any provider', s: from(pol, E, 'providers') + (E.keys!.fin === 'ws' ? ' · workspace keys only' : '') },
    { id: 'taskTime', ic: 'm', t: `A task works up to ${E.taskTime!.fin} min, then asks`, s: from(pol, E, 'taskTime') },
    { id: 'repos', ic: repos.length ? 'y' : 'n', t: <>Works in <Mono>{repos.join(', ')}</Mono></>, s: groups.length > 1 ? 'Repositories add up across groups' : from(pol, E, 'repos') },
    { id: 'protected', ic: 'n', t: <>Never pushes to <Mono>{(E.protected!.fin as string[]).join(', ')}</Mono></>, s: from(pol, E, 'protected') },
    { id: 'prOpen', ic: canPR ? 'y' : 'n', t: canPR ? 'Opens pull requests' : 'Can\u2019t open pull requests', s: canPR ? `${who} are allowed` : `${R.prOpen.labels![E.prOpen!.fin as string]} only`, trace: 'prOpen' },
    {
      id: 'review',
      ic: kinds.includes('none') ? 'm' : 'y',
      t: kinds.length === 1 ? (kinds[0] === 'none' ? 'No person signs off first' : `Needs ${R.review.labels![kinds[0]!]}`) : `Review differs across ${rv.length} repositories`,
      s: kinds.includes('none') ? `${skip.map((x) => x[0]).join(', ')} skip${skip.length > 1 ? '' : 's'} it` : groups.some((g) => pol.GP[g]?.review) ? `Set by ${groups.filter((g) => pol.GP[g]?.review).join(' and ')}` : 'Set per repository',
    },
    { id: 'network', ic: net.length ? 'm' : 'n', t: net.length ? <>Installs from <Mono>{net.join(', ')}</Mono></> : 'No network while installing', s: from(pol, E, 'network') },
    { id: 'retention', ic: 'm', t: `Transcripts kept ${R.retention.labels![E.retention!.fin as string]} · shared ${R.share.labels![E.share!.fin as string]}`, s: from(pol, E, 'retention') },
  ]
  const ic = { y: ICON.yes, n: ICON.no, m: ICON.mid }
  return (
    <ul className="eff">
      {rows.map((r) => {
        const isOpen = open.has(r.id)
        const hit = !!changed && (changed === r.id || changed === r.trace || (changed === 'keys' && r.id === 'providers') || (changed === 'share' && r.id === 'retention'))
        let trace
        if (r.id === 'review')
          trace = (
            <>
              {rv.map(([rp, lv]) => (
                <div key={rp}>
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    {rp}
                  </span>
                  <b>{R.review.labels![lv]}</b>
                </div>
              ))}
              <div className="fin">
                <span>The stricter of the repository and the group</span>
              </div>
            </>
          )
        else {
          const id = (r.trace || r.id) as RuleId
          const e = E[id]!
          const rr = R[id]
          trace = (
            <>
              {e.L.map((l) => (
                <div key={l.k}>
                  <span>
                    {l.k === 'Exception' ? `Exception · ${l.x!.why}` : l.k}
                    {l.k !== 'Workspace' && l.k !== 'Exception' && !l.own && (
                      <>
                        {' '}
                        <span style={{ color: 'var(--faint)' }}>(same)</span>
                      </>
                    )}
                  </span>
                  <b>{valLabel(rr, l.v)}</b>
                </div>
              ))}
              <div className="fin">
                <span>{e.x ? 'Exception wins, up to the ceiling' : COMBINE[rr.combine || rr.type]}</span>
                <b>{valLabel(rr, e.fin)}</b>
              </div>
            </>
          )
        }
        return (
          <li key={r.id + (hit ? '-' + flash : '')} className={cx(isOpen && 'open', hit && 'flash')}>
            <button type="button" className="l" aria-expanded={isOpen} onClick={() => onToggle(r.id)}>
              <span className={'ic ' + r.ic}>{ic[r.ic]}</span>
              <span className="tx">
                {r.t}
                <small>{r.s}</small>
              </span>
              {ICON.chev}
            </button>
            <div className="trace">{trace}</div>
          </li>
        )
      })}
    </ul>
  )
}
