import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Switch, Tag, useToast } from '@/app/ui-kit'
import { day, PLAN, put, say, usd, when, type Allowance, type Change, type Payment, type Subscription } from './api'
import { Failed, Head, Pages, Skeleton, useRead } from './bits'

const STATUS: Record<string, [string, 'ok' | 'warn' | 'red' | undefined]> = {
  active: ['Active', 'ok'], suspended: ['Payment failed', 'red'], cancelled: ['Cancelled', undefined], expired: ['Ended', undefined],
  completed: ['Paid', 'ok'], refunded: ['Refunded', undefined], partially_refunded: ['Partly refunded', 'warn'], pending: ['Pending', 'warn'], declined: ['Declined', 'red'],
}
const Status = ({ s }: { s: string }) => {
  const [l, t] = STATUS[s] ?? [s, undefined]
  return <Tag tone={t}>{l}</Tag>
}

export function PaymentsPage() {
  const [page, setPage] = useState(0)
  const q = useRead<{ payments: Payment[]; subscriptions: Subscription[]; total: number; pageSize: number; allowance: Allowance }>(`/platform/payments?page=${page}`)
  const d = q.data
  return (
    <>
      <Head title="Payments">Plans bought through PayPal and the money received. Refunds are made in PayPal and show here afterwards.</Head>
      {q.isError && !d ? <Failed q={q} /> : !d ? <Skeleton /> : (
        <>
          <PlanCredits key={JSON.stringify(d.allowance)} now={d.allowance} />
          <section className="blk">
            <h2>Subscriptions</h2>
            <div className="card scrollx">
              {!d.subscriptions.length ? <div className="empty">Nobody has bought a plan yet.</div> : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Workspace</th>
                      <th>Plan</th>
                      <th className="num">Price</th>
                      <th>Status</th>
                      <th>Paid until</th>
                      <th>PayPal id</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.subscriptions.map((s) => (
                      <tr key={s.id}>
                        <td>
                          {s.workspace ?? 'Deleted workspace'}
                          <small>{s.email}</small>
                        </td>
                        <td>
                          {PLAN[s.plan]}, {s.period}
                          {s.seats > 1 && <small>{s.seats} seats</small>}
                        </td>
                        <td className="num">
                          {usd((s.couponCents ?? s.unitCents) * s.seats)}
                          {s.coupon && <small>{s.coupon}</small>}
                        </td>
                        <td>
                          <Status s={s.status} /> {s.test && <Tag tone="warn">Test</Tag>}
                        </td>
                        <td>{s.paidUntil ? day(s.paidUntil) : ''}</td>
                        <td className="mono">{s.id}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
          <section className="blk">
            <h2>Received</h2>
            <div className="card">
              {!d.payments.length ? <div className="empty">No payments yet.</div> : (
                <div className="scrollx">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Workspace</th>
                        <th>For</th>
                        <th>Status</th>
                        <th className="num">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.payments.map((p) => (
                        <tr key={p.id}>
                          <td>{when(p.at)}</td>
                          <td>
                            {p.workspace ?? 'Deleted workspace'}
                            <small>{p.email}</small>
                          </td>
                          <td>{p.credits ? `${p.credits.toLocaleString('en-US')} credits` : p.invoice ? `Invoice ${p.invoice}` : `${PLAN[p.plan ?? ''] ?? ''} plan`}</td>
                          <td>
                            <Status s={p.status} /> {p.test && <Tag tone="warn">Test</Tag>}
                          </td>
                          <td className="num">{usd(p.cents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pages page={page} size={d.pageSize} total={d.total} onPage={setPage} />
            </div>
          </section>
        </>
      )}
    </>
  )
}

const EACH = [['free', 'Free'], ['starter', 'Starter'], ['pro', 'Pro'], ['team', 'Team, per member'], ['trial', 'Trial, once']] as const

/** How many credits each plan brings. A change counts at once, also for the month that is running. */
function PlanCredits({ now }: { now: Allowance }) {
  const qc = useQueryClient()
  const [f, setF] = useState(() => Object.fromEntries(EACH.map(([k]) => [k, String(now[k])])) as Record<(typeof EACH)[number][0], string>)
  const [busy, setBusy] = useState(false)
  const [node, toast] = useToast()
  const changed = EACH.some(([k]) => f[k] !== String(now[k]))
  const save = async (on: boolean, done: string) => {
    setBusy(true)
    try {
      await put('/platform/credits', { on, ...Object.fromEntries(EACH.map(([k]) => [k, Number(f[k])])) })
      toast(done)
      await qc.invalidateQueries({ queryKey: ['platform'] })
    } catch (e) {
      toast(say(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="blk">
      <h2>Credits in each plan</h2>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault()
          void save(now.on, 'Saved')
        }}
      >
        <div className="row">
          <div className="rl">
            <b>Limit use to credits</b>
            <small>One credit is one cent of what the provider charges you. Off, everyone can use all your models without an end. To open only one provider, make it unlimited under lovecode models.</small>
          </div>
          <Switch checked={now.on} disabled={busy} onChange={(v) => void save(v, v ? 'Credits are the limit again' : 'Nobody is limited now')} label="Limit use to credits" />
        </div>
        <div className="row each">
          {EACH.map(([k, label]) => (
            <div key={k} className="fld">
              <label htmlFor={`pc-${k}`}>{label}</label>
              <input id={`pc-${k}`} className="inp" type="number" min={0} max={1000000} required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
            </div>
          ))}
          <button className="btn pri" disabled={busy || !changed}>
            Save
          </button>
        </div>
      </form>
      {node}
    </section>
  )
}

const WORDS: Record<string, string> = {
  'platform.role_set': 'Changed a role', 'platform.email_confirmed': 'Confirmed an email', 'platform.plan_set': 'Set a plan', 'platform.coupon_created': 'Made a coupon',
  'platform.coupon_on': 'Turned a coupon on', 'platform.coupon_off': 'Turned a coupon off', 'platform.provider_added': 'Added a provider', 'platform.provider_changed': 'Changed a provider',
  'platform.provider_removed': 'Removed a provider', 'platform.model_added': 'Added a model', 'platform.model_changed': 'Changed a model', 'platform.model_removed': 'Removed a model', 'platform.model_first': 'Chose a model’s first provider', 'platform.model_tier': 'Moved a model in the list',
  'platform.post_created': 'Started a post', 'platform.post_changed': 'Changed a post', 'platform.post_published': 'Published a post', 'platform.post_taken_down': 'Took a post down', 'platform.post_deleted': 'Deleted a draft',
  'platform.job_created': 'Made a job', 'platform.job_changed': 'Changed a job', 'platform.job_deleted': 'Deleted a job', 'platform.application_moved': 'Moved an application', 'platform.application_answered': 'Answered an application',
  'platform.allowance_set': 'Changed what plans include', 'platform.credits_set': 'Changed the plans’ credits', 'platform.credits_given': 'Gave credits', 'billing.credits_bought': 'Bought credits', 'account.suspended': 'Suspended an account', 'account.unsuspended': 'Lifted a suspension', 'billing.coupon_used': 'Used a coupon',
}
const words = (a: string) => WORDS[a] ?? a.replace(/^[a-z]+\./, '').replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase())
const detail = (c: Change) =>
  Object.entries(c.after ?? {})
    .filter(([, v]) => v !== null && typeof v !== 'object')
    .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${/^\d{4}-\d\d-\d\dT/.test(String(v)) ? day(String(v)) : v}`)
    .join(', ')

export function ActivityPage() {
  const [page, setPage] = useState(0)
  const q = useRead<{ activity: Change[]; total: number; pageSize: number }>(`/platform/activity?page=${page}`)
  const d = q.data
  return (
    <>
      <Head title="Activity">What admins changed here, and plans that started or ended. Nobody can edit this list.</Head>
      {q.isError && !d ? <Failed q={q} /> : !d ? <Skeleton /> : (
        <div className="card">
          {!d.activity.length ? <div className="empty">Nothing yet.</div> : (
            <div className="scrollx">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>What</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {d.activity.map((c) => (
                    <tr key={c.id}>
                      <td>{when(c.at)}</td>
                      <td>{c.who ?? 'lovecode'}</td>
                      <td>
                        {words(c.what)}
                        {c.target && <small>{c.target}</small>}
                      </td>
                      <td className="wide muted">{detail(c)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pages page={page} size={d.pageSize} total={d.total} onPage={setPage} />
        </div>
      )}
    </>
  )
}
