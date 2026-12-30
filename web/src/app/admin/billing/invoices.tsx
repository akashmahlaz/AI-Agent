// Invoices: the upcoming estimate and past invoices; open one to read it.
import { useState } from 'react'
import { fmt, money } from '@/app/org/data'
import { NAME } from '@/lib/brand'
import { Dialog } from '@/app/ui-kit/dialog'
import { EXTRA, INV, PRICE, invTotal, type Invoice } from './billing.data'
import { Skel, Svg } from './bits'
import { printInvoice } from '@/app/pay/invoice'

export function Invoices({ mode, failed, toast, live, onPay }: { onPay?: (id: string) => void; mode: 'filled' | 'loading' | 'empty'; failed: boolean; toast: (m: string) => void; live?: { date: string; period: string; seats: number; total: number; legal: string } }) {
  const pdf = (i: Invoice) => {
    if (!live) return toast(`${i.id}.pdf is downloading`)
    const seatsTotal = i.seatTotal ?? 0
    const ok = printInvoice({
      number: i.id, date: i.date, period: i.period, to: [live.legal], paid: i.st !== 'issued', total: money(invTotal(i)),
      lines: [...(seatsTotal ? [[`Team plan · ${i.seats} seats`, money(seatsTotal)] as [string, string]] : []), ...(i.extra ? [[`Extra hours · ${fmt(i.extra)}`, money(i.extraTotal ?? 0)] as [string, string]] : [])],
    })
    if (!ok) toast('Your browser blocked the window. Allow pop-ups for this page and try again.')
  }
  const [open, setOpen] = useState<Invoice | null>(null)
  let body
  if (mode === 'loading')
    body = (
      <div style={{ padding: '16px 18px', display: 'grid', gap: 12 }}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skel key={i} h={14} />
        ))}
      </div>
    )
  else if (mode === 'empty')
    body = (
      <div className="newbox">
        <b>No invoices yet</b>
        <small>Your first invoice comes on January 1: $40 for your seat, plus any seats you add before then, prorated.</small>
      </div>
    )
  else
    body = (
      <table className="tbl">
        <thead>
          <tr>
            <th>Date</th>
            <th className="hide-s">Number</th>
            <th className="hide-s">For</th>
            <th className="num">Amount</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <b style={{ fontWeight: 500 }}>{live ? live.date : 'Jan 1, 2027'}</b>
              <small style={{ display: 'block', color: 'var(--faint)', fontSize: 12.5 }}>{live ? live.period : 'December 2026'} · upcoming</small>
            </td>
            <td className="mono hide-s" style={{ color: 'var(--faint)' }}>
              Draft
            </td>
            <td className="hide-s" style={{ color: 'var(--soft)' }}>
              {live ? 'Extra hours' : '48 seats · extra hours if any'}
            </td>
            <td className="num">{live ? money(live.total) : '$1,920'}</td>
            <td>
              <span className="tag">Estimate</span>
            </td>
            <td />
          </tr>
          {INV.map((i, k) => (
            <tr key={i.id} className="inv-r" tabIndex={0} onClick={() => setOpen(i)} onKeyDown={(e) => e.key === 'Enter' && setOpen(i)}>
              <td>
                <b style={{ fontWeight: 500 }}>{i.date}</b>
                <small style={{ display: 'block', color: 'var(--faint)', fontSize: 12.5 }}>{i.period}</small>
              </td>
              <td className="mono hide-s" style={{ color: 'var(--soft)' }}>
                {i.id}
              </td>
              <td className="hide-s" style={{ color: 'var(--soft)' }}>
                {live && !i.seatTotal ? '' : `${i.seats} seat${i.seats > 1 ? 's' : ''}`}
                {i.extra ? (live && !i.seatTotal ? '' : ' · ') + fmt(i.extra) + ' extra hours' : ''}
              </td>
              <td className="num">{money(invTotal(i))}</td>
              <td>
                {failed && k === 0 ? (
                  <span className="tag red">
                    <i />
                    Retrying Dec 27
                  </span>
                ) : i.st === 'issued' ? (
                  <span className="tag">
                    <i />
                    Not paid
                  </span>
                ) : (
                  <span className="tag ok">
                    <i />
                    Paid
                  </span>
                )}
              </td>
              <td style={{ textAlign: 'right' }}>
                {onPay && i.key && i.st === 'issued' && invTotal(i) > 0 && (
                  <button type="button" className="btn sm pri" onClick={(e) => (e.stopPropagation(), onPay(i.key!))}>
                    Pay
                  </button>
                )}
                <button
                  type="button"
                  className="btn sm ghost"
                  aria-label={`Download ${i.id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    pdf(i)
                  }}
                >
                  <Svg size={14}>
                    <path d="M8 2.5v8M4.8 7.5L8 10.7l3.2-3.2M3 13.5h10" />
                  </Svg>
                  PDF
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  const seatAmt = open ? (open.seatTotal ?? Math.round(open.seats * PRICE * (open.pro || 1))) : 0
  return (
    <div className="blk mt">
      <h2>
        Invoices<span className="sp" />
        <small>{live ? 'Issued on the 1st' : 'Paid automatically on the 1st'}</small>
      </h2>
      <div className="card">{body}</div>
      <Dialog
        open={open != null}
        onClose={() => setOpen(null)}
        title={open?.id ?? 'Invoice'}
        sub={open ? (open.st === 'issued' ? `Issued ${open.date} · ${open.period} · not paid yet` : live ? `Issued ${open.date} · ${open.period} · paid` : `Issued ${open.date} · ${open.period} · paid with the Visa ending in 4242`) : ''}
        left={live ? live.legal : 'Kirana Labs Private Limited · GSTIN 29ABCDE1234F1Z5'}
        actions={
          <>
            <button className="btn" value="close">
              Close
            </button>
            <button type="button" className="btn pri" onClick={() => open && pdf(open)}>
              Download PDF
            </button>
          </>
        }
      >
        {open && (
          <div className="doc">
            <div className="hd">
              <span>
                <b>{NAME}</b>
                <br />
                <span style={{ color: 'var(--faint)' }}>Billed to {live ? live.legal : 'Kirana Labs Private Limited, Bengaluru'}</span>
              </span>
              <span className="mono" style={{ color: 'var(--faint)', textAlign: 'right' }}>
                {open.id}
                <br />
                {open.date}
              </span>
            </div>
            <table>
              <tbody>
                {(!live || seatAmt > 0) && <tr>
                  <td>
                    Team plan · {open.seats} seat{open.seats > 1 ? 's' : ''} × $40{open.pro ? ' · from ' + open.date.replace(', 2026', '') + ', prorated' : ''}
                  </td>
                  <td>{money(seatAmt)}</td>
                </tr>}
                {open.extra > 0 && (
                  <tr>
                    <td>Extra hours · {fmt(open.extra)} × $0.25</td>
                    <td>{money(open.extraTotal ?? open.extra * EXTRA)}</td>
                  </tr>
                )}
                {!live && (
                  <tr>
                    <td>Integrated GST (reverse charge)</td>
                    <td>$0</td>
                  </tr>
                )}
                <tr className="t">
                  <td>{open.st === 'issued' ? 'Total' : 'Total paid'}</td>
                  <td>{money(invTotal(open))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Dialog>
    </div>
  )
}
