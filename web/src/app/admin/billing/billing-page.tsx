import '@/app/ui-kit/kit.css'
import './billing.css'
// The admin console's company billing (design: org-billing.html): the next
// invoice, seats, pooled hours and plan; budgets by group with the month run
// forward; daily usage; extra hours and their cap; the payment method;
// invoices; billing contacts and tax details. Four preview states: Filled,
// Loading, New workspace and Payment failed. Sample data until the server
// has billing.
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { money } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Dialog } from '@/app/ui-kit/dialog'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { AdminTop } from '../shell'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { DEF_B, SEATS, TAX0, USED, cloneB, type Budget, type Budgets as BudgetMap, type TaxForm } from './billing.data'
import { applyLive, applySample, billingApi, useLiveBilling } from './billing.api'
import { Svg, useBillingToast } from './bits'
import { Tiles } from './tiles'
import { Budgets } from './budgets'
import { Usage } from './usage'
import { ExtraHours, PaymentMethod } from './extra'
import { Payment } from '@/app/pay/payment'
import { errText, payInvoice } from '@/app/pay/api'
import { Invoices } from './invoices'
import { TaxDetails } from './tax'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace'],
  ['error', 'Payment failed'],
] as const

export function BillingPage() {
  const [state, setState] = usePreview(STATES)
  const [toastNode, toast] = useBillingToast()
  // Outside development the page starts loading, never on the sample.
  const [loading, setLoading] = useState(state === 'loading' || !DESIGN_TOOLS)
  const [loadErr, setLoadErr] = useState(false)
  const [B, setB] = useState<BudgetMap>(() => cloneB(DEF_B))
  const [capUsd, setCapUsd] = useState(500)
  const capToasted = useRef(500)
  const [yearly, setYearly] = useState(false)
  const [yOpen, setYOpen] = useState(false)
  const [failed, setFailed] = useState(state === 'error')
  const [fixing, setFixing] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const wsId = useWorkspaceId()
  const wsNow = useWorkspaces().current
  const isLive = state === 'filled' && !!wsId
  const q = useLiveBilling(wsId, isLive)
  const live = isLive ? q.data : undefined
  // The yearly dialog's numbers: the live seats and prices, or the design's.
  const yr = live ? { seats: live.b.seats, pm: live.b.priceMonthly, py: live.b.priceYearly } : { seats: 48, pm: 40, py: 32 }
  // A fresh draw of the lists once the live figures are in.
  const [drawn, setDrawn] = useState(0)

  // The live workspace's billing fills the page's lists.
  useEffect(() => {
    if (!isLive) return
    if (!live) {
      setLoading(true)
      return
    }
    applyLive(live)
    setB(cloneB(DEF_B))
    setCapUsd(live.b.cap)
    capToasted.current = live.b.cap
    setYearly(live.b.interval === 'year')
    setFailed(false)
    setLoading(false)
    setDrawn((n) => n + 1)
  }, [isLive, live])
  useEffect(() => {
    // A failed read shows the error with a retry, never the sample.
    if (isLive && q.isError && !q.data) {
      setLoadErr(true)
      setLoading(false)
    } else if (q.data) setLoadErr(false)
  }, [isLive, q.isError, q.data])

  // Draw a preview state, as the design's preview switch does.
  useEffect(() => {
    // Outside development the page waits for the live workspace; it never draws the sample.
    if (isLive || !DESIGN_TOOLS) return
    applySample()
    timers.current.forEach(clearTimeout)
    timers.current = []
    setB(cloneB(DEF_B))
    setFailed(state === 'error')
    setFixing(false)
    setLoading(state === 'loading')
    if (state === 'loading') later(() => setLoading(false), 1600)
  }, [state, later, isLive])
  const liveOps = wsId && live
    ? {
        save: async (id: string, b: Budget) => void (await billingApi.budget(wsId, id, b)),
        grant: async (id: string, hours: number) => void (await billingApi.grant(wsId, id, hours)),
      }
    : undefined
  const saveDetails = wsId && live ? async (f: TaxForm) => void (await billingApi.details(wsId, f)) : undefined
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const month = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  const empty = state === 'empty'
  const mode = loading ? 'loading' : empty ? 'empty' : 'filled'
  // The live read failed: say so, offer a retry, and draw nothing else.
  if (loadErr)
    return (
      <div className="wrap pg-billing">
        <AdminTop />
        <div className="phead">
          <div className="tx">
            <h1>Billing</h1>
          </div>
        </div>
        <div className="errbox" role="alert">
          <Svg>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </Svg>
          <span className="sp">Billing didn{'\u2019'}t load. Nothing has changed; try again in a moment.</span>
          <button type="button" className="btn sm" onClick={() => void q.refetch()}>
            Try again
          </button>
        </div>
        {toastNode}
      </div>
    )
  return (
    <div className="wrap pg-billing">
      <AdminTop>
        <Link className="btn" to={route('/pricing')}>
          <Svg size={14} sw={1.5}>
            <circle cx="8" cy="8" r="5.5" />
            <path d="M8 7.2v3.6M8 5.2v.1" />
          </Svg>
          How pricing works
        </Link>
      </AdminTop>

      <div className="phead">
        <div className="tx">
          <h1>Billing</h1>
          <p>
            {empty
              ? 'Team plan · 1 seat at $40 a month. Each seat brings 250 workspace hours to a shared pool, and each group gets a slice of it.'
              : live
                ? `${live.b.seats} seat${live.b.seats === 1 ? '' : 's'}. Each brings 250 workspace hours a month to a shared pool, and each group gets a slice of it.`
                : 'Team plan · 48 seats at $40 a member each month · renews January 1. Each seat brings 250 workspace hours to a shared pool, and each group gets a slice of it.'}
          </p>
        </div>
      </div>
      {failed && (
        <div className="errbox alertbar">
          <Svg>
            <rect x="1.8" y="3.5" width="12.4" height="9" rx="2" />
            <path d="M1.8 6.5h12.4" />
          </Svg>
          <span className="sp">The Visa ending in 4242 was declined for the December 1 invoice ($1,993). We’ll try again on December 27. Tasks keep running until January 3.</span>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setFixing(true)
              later(() => {
                setFailed(false)
                setFixing(false)
                toast('Paid $1,993 with the new card. Thanks.')
              }, 1100)
            }}
          >
            {fixing ? (
              <>
                <span className="spin" />
                Charging
              </>
            ) : (
              'Update card'
            )}
          </button>
        </div>
      )}

      {live && wsId && (
        <section className="blk" id="plan-pay" style={{ marginBottom: 22 }}>
          <h2>Plan and payment</h2>
          <Payment ws={wsId} team owner={wsNow?.role === 'owner'} members={live.b.seats} toast={toast} />
        </section>
      )}

      <Tiles n={empty ? 1 : SEATS} used={empty ? 6 : USED} inv={empty ? 40 : live ? live.b.upcoming.total : 1920} invited={live ? Math.min(live.b.invited, 12) : 3} extra={live ? live.b.extra : 0} loading={loading} yearly={yearly} onYearly={() => (live ? document.getElementById('plan-pay')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) : setYOpen(true))} onMonthly={() => setYearly(false)} live={live ? { date: new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(live.b.upcoming.date)), month: new Date().toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }), seatsMonth: live.b.seatsMonth, yearly: live.b.interval === 'year' } : undefined} />

      <Budgets key={'budgets' + drawn} B={B} setB={setB} capUsd={capUsd} mode={mode} toast={toast} live={liveOps} />

      <Usage key={'usage' + drawn} B={B} mode={mode} />

      <div className="cols2 mt">
        <ExtraHours
          capUsd={capUsd}
          fresh={empty}
          onCap={setCapUsd}
          onCapDone={() => {
            if (capToasted.current === capUsd) return
            const was = capToasted.current
            capToasted.current = capUsd
            if (wsId && live)
              billingApi.cap(wsId, capUsd).then(
                () => toast(`Extra hours capped at ${money(capUsd)} a month`),
                (e: unknown) => {
                  capToasted.current = was
                  setCapUsd(was)
                  toast(e instanceof Error ? e.message : 'The cap didn’t save. Try again.')
                },
              )
            else toast(`Extra hours capped at ${money(capUsd)} a month`)
          }}
        />
{!live && <PaymentMethod declined={state === 'error'} onUpdate={() => toast('The card form from our payment provider opens here. Card numbers never touch our servers.')} />}
      </div>

      <Invoices
        mode={mode}
        failed={failed}
        toast={toast}
        onPay={live && wsId && wsNow?.role === 'owner' ? (id) => void payInvoice(wsId, id).catch((e: unknown) => toast(errText(e))) : undefined}
        live={live ? { date: day.format(new Date(live.b.upcoming.date)), period: month.format(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1))), seats: live.b.upcoming.seats, total: live.b.upcoming.total, legal: TAX0.legal || live.b.workspace } : undefined}
      />

      <TaxDetails resetKey={state + drawn} toast={toast} save={saveDetails} />

      <Dialog
        open={yOpen}
        onClose={() => setYOpen(false)}
        title="Switch to yearly"
        sub="Pay for a year of seats up front and save 20%. Hours still pool every month."
        actions={
          <>
            <button className="btn" value="cancel" formNoValidate>
              Not now
            </button>
            <button className="btn pri" value="ok">
              Switch on January 1
            </button>
          </>
        }
        onSubmit={(v) => {
          if (v !== 'ok') return
          setYearly(true)
          toast('Switching to yearly on January 1. You save $4,608.')
        }}
      >
        <div className="doc">
          <table>
            <tbody>
              <tr>
                <td>{`${yr.seats} seats × $${yr.py} × 12 months`}</td>
                <td>{money(yr.seats * yr.py * 12)}</td>
              </tr>
              <tr>
                <td>The same seats monthly</td>
                <td style={{ textDecoration: 'line-through', color: 'var(--faint)' }}>{money(yr.seats * yr.pm * 12)}</td>
              </tr>
              <tr className="t">
                <td>You save</td>
                <td style={{ color: 'var(--add)' }}>{`${money(yr.seats * (yr.pm - yr.py) * 12)} a year`}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 13, color: 'var(--soft)' }}>
          {'Starts January 1, charged to the Visa ending in 4242. Seats you add later are billed for the rest of the year at the same price.'}
        </p>
      </Dialog>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
