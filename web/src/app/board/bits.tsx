// Small pieces the board's cards, list and panel share.
import { MergedIc } from './team-base'
import { Logo } from '@/components/logo'
import { agentOfKey, isMain } from '@/app/team'
import { PEOPLE, n, type Col, type Task } from './board.data'

/** A person's avatar, in the design's tone for them. */
export function Av({ k, size = 'xs' }: { k: string; size?: 'xs' | 'sm' }) {
  const p = PEOPLE[k]!
  return (
    <span className={`av ${size} ${p.tone}`} title={p.name}>
      {p.initial}
    </span>
  )
}

/** Whether a commenter is an agent (people have ids of their own). */
export const isAgent = (k: string) => !PEOPLE[k]

/** An agent's mark: lovecode's own, or the letter of one the workspace made. */
export function Ag({ k, size = 20 }: { k: string; size?: number }) {
  if (isMain(k)) return <Logo size={size} />
  return (
    <span className={`ag ${agentOfKey(k).tone}`} style={{ width: size, height: size }} title={agentOfKey(k).name}>
      {k[0]}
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

/** Mentions (@lovecode, @Leila Haddad) in blue, as the design marks them. */
export function Mentions({ text }: { text: string }) {
  const parts = text.split(/(@(?:lovecode|[A-Z][a-zá]+(?: [A-Z][a-z]+)?))/g)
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
