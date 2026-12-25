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
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { AdminTop } from '../shell'
import { DEF_B, SEATS, USED, cloneB, type Budgets as BudgetMap } from './billing.data'
import { Svg, useBillingToast } from './bits'
import { Tiles } from './tiles'
import { Budgets } from './budgets'
import { Usage } from './usage'
import { ExtraHours, PaymentMethod } from './extra'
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
  const [loading, setLoading] = useState(state === 'loading')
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

  // Draw a preview state, as the design's preview switch does.
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setB(cloneB(DEF_B))
    setFailed(state === 'error')
    setFixing(false)
    setLoading(state === 'loading')
    if (state === 'loading') later(() => setLoading(false), 1600)
  }, [state, later])

  const empty = state === 'empty'
  const mode = loading ? 'loading' : empty ? 'empty' : 'filled'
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

      <Tiles n={empty ? 1 : SEATS} used={empty ? 6 : USED} inv={empty ? 40 : 1920} loading={loading} yearly={yearly} onYearly={() => setYOpen(true)} onMonthly={() => setYearly(false)} />

      <Budgets B={B} setB={setB} capUsd={capUsd} mode={mode} toast={toast} />

      <Usage B={B} mode={mode} />

      <div className="cols2 mt">
        <ExtraHours
          capUsd={capUsd}
          fresh={empty}
          onCap={setCapUsd}
          onCapDone={() => {
            if (capToasted.current === capUsd) return
            capToasted.current = capUsd
            toast(`Extra hours capped at ${money(capUsd)} a month`)
          }}
        />
        <PaymentMethod declined={state === 'error'} onUpdate={() => toast('The card form from our payment provider opens here. Card numbers never touch our servers.')} />
      </div>

      <Invoices mode={mode} failed={failed} toast={toast} />

      <TaxDetails resetKey={state} toast={toast} />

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
                <td>48 seats × $32 × 12 months</td>
                <td>$18,432</td>
              </tr>
              <tr>
                <td>The same seats monthly</td>
                <td style={{ textDecoration: 'line-through', color: 'var(--faint)' }}>$23,040</td>
              </tr>
              <tr className="t">
                <td>You save</td>
                <td style={{ color: 'var(--add)' }}>$4,608 a year</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 13, color: 'var(--soft)' }}>Starts January 1, charged to the Visa ending in 4242. Seats you add later are billed for the rest of the year at the same price.</p>
      </Dialog>

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
