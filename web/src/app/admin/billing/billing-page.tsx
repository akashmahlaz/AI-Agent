import '@/app/ui-kit/kit.css'
import './billing.css'
// The admin console's company billing: the credits left, seats and plan; how
// it is paid; budgets by group with the month run forward; what each day used;
// old invoices; billing contacts and tax details. Preview states in
// development: Filled, Loading and New workspace.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { route } from '@/app/org/routes'
import { credits } from '@/lib/usage'
import { DESIGN_TOOLS, PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { AdminTop } from '../shell'
import { useWorkspaceId, useWorkspaces } from '@/app/org/workspace'
import { DEF_B, SEATS, TAX0, USED, cloneB, type Budget, type Budgets as BudgetMap, type TaxForm } from './billing.data'
import { applyLive, applySample, billingApi, useLiveBilling } from './billing.api'
import { Svg, useBillingToast } from './bits'
import { Tiles } from './tiles'
import { Budgets } from './budgets'
import { Usage } from './usage'
import { Payment } from '@/app/pay/payment'
import { errText, payInvoice } from '@/app/pay/api'
import { Invoices } from './invoices'
import { TaxDetails } from './tax'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace'],
] as const

export function BillingPage() {
  const [state, setState] = usePreview(STATES)
  const [toastNode, toast] = useBillingToast()
  // Outside development the page starts loading, never on the sample.
  const [loading, setLoading] = useState(state === 'loading' || !DESIGN_TOOLS)
  const [loadErr, setLoadErr] = useState(false)
  const [B, setB] = useState<BudgetMap>(() => cloneB(DEF_B))
  const wsId = useWorkspaceId()
  const wsNow = useWorkspaces().current
  const isLive = state === 'filled' && !!wsId
  const q = useLiveBilling(wsId, isLive)
  const live = isLive ? q.data : undefined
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
    setB(cloneB(DEF_B))
    setLoading(state === 'loading')
  }, [state, isLive])
  const liveOps = wsId && live
    ? {
        save: async (id: string, b: Budget) => void (await billingApi.budget(wsId, id, b)),
        grant: async (id: string, credits: number) => void (await billingApi.grant(wsId, id, credits)),
      }
    : undefined
  const saveDetails = wsId && live ? async (f: TaxForm) => void (await billingApi.details(wsId, f)) : undefined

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
            {live && live.b.credits.plan === 'trial'
              ? 'The credits of your trial are for everyone in the workspace. Each group can have a budget of them.'
              : `Each member brings ${credits(live ? live.b.creditsPerSeat : 2500)} credits a month for everyone. Each group can have a budget of them.`}
          </p>
        </div>
      </div>
      {live && wsId && (
        <section className="blk" id="plan-pay" style={{ marginBottom: 22 }}>
          <h2>Plan and payment</h2>
          <Payment ws={wsId} team owner={wsNow?.role === 'owner'} members={live.b.seats} toast={toast} />
        </section>
      )}

      <Tiles
        n={empty ? 1 : SEATS}
        used={empty ? 0 : USED}
        invited={live ? Math.min(live.b.invited, 12) : empty ? 0 : 3}
        loading={loading}
        live={live && { credits: live.b.credits, seatsMonth: live.b.seatsMonth, yearly: live.b.interval === 'year' }}
        onPlan={() => document.getElementById('plan-pay')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
      />

      <Budgets key={'budgets' + drawn} B={B} setB={setB} mode={mode} toast={toast} live={liveOps} />

      <Usage key={'usage' + drawn} B={B} mode={mode} />

      {mode === 'filled' && <Invoices toast={toast} legal={TAX0.legal || live?.b.workspace || ''} onPay={live && wsId && wsNow?.role === 'owner' ? (id) => void payInvoice(wsId, id).catch((e: unknown) => toast(errText(e))) : undefined} />}

      <TaxDetails resetKey={state + drawn} toast={toast} save={saveDetails} />

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
