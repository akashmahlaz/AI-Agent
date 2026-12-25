// "Compare side by side": pick two to four roles; one row per permission,
// rows that differ tinted, optionally only the differences.
import { Fragment } from 'react'
import { Switch } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { ALLK, AREAS } from './roles.data'
import { Check, Dash } from './icons'

export function Compare({
  options,
  cols,
  onlyDiff,
  nameOf,
  colorOf,
  permsOf,
  onToggle,
  onOnlyDiff,
}: {
  /** Every role that can be compared ('draft' for the draft). */
  options: string[]
  cols: string[]
  onlyDiff: boolean
  nameOf: (n: string) => string
  colorOf: (n: string) => string | undefined
  permsOf: (n: string) => string[]
  onToggle: (n: string) => void
  onOnlyDiff: (on: boolean) => void
}) {
  const sets = cols.map(permsOf)
  const groups = AREAS.map((a) => ({
    a,
    rows: a.p
      .map((p) => {
        const v = sets.map((s) => s.includes(p.k))
        return { p, v, dif: new Set(v).size > 1 }
      })
      .filter((r) => !onlyDiff || r.dif),
  })).filter((g) => g.rows.length)
  return (
    <div className="card">
      <div className="cmpbar">
        <span className="lb">Roles</span>
        {options.map((n) => (
          <button key={n} type="button" className="rchip" aria-pressed={cols.includes(n)} onClick={() => onToggle(n)}>
            <i style={{ background: colorOf(n) }} />
            {nameOf(n)}
          </button>
        ))}
        <label className="dif">
          <Switch checked={onlyDiff} label="Only differences" onChange={onOnlyDiff} />
          Only differences
        </label>
      </div>
      <div className="cmpwrap">
        <table className="cmp">
          <thead>
            <tr>
              <th>Permission</th>
              {cols.map((c, i) => (
                <th key={c}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <i style={{ width: 8, height: 8, borderRadius: 3, background: colorOf(c), display: 'inline-block' }} />
                    {nameOf(c)}
                  </span>
                  <small>{`${sets[i]!.length} of ${ALLK.length}`}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.length ? (
              groups.map(({ a, rows }) => (
                <Fragment key={a.id}>
                  <tr className="ah">
                    <td colSpan={cols.length + 1}>{a.n}</td>
                  </tr>
                  {rows.map(({ p, v, dif }) => (
                    <tr key={p.k} className={cx(dif && 'diff')}>
                      <td>{p.l}</td>
                      {v.map((x, i) => (
                        <td key={i}>
                          {x ? (
                            <span className="y" aria-label="Yes">
                              <Check />
                            </span>
                          ) : (
                            <span className="n" aria-label="No">
                              <Dash />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Fragment>
              ))
            ) : (
              <tr>
                <td colSpan={cols.length + 1}>
                  <div className="empty">These roles allow exactly the same things.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
