// One combined bill for every workspace: the total and each workspace's
// share, sharing unused hours across workspaces, the per-workspace table
// with editable cost centers, and the purchase order.
import { useState } from 'react'
import { EXTRA, fmt, money, PRICE } from '@/app/org/data'
import { Switch } from '@/app/ui-kit/controls'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { Square } from './bits'
import { MONTH, NEXT_BILL, PO, poolOf, spendOf, totals, type Workspace, type WsId } from './workspaces.data'

type Toast = (text: string, undo?: () => void) => void

export function CombinedBill({
  wss,
  share,
  loading,
  onShare,
  onCostCenter,
  toast,
  po: poProp,
  onPo,
  billedTo,
  rates,
}: {
  /** Live: the saved purchase order, who the bill goes to and the plan's rates. */
  po?: string
  onPo?: (po: string) => Promise<unknown>
  billedTo?: { name: string; email: string | null }
  rates?: { seat: number; extra: number }
  wss: Workspace[]
  share: boolean
  loading?: boolean
  onShare: (on: boolean) => void
  onCostCenter: (ws: WsId, cc: string) => void
  toast: Toast
}) {
  const T = totals(wss, share)
  const [po, setPo] = useState(poProp ?? PO)
  const [poOpen, setPoOpen] = useState(false)
  const [poIn, setPoIn] = useState('')
  const [poBad, setPoBad] = useState(false)
  return (
    <div className="blk mt" id="bill">
      <h2>
        One combined bill <small>{MONTH}, so far</small>
        <span className="sp" />
        <button className="btn sm" type="button" onClick={() => toast('Downloading invoice KG-2026-12 (PDF)')}>
          Download last invoice
        </button>
      </h2>
      <div className="card">
        <div className="billtop">
          <div className="big">
            {loading ? '$4,135' : money(T.total)}
            <small>{loading ? `Invoice KG-2027-01 on ${NEXT_BILL}` : `Invoice KG-2027-01 on ${NEXT_BILL} · ${T.people} seats`}</small>
          </div>
          <div className="stack10">
            <div className="split" aria-hidden>
              {!loading && wss.map((w, i) => <i key={w.id} className={w.c} style={{ flexGrow: spendOf(w, i, T, share) }} />)}
            </div>
            <div className="lg">
              {!loading &&
                wss.map((w, i) => (
                  <span key={w.id}>
                    <i className={w.c} />
                    {w.n} · {money(spendOf(w, i, T, share))}
                  </span>
                ))}
            </div>
          </div>
        </div>
        <div className="row" style={{ borderTop: '1px solid var(--line)' }}>
          <div className="rl">
            <b>Share unused hours across workspaces</b>
            <small>Hours each workspace doesn't use this month cover another's extra hours before anything is charged.</small>
          </div>
          <div className="rc">
            <Switch checked={share} onChange={onShare} label="Share unused hours across workspaces" />
          </div>
        </div>
        <div className="tblwrap" style={{ borderTop: '1px solid var(--line)' }}>
          <table className="tbl">
            {!loading && (
              <>
                <thead>
                  <tr>
                    <th>Workspace</th>
                    <th className="num">Seats</th>
                    <th className="num">Seat cost</th>
                    <th className="num">Hours used</th>
                    <th className="num">Extra hours</th>
                    <th className="num">Subtotal</th>
                    <th>Cost center</th>
                  </tr>
                </thead>
                <tbody>
                  {wss.map((w, i) => {
                    const ex = T.extraEach[i]!
                    return (
                      <tr key={w.id}>
                        <td>
                          <span className="who">
                            <Square w={w} style={{ width: 24, height: 24, borderRadius: 7, fontSize: 10 }} />
                            {w.n}
                          </span>
                        </td>
                        <td className="num">{w.members}</td>
                        <td className="num">{money(w.members * PRICE)}</td>
                        <td className="num">
                          {fmt(w.hours)} <span className="muted">/ {fmt(poolOf(w))}</span>
                        </td>
                        <td className="num">
                          {ex ? (
                            <>
                              <span className={share ? 'strike' : 'x'}>
                                {fmt(ex)} h · {money(ex * EXTRA)}
                              </span>
                              {share && (
                                <>
                                  <br />
                                  <span className="muted" style={{ fontSize: 11.5 }}>
                                    covered by unused hours
                                  </span>
                                </>
                              )}
                            </>
                          ) : (
                            <span className="muted">0</span>
                          )}
                        </td>
                        <td className="num">{money(spendOf(w, i, T, share))}</td>
                        <td>
                          <input
                            key={w.cc}
                            className="ccin"
                            defaultValue={w.cc}
                            aria-label={`Cost center for ${w.n}`}
                            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                            onBlur={(e) => {
                              const inp = e.currentTarget
                              const v = inp.value.trim().toUpperCase()
                              if (v === w.cc) return void (inp.value = w.cc)
                              if (!/^[A-Z0-9-]{2,16}$/.test(v)) {
                                inp.value = w.cc
                                toast('Cost centers use letters, numbers and dashes')
                                return
                              }
                              inp.value = v
                              onCostCenter(w.id, v)
                              toast(`${w.n} bills to cost center ${v}`)
                            }}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="num">{T.people}</td>
                    <td className="num">{money(T.seats)}</td>
                    <td className="num">
                      {fmt(T.hrs)} / {fmt(T.pool)}
                    </td>
                    <td className="num">{T.extra ? `${fmt(T.extra)} h · ${money(T.extra * EXTRA)}` : '0'}</td>
                    <td className="num">{money(T.total)}</td>
                    <td />
                  </tr>
                </tfoot>
              </>
            )}
          </table>
        </div>
        <div className="billmeta">
          <div>
            <small>Billed to</small>
            <b>{billedTo ? [billedTo.name, billedTo.email].filter(Boolean).join(' · ') : 'Kirana Group · finance@kirana.example'}</b>
          </div>
          <div>
            <small>Purchase order</small>
            <b>
              <span className="mono">{po}</span>{' '}
              <button
                className="btn ghost sm"
                type="button"
                style={{ height: 24, padding: '0 6px', marginLeft: 4 }}
                onClick={() => {
                  setPoIn(po)
                  setPoBad(false)
                  setPoOpen(true)
                }}
              >
                Change
              </button>
            </b>
          </div>
          <div>
            <small>Rates</small>
            <b>{rates ? `${money(rates.seat)} a seat a month · $${rates.extra.toFixed(2)} an extra hour` : '$40 a seat a month · $0.25 an extra hour'}</b>
          </div>
        </div>
      </div>
      <Dialog
        open={poOpen}
        onClose={() => setPoOpen(false)}
        title="Purchase order number"
        sub={`Printed on every invoice from ${NEXT_BILL}.`}
        actions={
          <>
            <button className="btn" type="submit" value="cancel" formNoValidate>
              Cancel
            </button>
            <button className="btn pri" type="submit" value="save">
              Save
            </button>
          </>
        }
        onSubmit={(v) => {
          if (v !== 'save') return
          const val = poIn.trim()
          if (!/^[A-Za-z0-9-]{1,24}$/.test(val)) {
            setPoBad(true)
            return false
          }
          const was = po
          setPo(val)
          if (!onPo) return void toast('Purchase order saved for the next invoice')
          onPo(val).then(
            () => toast('Purchase order saved for the next invoice'),
            () => {
              setPo(was)
              toast('Couldn\u2019t save the purchase order. Try again.')
            },
          )
        }}
      >
        <div className="fld">
          <label htmlFor="poIn">PO number</label>
          <input
            className={cx('inp mono', poBad && 'bad')}
            id="poIn"
            autoComplete="off"
            value={poIn}
            onChange={(e) => setPoIn(e.target.value)}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
          />
          {poBad && <span className="err">Use letters, numbers and dashes, up to 24 characters.</span>}
        </div>
      </Dialog>
    </div>
  )
}
