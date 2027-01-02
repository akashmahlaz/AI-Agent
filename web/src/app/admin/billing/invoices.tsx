// Invoices from when hours past a plan were billed after the month. None are
// made any more: plans and credits are paid ahead, and listed under Payment.
import { money } from '@/app/org/data'
import { printInvoice } from '@/app/pay/invoice'
import { INV, invTotal, type Invoice } from './billing.data'

export function Invoices({ toast, legal, onPay }: { onPay?: (id: string) => void; toast: (m: string) => void; legal: string }) {
  if (!INV.length) return null
  const pdf = (i: Invoice) => {
    const ok = printInvoice({
      number: i.id, date: i.date, period: i.period, to: [legal], paid: i.st !== 'issued', total: money(invTotal(i)),
      lines: [...(i.seatTotal ? [[`Team plan, ${i.seats} seats`, money(i.seatTotal)] as [string, string]] : []), ...(i.extra ? [[`Extra hours, ${i.extra.toLocaleString('en-US')}`, money(i.extraTotal ?? 0)] as [string, string]] : [])],
    })
    if (!ok) toast('Your browser blocked the window. Allow pop-ups for this page and try again.')
  }
  return (
    <div className="blk mt">
      <h2>Invoices</h2>
      <div className="card">
        <table className="tbl">
          <thead>
            <tr>
              <th>Date</th>
              <th className="hide-s">Number</th>
              <th className="num">Amount</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {INV.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.date}
                  <small style={{ display: 'block', color: 'var(--faint)', fontSize: 12.5 }}>{i.period}</small>
                </td>
                <td className="mono hide-s" style={{ color: 'var(--soft)' }}>
                  {i.id}
                </td>
                <td className="num">{money(invTotal(i))}</td>
                <td>
                  <span className={i.st === 'issued' ? 'tag' : 'tag ok'}>
                    <i />
                    {i.st === 'issued' ? 'Not paid' : 'Paid'}
                  </span>
                </td>
                <td style={{ textAlign: 'right' }}>
                  {onPay && i.key && i.st === 'issued' && invTotal(i) > 0 && (
                    <button type="button" className="btn sm pri" onClick={() => onPay(i.key!)}>
                      Pay
                    </button>
                  )}
                  <button type="button" className="btn sm ghost" aria-label={`Open ${i.id} as a PDF`} onClick={() => pdf(i)}>
                    PDF
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
