import { AGENT, TEAM, type Role } from '@/app/team'
import { cx } from './cx'

export { TEAM, AGENT, type Role }

/**
 * One agent's round letter mark (`.kit-ag.p1`…`.p4`, the board's `.ag`): P Planner, C Coder,
 * T Tester, R Reviewer, in the design's colours.
 *
 *   <AgentMark role="coder" />   <AgentMark role="tester" busy />
 */
export function AgentMark({ role, busy, off, className }: { role: Role; busy?: boolean; off?: boolean; className?: string }) {
  const a = AGENT[role]
  return (
    <span className={cx('kit-ag', a.tone, busy && 'busy', off && 'off', className)} title={a.name + (busy ? ' · working' : '')}>
      {a.letter}
    </span>
  )
}

export type AgentState = 'busy' | 'idle' | 'off'

/**
 * The four agents overlapped (`.kit-team`, the board's `.team`), a pulse ring on the busy ones.
 * Agents set to "off" are left out, as on the board's cards.
 *
 *   <AgentTeam state={{ planner: 'idle', coder: 'busy', tester: 'busy', reviewer: 'off' }} />
 */
export function AgentTeam({ state = {}, className }: { state?: Partial<Record<Role, AgentState>>; className?: string }) {
  return (
    <span className={cx('kit-team', className)}>
      {TEAM.filter((a) => state[a.role] !== 'off').map((a) => (
        <AgentMark key={a.role} role={a.role} busy={state[a.role] === 'busy'} />
      ))}
    </span>
  )
}
