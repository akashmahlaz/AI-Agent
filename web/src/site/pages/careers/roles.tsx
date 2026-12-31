import { useEffect, useState } from 'react'
import type { Role } from './careers.data'

const plus = (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M8 3v10M3 8h10" />
  </svg>
)

/** Open roles with a team filter. Each opens to the full description. */
export function Roles({ roles, onApply }: { roles: Role[]; onApply: (id: string) => void }) {
  const teams = ['All', ...new Set(roles.map((r) => r.team))]
  const [team, setTeam] = useState<string>('All')
  const [openId, setOpenId] = useState<string | null>(null)
  const shown = roles.filter((r) => team === 'All' || r.team === team)

  // A link to #role-<id> opens that role.
  useEffect(() => {
    if (window.location.hash.startsWith('#role-')) setOpenId(window.location.hash.slice(6))
  }, [])

  return (
    <>
      <div className="filters" role="group" aria-label="Filter roles by team">
        {teams.map((t) => (
          <button key={t} type="button" aria-pressed={t === team} onClick={() => setTeam(t)}>
            {t}
            <small>{t === 'All' ? roles.length : roles.filter((r) => r.team === t).length}</small>
          </button>
        ))}
      </div>
      <div className="list">
        {roles.map((r) => (
          <RoleRow key={r.id} role={r} hidden={!shown.includes(r)} open={openId === r.id} onApply={onApply} />
        ))}
        <p className="empty" hidden={shown.length > 0}>
          No open roles on this team right now.
        </p>
      </div>
    </>
  )
}

function RoleRow({ role: r, hidden, open, onApply }: { role: Role; hidden: boolean; open: boolean; onApply: (id: string) => void }) {
  const lists: [string, string[]][] = [
    ["What you'll do", r.do],
    ["What you'll bring", r.bring],
    ['Nice to have', r.nice],
  ]
  return (
    <details id={`role-${r.id}`} hidden={hidden} open={open || undefined}>
      <summary>
        <span className="rt">
          {r.title}
          <small>
            {r.team} · {r.type}
          </small>
        </span>
        <span className="team tag">{r.team}</span>
        <span className="loc">{r.loc}</span>
        <span className="pl" aria-hidden="true">
          {plus}
        </span>
      </summary>
      <div className="rbody">
        <div>
          <h4>About the role</h4>
          <p>{r.about}</p>
          {lists.map(([h, items]) => [
            <h4 key={`${h}-h`}>{h}</h4>,
            <ul key={`${h}-l`}>
              {items.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>,
          ])}
        </div>
        <aside className="rside">
          <dl>
            <div>
              <dt>Team</dt>
              <dd>{r.team}</dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>{r.loc}</dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>{r.type}</dd>
            </div>
            <div>
              <dt>Salary</dt>
              <dd>Band shared before your first interview, plus equity</dd>
            </div>
            <div>
              <dt>Process</dt>
              <dd>Intro call, paid work sample, two team conversations</dd>
            </div>
          </dl>
          <button className="btn" type="button" onClick={() => onApply(r.id)}>
            Apply for this role
          </button>
        </aside>
      </div>
    </details>
  )
}
