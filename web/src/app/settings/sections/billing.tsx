// Billing: the plan, its payment, billing details and invoices, for one
// person and for who runs a team.
import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { ApiInvoice } from '@/app/admin/billing/billing.api'
import { COUNTRIES, INVOICES, invoiceTotal, PLANS, type Invoice } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, Sec, useStore } from '../store'
import { errText, payInvoice } from '@/app/pay/api'
import { printInvoice } from '@/app/pay/invoice'
import { Payment } from '@/app/pay/payment'
import { PlanCard } from './plan'

type Details = { contacts: string[]; legalName: string | null; country: string | null; taxId: string | null; poNumber: string | null; owner: string | null }

/** An invoice row: the server's drafted invoices for the workspace, or the design's sample in development. */
type Row = Invoice & { key?: string; total: number; status: string; seatPrice: number; extraRate: number }
const fromApi = (i: ApiInvoice): Row => ({
  date: new Date(i.issuedOn).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  id: i.number,
  key: i.id,
  members: i.seats,
  extraHours: i.extraHours,
  extraMonth: new Date(i.period).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }),
  total: i.totalCents / 100,
  status: i.status,
  seatPrice: i.seats ? i.seatCents / 100 / i.seats : 0,
  extraRate: i.extraHours ? i.extraCents / 100 / i.extraHours : 0,
})

