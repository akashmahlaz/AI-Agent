// Small pieces the board's cards, list and panel share.
import { MergedIc } from './team-base'
import { AG, AGENT_KEYS, PEOPLE, n, type AgentKey, type Col, type Task } from './board.data'

/** A person's avatar, in the design's tone for them. */
export function Av({ k, size = 'xs' }: { k: string; size?: 'xs' | 'sm' }) {
  const p = PEOPLE[k]!
  return (
    <span className={`av ${size} ${p.tone}`} title={p.name}>
      {p.initial}
    </span>
  )
}

/** An agent's letter mark. */
export function Ag({ k, busy, style }: { k: AgentKey; busy?: boolean; style?: React.CSSProperties }) {
  return (
    <span className={`ag ${AG[k].tone}${busy ? ' busy' : ''}`} style={style}>
      {k}
    </span>
  )
}

/** The agents on a task, overlapped, a pulse on those working now. */
export function Team({ t }: { t: Task }) {
  return (
    <span className="team">
      {AGENT_KEYS.filter((k) => t.ag[k] !== 'off').map((k) => (
        <span key={k} className={`ag ${AG[k].tone}${t.ag[k] === 'busy' ? ' busy' : ''}`} title={AG[k].name + (t.ag[k] === 'busy' ? ' · working' : '')}>
          {k}
        </span>
      ))}
    </span>
  )
}

export function Diff({ t }: { t: Task }) {
  if (!t.add && !t.del) return <span style={{ color: 'var(--faint)' }}>no changes yet</span>
  return (
    <>
      <span className="a">+{n(t.add)}</span> <span className="d">−{n(t.del)}</span>
    </>
  )
}

export function ColIcon({ k }: { k: Col }) {
  if (k === 'run') return <span className="spin" />
  if (k === 'need') return <span className="sdot need" />
  if (k === 'rev') return <span className="sdot rev" />
  return <MergedIc />
}

export function StateTag({ s }: { s: Col }) {
  if (s === 'run')
    return (
      <span className="tag">
        <span className="spin" style={{ width: 10, height: 10 }} />
        Running
      </span>
    )
  const [cls, label] = s === 'need' ? ['warn', 'Needs you'] : s === 'rev' ? ['ok', 'Ready for review'] : ['pur', 'Merged']
  return (
    <span className={`tag ${cls}`}>
      <i />
      {label}
    </span>
  )
}

/** Mentions (@Coder, @Leila Haddad) in blue, as the design marks them. */
export function Mentions({ text }: { text: string }) {
  const parts = text.split(/(@(?:Planner|Coder|Tester|Reviewer|[A-Z][a-zá]+(?: [A-Z][a-z]+)?))/g)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} className="mention">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  )
}
