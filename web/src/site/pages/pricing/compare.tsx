import { useState } from 'react'
import { PLANS } from '@/lib/plans'
import { type Cell, COMPARE, type PlanCol } from './pricing.data'

const COLS: readonly [PlanCol, string][] = [
  ['free', 'c-free'],
  ['starter', 'c-starter'],
  ['pro', 'c-pro hl'],
  ['team', 'c-team'],
  ['ent', 'c-ent'],
]

function Value({ v }: { v: Cell }) {
  if (v === true)
    return (
      <svg className="y" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-label="Included">
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
    )
  if (v === false)
    return (
      <span className="n" aria-label="Not included">
        —
      </span>
    )
  return <>{v}</>
}

/** Every plan side by side. On narrow screens, tabs show one plan at a time. */
export function Compare({ yearly }: { yearly: boolean }) {
  const [show, setShow] = useState<PlanCol>('pro')
  const price = (p: { m: number; y: number }, each = ' a month') => (yearly ? `$${p.y}${each}, yearly` : `$${p.m}${each}`)
  return (
    <section className="sec wrap" id="compare">
      <div className="sec-head reveal">
        <span className="eyebrow">Compare plans</span>
        <h2 className="h2">Everything, side by side</h2>
      </div>
      <div className="cmp-wrap reveal">
        <div className="cmp-tabs" role="group" aria-label="Show plan">
          {(
            [
              ['free', 'Free'],
              ['starter', 'Starter'],
              ['pro', 'Pro'],
              ['team', 'Team'],
              ['ent', 'Enterprise'],
            ] as const
          ).map(([p, label]) => (
            <button key={p} aria-pressed={p === show} onClick={() => setShow(p)}>
              {label}
            </button>
          ))}
        </div>
        <table data-show={show}>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr" style={{ position: 'absolute', left: -9999 }}>
                  Feature
                </span>
              </th>
              <th scope="col" className="c-free">
                Free<small>$0</small>
              </th>
              <th scope="col" className="c-starter">
                Starter<small>{price(PLANS.starter)}</small>
              </th>
              <th scope="col" className="c-pro hl">
                Pro<small>{price(PLANS.pro)}</small>
              </th>
              <th scope="col" className="c-team">
                Team<small>{price(PLANS.team, ' per member')}</small>
              </th>
              <th scope="col" className="c-ent">
                Enterprise<small>Custom</small>
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARE.map(([group, rows]) => (
              <Group key={group} group={group} rows={rows} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Group({ group, rows }: { group: string; rows: (typeof COMPARE)[number][1] }) {
  return (
    <>
      <tr className="grp">
        <th scope="rowgroup" colSpan={1}>
          {group}
        </th>
        {COLS.map(([k, cls]) => (
          <td key={k} className={cls} />
        ))}
      </tr>
      {rows.map(([feature, ...cells]) => (
        <tr key={feature}>
          <th scope="row">{feature}</th>
          {cells.map((v, i) => (
            <td key={i} className={COLS[i]?.[1]}>
              <Value v={v} />
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}
