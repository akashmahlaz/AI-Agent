// The Roles tab: what each role can do. Hovering a column, or clicking a
// role's name, tints that column.
import { useState } from 'react'
import type { OrgRole } from '@/app/org/data'
import { CAPS, ROLES, has, type Person } from './members.data'

export function RolesMatrix({ members }: { members: Person[] }) {
  const [hl, setHl] = useState<OrgRole | null>(null)
  const cnt = (r: OrgRole) => members.filter((m) => m.role === r).length
  const on = (r: OrgRole) => (hl === r ? 'col-on' : undefined)
  // Hover follows the cell under the pointer; the first column clears it.
  const over = (e: React.MouseEvent) => {
    const c = (e.target as HTMLElement).closest('td,th') as HTMLTableCellElement | null
    setHl(c && c.cellIndex ? ROLES[c.cellIndex - 1]! : null)
  }
  return (
    <>
      <div className="card">
        <table className="mx" onMouseOver={over} onMouseLeave={() => setHl(null)}>
          <thead>
            <tr>
              <th>What they can do</th>
              {ROLES.map((r) => (
                <th key={r} className={on(r)}>
                  <button type="button" style={{ fontWeight: 500 }} onClick={() => setHl(r)}>
                    {r}
                  </button>
                  <small>{`${cnt(r)} ${cnt(r) === 1 ? 'person' : 'people'}`}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CAPS.map((c) => (
              <tr key={c.l}>
                <td>
                  {c.l}
                  {c.note && <small>{c.note}</small>}
                </td>
                {ROLES.map((r) => (
                  <td key={r} className={on(r)}>
                    {has(r, c) ? (
                      <svg className="y" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-label="Yes">
                        <path d="M3.5 8.5l3 3 6-7" />
                      </svg>
                    ) : (
                      <svg className="n" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-label="No">
                        <path d="M5 8h6" />
                      </svg>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
        Agents act with the permissions of the person who started the task, inside that person's groups. Nobody's agents can push to a repository; a person opens every pull request.
      </p>
    </>
  )
}
