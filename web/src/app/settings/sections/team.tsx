// People: who is in the team and what each role can do. Inviting, roles and
// removing are in the admin console, for owners and admins.
import { Check } from '../icons'
import { ROLES } from '../settings.data'
import s from '../settings.module.css'
import { cx, Sec, useStore } from '../store'

export function TeamSection() {
  const { members, billed } = useStore()
  return (
    <Sec id="team" desc="Everyone in this workspace shares its repositories and hours. Ask an owner or admin to invite people or change a role.">
      <div className={s.card}>
        <table className={cx(s.tbl, s.members)}>
          <thead>
            <tr>
              <th>Member</th>
              <th>Role</th>
              <th className={s['hide-s']}>Last active</th>
            </tr>
          </thead>
          <tbody>
            {members.map((u, i) => (
              <tr key={u.m}>
                <td>
                  <div className={s.who}>
                    <span className={cx(s.av, u.g && s[u.g])}>{u.n[0]}</span>
                    <div>
                      {u.n} {i === 0 && <span className={s.tag}>You</span>}
                      <small>{u.m}</small>
                    </div>
                  </div>
                </td>
                <td>
                  <span className={s.tag}>{u.r}</span>
                </td>
                <td className={s['hide-s']} style={{ color: 'var(--faint)' }}>
                  {u.a}
                </td>
              </tr>
            ))}
            {billed > members.length && (
              <tr>
                <td colSpan={3} style={{ color: 'var(--faint)' }}>
                  And {billed - members.length === 1 ? '1 other person' : `${billed - members.length} other people`}. Owners and admins see the full list.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className={s.blk}>
        <h2>What each role can do</h2>
        <div className={s.card}>
          <table className={cx(s.tbl, s.matrix)}>
            <thead>
              <tr>
                <th />
                <th>Owner</th>
                <th>Admin</th>
                <th>Member</th>
                <th>Viewer</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map(([t, ...v]) => (
                <tr key={t}>
                  <td>{t}</td>
                  {v.map((x, j) => (
                    <td key={j}>
                      {x ? (
                        <span className={s.ck} aria-label="Yes">
                          <Check />
                        </span>
                      ) : (
                        <span className={s.no} aria-label="No">
                          —
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Sec>
  )
}
