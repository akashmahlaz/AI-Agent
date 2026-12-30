// An invoice as a page of its own, to print or save as a PDF.
import { NAME } from '@/lib/brand'

export interface Paper {
  number: string
  date: string
  period: string
  to: string[]
  lines: [what: string, amount: string][]
  total: string
  paid: boolean
}
const safe = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Opens the print window; false when the browser blocked it. */
export function printInvoice(p: Paper): boolean {
  const w = window.open('', '_blank', 'width=800,height=900')
  if (!w) return false
  w.opener = null
  w.document.write(`<!doctype html><title>${safe(p.number)}</title><style>
body{font:14px/1.6 system-ui,sans-serif;color:#0b0b10;margin:56px;max-width:640px}
h1{font-size:22px;font-weight:600;margin:0}header{display:flex;justify-content:space-between;margin-bottom:40px}
table{width:100%;border-collapse:collapse;margin-top:32px}td{padding:10px 0;border-bottom:1px solid #ddd}td+td{text-align:right}tr:last-child td{font-weight:600;border:0}
small{color:#666}</style><header><div><h1>${safe(NAME)}</h1><small>Invoice</small></div><div style="text-align:right">${safe(p.number)}<br>${safe(p.date)}<br><small>${p.paid ? 'Paid' : 'Not paid yet'}</small></div></header>
<div><small>Billed to</small><br>${p.to.filter(Boolean).map(safe).join('<br>')}</div>
<table>${p.lines.map(([a, b]) => `<tr><td>${safe(a)}</td><td>${safe(b)}</td></tr>`).join('')}<tr><td>Total</td><td>${safe(p.total)}</td></tr></table><p><small>${safe(p.period)}</small></p>`)
  w.document.close()
  w.focus()
  w.print()
  return true
}
