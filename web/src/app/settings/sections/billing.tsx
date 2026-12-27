// Billing: the plan and its switcher, the card on file, billing details and
// invoices. Invoices and billing details are the workspace's (switching plans waits for payments).
import { Link } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'
import { Check } from '../icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { ApiInvoice } from '@/app/admin/billing/billing.api'
import { COUNTRIES, INVOICES, invoiceTotal, PLAN_RANK, PLANS, type Invoice, type PlanName } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, money, n0, plural, Sec, useStore, wait } from '../store'

type Details = { contacts: string[]; legalName: string | null; country: string | null; taxId: string | null; poNumber: string | null; owner: string | null }

/** "January 1, 2027": the first of next month, when the plan renews. */
const firstOfNext = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
}

/** An invoice row: the server's drafted invoices for the workspace, or the design's sample in development. */
type Row = Invoice & { total: number; status: string; seatPrice: number; extraRate: number }
const fromApi = (i: ApiInvoice): Row => ({
  date: new Date(i.issuedOn).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  id: i.number,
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
  const admin = store.current?.role === 'owner' || store.current?.role === 'admin'
  const bq = useQuery({
    queryKey: ['billing-summary', store.wsId],
    queryFn: () => api<{ invoices: ApiInvoice[] }>(`/workspaces/${store.wsId}/billing`),
    enabled: store.team && admin && !!store.wsId,
    retry: 0,
    staleTime: 60_000,
  })
  const ROWS: Row[] = bq.data
    ? bq.data.invoices.map(fromApi)
    : import.meta.env.DEV
      ? INVOICES.map((i) => ({ ...i, total: invoiceTotal(i), status: 'paid', seatPrice: PLANS.Team.m, extraRate: PLANS.Team.extra ?? 0 }))
      : []
  const { plan, billed, members } = store
  const P = PLANS[plan]
  const [picker, setPicker] = useState(false)
  const [pick, setPick] = useState<PlanName>(plan)
  const [switching, setSwitching] = useState(false)
  const [billName, setBillName] = useState(import.meta.env.DEV ? 'Kirana Labs' : '')
  const [billMail, setBillMail] = useState(import.meta.env.DEV ? 'accounts@example.com' : '')
  const [billTax, setBillTax] = useState('')
  const [billCountry, setBillCountry] = useState<string>(COUNTRIES[0] ?? 'India')
  const [mailBad, setMailBad] = useState(false)
  // The workspace's billing details (the same ones as Admin → Billing).
  const qc = useQueryClient()
  const dq = useQuery({
    queryKey: ['billing-details', store.wsId],
    queryFn: () => api<Details>(`/workspaces/${store.wsId}/billing/details`),
    enabled: store.team && admin && !!store.wsId,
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

  const n = members.length
  const Q = PLANS[pick]
  const up = PLAN_RANK[pick] > PLAN_RANK[plan] ? ' Upgrades start right away and are prorated.' : ''
  const diff =
    pick === plan
      ? `You're on ${pick}${pick === 'Free' ? '.' : `, billed monthly. Yearly billing is $${Q.y} ${Q.perMember ? 'per member ' : ''}a month${pick === 'Team' ? ', 20% less' : ''}.`}`
      : pick === 'Team'
        ? `Team for ${plural(billed, 'member')} is ${money(Q.m * billed)} a month, with ${n0(Q.hrs * billed)} pooled hours.${up}`
        : n > 1
          ? `${pick} is for one person. Remove ${plural(n - 1, 'member')} first.`
          : pick === 'Free'
            ? 'Free keeps your tasks, with Planner and Coder, 20 workspace hours a month and 1 task at a time.'
            : `Pro is $${Q.m} a month, with the full team, 150 workspace hours and 3 tasks in parallel.${up}`
  const canApply = pick !== plan && (pick === 'Team' || n <= 1)

  const apply = async () => {
    setSwitching(true)
    await wait(1200)
    store.setPlan(pick)
    setSwitching(false)
    setPicker(false)
    store.toast(`You're on ${pick} now`)
  }
  const saveDetails = async (e: FormEvent) => {
    e.preventDefault()
    const mail = billMail.trim().toLowerCase()
    const ok = emailOk(mail)
    setMailBad(!ok)
    if (!ok) return
    if (!dq.data) return store.toast('Billing details saved')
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
        text: bq.data ? `Issued ${inv.date} to ${billName || 'you'} · ${inv.status === 'paid' ? 'paid' : 'not charged: payments aren\u2019t connected yet'}` : `Issued ${inv.date} to ${billName || 'you'} · paid with Visa ending 4242`,
        body: (
          <div className={s.inv}>
            <div className={s.ln}>
              <span>
                Team plan, monthly · {inv.members} members × ${inv.seatPrice}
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
          ['Print', 'print'],
          ['Close', 'cancel', 'pri'],
        ],
      })
      .then((r) => r === 'print' && print())
  }

  const perks = [
    P.perMember ? `${plural(billed, 'member')} · ${money(store.monthlyCost)} a month` : `1 person · ${plan === 'Free' ? 'no charge' : money(P.m) + ' a month'}`,
    P.perMember ? `${n0(store.includedHours)} workspace hours, pooled (${P.hrs} per member)` : `${P.hrs} workspace hours a month`,
    P.perMember ? `${P.par} tasks in parallel per member, ${P.par * billed} in all` : P.par === 1 ? '1 task at a time' : `${P.par} tasks in parallel`,
    plan === 'Free' ? `Hours reset ${firstOfNext()}` : `Renews ${firstOfNext()}`,
  ]

  return (
    <Sec id="billing" desc="You pay us for the agent team and the private workspaces it works in. Model costs go straight to your providers on your own keys.">
      <div className={s.plan}>
        <div className={s.top2}>
          <div>
            <div className={s.nm}>Current plan</div>
            <div className={s.price}>
              {plan === 'Free' ? (
                <>
                  Free <small>· no charge, no card needed</small>
                </>
              ) : (
                <>
                  {plan}{' '}
                  <small>
                    · ${P.m} {P.perMember ? 'per member ' : ''}a month, billed monthly
                  </small>
                </>
              )}
            </div>
          </div>
          <div className={s.acts}>
            <button type="button" className={s.btn} onClick={() => setPicker((o) => !o)}>
              Change plan
            </button>
          </div>
        </div>
        <ul>
          {perks.map((t) => (
            <li key={t}>
              <Check />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </div>
      {picker && (
        <div className={s.card}>
          <div className={s.plans} role="radiogroup" aria-label="Plans">
            {(
              [
                ['Free', '1 person · Planner and Coder · 20 workspace hours a month · 1 task at a time', '$0', ''],
                ['Pro', '1 person · the full team · 150 workspace hours a month · 3 tasks in parallel · $0.30 per extra hour', '$24', '/ month'],
                ['Team', 'No member limit · 250 hours per member, pooled · 6 tasks in parallel per member · $0.25 per extra hour', '$40', '/ member'],
              ] as const
            ).map(([v, d, price, per]) => (
              <label key={v} className={s.planopt}>
                <input type="radio" name="plan" value={v} checked={pick === v} onChange={() => setPick(v)} />
                <span>
                  <b>{v}</b>
                  <small>{d}</small>
                </span>
                <span className={s.pr}>
                  {price} {per && <small>{per}</small>}
                </span>
              </label>
            ))}
            <Link className={s.planopt} to="/enterprise">
              <span />
              <span>
                <b>Enterprise</b>
                <small>Single sign-on and SCIM · data residency in the US, EU or India · annual agreement</small>
              </span>
              <span className={s.pr} style={{ fontSize: 13.5 }}>
                Talk to us →
              </span>
            </Link>
          </div>
          <div className={s.cfoot}>
            <small>{diff}</small>
            <button
              type="button"
              className={s.btn}
              onClick={() => {
                setPicker(false)
                setPick(plan)
              }}
            >
              Cancel
            </button>
            <button type="button" className={cx(s.btn, s.pri)} disabled={!canApply || switching} onClick={() => void apply()}>
              {switching ? (
                <>
                  <span className={s.spin} />
                  Switching
                </>
              ) : (
                'Switch plan'
              )}
            </button>
          </div>
        </div>
      )}
      <div className={s.blk}>
        <h2>Payment method</h2>
        <div className={s.card}>
          <div className={s.row}>
            <span className={s.cardvis} aria-hidden />
            <div className={s.rl}>
              {import.meta.env.DEV ? (
                <>
                  <b>Visa ending 4242</b>
                  <small>Expires 08/28 · charged on the 1st of each month</small>
                </>
              ) : (
                <>
                  <b>No card on file</b>
                  <small>Payments aren{'\u2019'}t connected yet, so nothing is charged.</small>
                </>
              )}
            </div>
            <div className={s.rc}>
              <button
                type="button"
                className={cx(s.btn, s.sm)}
                onClick={() =>
                  void store.dialog({
                    title: 'Update payment method',
                    text: "Card details are entered on our payment processor's secure page, never in this app. You'll come back here when you're done.",
                    actions: [
                      ['Not now', 'cancel'],
                      ['Continue to secure page', 'cancel', 'pri'],
                    ],
                  })
                }
              >
                Update
              </button>
            </div>
          </div>
        </div>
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
                    No invoices yet. The first one is drafted at the start of next month.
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
                      {inv.status === 'paid' ? 'Paid' : 'Not charged'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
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