export function Billing() {
  const store = useStore()
  const bq = useQuery({
    queryKey: ['billing-summary', store.wsId],
    queryFn: () => api<{ invoices: ApiInvoice[] }>(`/workspaces/${store.wsId}/billing`),
    enabled: !!store.wsId,
    retry: 0,
    staleTime: 60_000,
  })
  const ROWS: Row[] = bq.data
    ? bq.data.invoices.map(fromApi)
    : import.meta.env.DEV
      ? INVOICES.map((i) => ({ ...i, total: invoiceTotal(i), status: 'paid', seatPrice: PLANS.Team.m, extraRate: PLANS.Team.extra ?? 0 }))
      : []
  const [billName, setBillName] = useState(import.meta.env.DEV ? 'Kirana Labs' : '')
  const [billMail, setBillMail] = useState(import.meta.env.DEV ? 'accounts@example.com' : '')
  const [billTax, setBillTax] = useState('')
  const [billCountry, setBillCountry] = useState<string>(COUNTRIES[0] ?? 'India')
  const [mailBad, setMailBad] = useState(false)
  const qc = useQueryClient()
  const dq = useQuery({
    queryKey: ['billing-details', store.wsId],
    queryFn: () => api<Details>(`/workspaces/${store.wsId}/billing/details`),
    enabled: !!store.wsId,
    retry: 0,
  })
  useEffect(() => {
    const d = dq.data
    if (!d) return
    setBillName(d.legalName ?? store.current?.name ?? '')
    setBillMail(d.contacts[0] ?? d.owner ?? '')
    setBillTax(d.taxId ?? '')
    if (d.country && (COUNTRIES as readonly string[]).includes(d.country)) setBillCountry(d.country)
  }, [dq.data, store.current?.name])

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault()
    const mail = billMail.trim().toLowerCase()
    const ok = emailOk(mail)
    setMailBad(!ok)
    if (!ok) return
    if (!dq.data) return store.toast('Your billing details haven\u2019t loaded yet. Try again in a moment.')
    // The first contact is where invoices go; the others stay.
    const contacts = [mail, ...dq.data.contacts.slice(1).filter((c) => c !== mail)]
    try {
      const next = await api<Details>(`/workspaces/${store.wsId}/billing/details`, {
        method: 'PUT',
        body: JSON.stringify({ contacts, legalName: billName, country: billCountry, taxId: billTax, poNumber: dq.data.poNumber ?? '' }),
      })
      qc.setQueryData(['billing-details', store.wsId], next)
      store.toast('Billing details saved')
    } catch (err) {
      store.toast(err instanceof Error ? err.message : 'Could not save the billing details')
    }
  }
  const viewInvoice = (i: number) => {
    const inv = ROWS[i]!
    const base = inv.members * inv.seatPrice
    const extra = inv.extraHours * inv.extraRate
    const total = inv.total
    void store
      .dialog({
        title: `Invoice ${inv.id}`,
        text: bq.data ? `Issued ${inv.date} to ${billName || 'you'} · ${inv.status === 'paid' ? 'paid' : 'not paid yet'}` : `Issued ${inv.date} to ${billName || 'you'} · paid with Visa ending 4242`,
        body: (
          <div className={s.inv}>
            <div className={s.ln}>
              <span>
                {base > 0 ? `Plan · ${inv.members} × $${inv.seatPrice}` : 'Plan, paid separately'}
              </span>
              <span className="mono">${base.toFixed(2)}</span>
            </div>
            {extra > 0 && (
              <div className={s.ln}>
                <span>
                  Extra workspace hours in {inv.extraMonth} · {inv.extraHours} × ${inv.extraRate.toFixed(2)}
                </span>
                <span className="mono">${extra.toFixed(2)}</span>
              </div>
            )}
            <div className={s.ln}>
              <span>Model usage</span>
              <span style={{ color: 'var(--faint)' }}>Billed by your providers</span>
            </div>
            <div className={cx(s.ln, s.tot)}>
              <span>{inv.status === 'paid' ? 'Total paid' : 'Total'}</span>
              <span className="mono">${total.toFixed(2)}</span>
            </div>
          </div>
        ),
        actions: [
          ['Save as PDF', 'print'],
          ['Close', 'cancel', 'pri'],
        ],
      })
      .then((r) => {
        if (r !== 'print') return
        const ok = printInvoice({
          number: inv.id, date: inv.date, period: inv.extraMonth ?? '', to: [billName, billMail, billTax, billCountry], paid: inv.status === 'paid', total: `$${total.toFixed(2)}`,
          lines: [...(base > 0 ? [[`Plan · ${inv.members} × $${inv.seatPrice}`, `$${base.toFixed(2)}`] as [string, string]] : []), ...(extra > 0 ? [[`Extra workspace hours in ${inv.extraMonth} · ${inv.extraHours} × $${inv.extraRate.toFixed(2)}`, `$${extra.toFixed(2)}`] as [string, string]] : [])],
        })
        if (!ok) store.toast('Your browser blocked the window. Allow pop-ups for this page and try again.')
      })
  }

  return (
    <Sec id="billing" desc="You pay us for the agent and the private workspaces it works in. Your own model keys are billed by their providers.">
      <PlanCard canChange={store.current?.role === 'owner'} />
      <div className={cx(s.blk, 'kit')} style={{ background: 'none' }} id="payment">
        <h2>Payment</h2>
        {store.wsId && <Payment ws={store.wsId} team={store.team} owner={store.current?.role === 'owner'} members={store.billed} toast={store.toast} />}
      </div>
      <div className={s.blk}>
        <h2>Billing details</h2>
        <form className={s.card} noValidate onSubmit={(e) => void saveDetails(e)}>
          <div className={s.form2}>
            <div className={s.fld}>
              <label htmlFor="bName">Company or name</label>
              <input className={s.inp} id="bName" value={billName} onChange={(e) => setBillName(e.target.value)} />
            </div>
            <div className={s.fld}>
              <label htmlFor="bMail">Invoices go to</label>
              <input className={cx(s.inp, mailBad && s.bad)} id="bMail" type="email" value={billMail} onChange={(e) => setBillMail(e.target.value)} />
              {mailBad && <span className={s.err}>Enter a valid email address.</span>}
            </div>
            <div className={s.fld}>
              <label htmlFor="bTax">
                GSTIN or VAT number <span style={{ color: 'var(--faint)', fontWeight: 400 }}>· optional</span>
              </label>
              <input className={cx(s.inp, 'mono')} id="bTax" placeholder="22AAAAA0000A1Z5" value={billTax} onChange={(e) => setBillTax(e.target.value.toUpperCase())} />
            </div>
            <div className={s.fld}>
              <label htmlFor="bCountry">Country</label>
              <select className={s.sel} id="bCountry" value={billCountry} onChange={(e) => setBillCountry(e.target.value)}>
                {COUNTRIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <div className={s.cfoot}>
            <small>Shown on every invoice.</small>
            <button className={cx(s.btn, s.pri)} type="submit">
              Save details
            </button>
          </div>
        </form>
      </div>
      <div className={s.blk}>
        <h2>Invoices</h2>
        <div className={s.card}>
          <table className={s.tbl}>
            <thead>
              <tr>
                <th>Date</th>
                <th className={s['hide-s']}>Invoice</th>
                <th>Amount</th>
                <th className={s['hide-s']}>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {!ROWS.length && (
                <tr>
                  <td colSpan={5} style={{ color: 'var(--faint)' }}>
                    No invoices yet. One is made only for a month with extra hours.
                  </td>
                </tr>
              )}
              {ROWS.map((inv, i) => (
                <tr key={inv.id}>
                  <td>{inv.date}</td>
                  <td className={cx(s['hide-s'], 'mono')}>{inv.id}</td>
                  <td className="mono">${inv.total.toFixed(2)}</td>
                  <td className={s['hide-s']}>
                    <span className={cx(s.tag, inv.status === 'paid' && s.ok)}>
                      <i />
                      {inv.status === 'paid' ? 'Paid' : 'Not paid'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {inv.key && inv.status === 'issued' && inv.total > 0 && store.wsId && (
                      <button type="button" className={cx(s.btn, s.sm, s.pri)} style={{ marginRight: 6 }} onClick={() => void payInvoice(store.wsId!, inv.key!).catch((e: unknown) => store.toast(errText(e)))}>
                        Pay
                      </button>
                    )}
                    <button type="button" className={cx(s.btn, s.sm)} onClick={() => viewInvoice(i)}>
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Sec>
  )
}
