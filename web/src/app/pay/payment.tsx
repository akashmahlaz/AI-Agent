import '@/app/ui-kit/kit.css'
import './pay.css'
// Buying, seeing and cancelling a workspace's plan. PayPal takes the money on
// its own page; what the workspace has is always what the server says after
// asking PayPal. A free coupon starts a plan here, with no PayPal at all.
// Credits are added on top of any plan, paid once.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/lib/api'
import { dropPlan, peekPlan, type PlanIntent } from '@/lib/plan-intent'
import { PACKS, PER_DOLLAR, PLANS, type PaidPlan, type PlanFacts } from '@/lib/plans'
import { credits, creditsOf } from '@/lib/usage'
import { Dialog, Seg, Tag } from '@/app/ui-kit'
import { buyCredits, cancel, checkout, creditsPaid, errText, invoicePaid, longDay, payQuery, quote, refresh, setSeats, usd, type Pay, type Quote } from './api'

type Toast = (text: string) => void
const NAMES: Record<string, string> = { free: 'Free', starter: 'Starter', pro: 'Pro', trial: 'Team trial', team: 'Team', enterprise: 'Enterprise' }
const PAID: Record<string, string> = { completed: 'Paid', refunded: 'Refunded', partially_refunded: 'Partly refunded', pending: 'Pending', declined: 'Declined' }

/** What PayPal's page sent the person back with, read once and taken out of the address. */
const back = (() => {
  if (typeof location === 'undefined') return null
  const q = new URLSearchParams(location.search)
  const b = { paypal: q.get('paypal'), invoice: q.get('invoice'), credits: q.get('credits') }
  return b.paypal || b.invoice || b.credits ? b : null
})()
let returned = back

export function Payment({ ws, team, owner, members, toast }: { ws: string; team: boolean; owner: boolean; members: number; toast: Toast }) {
  const qc = useQueryClient()
  const q = useQuery({ ...payQuery(ws), retry: 1 })
  const [checking, setChecking] = useState(!!returned && returned.paypal !== 'cancelled')
  // A plan picked on the pricing page: chosen here once, then forgotten.
  const [intent] = useState(peekPlan)
  const fresh = () => Promise.all([['billing-plan', ws], ['billing', ws], ['billing-summary', ws], ['workspaces'], ['workspace', ws], ['providers'], ['credits']].map((queryKey) => qc.invalidateQueries({ queryKey })))

  const once = useRef(false)
  useEffect(() => {
    if (!returned || once.current) return
    once.current = true
    const r = returned
    returned = null
    const url = new URL(location.href)
    for (const k of ['paypal', 'invoice', 'credits', 'subscription_id', 'ba_token', 'token', 'PayerID']) url.searchParams.delete(k)
    history.replaceState(history.state, '', url)
    if (r.paypal === 'cancelled') return toast('Nothing was charged.')
    void (async () => {
      try {
        if (r.credits) {
          let got = await creditsPaid(ws, r.credits)
          for (let i = 0; i < 4 && !got.paid; i++) {
            await new Promise((res) => setTimeout(res, 2000))
            got = await creditsPaid(ws, r.credits)
          }
          toast(got.paid ? `Credits added: you have ${credits(got.credits.left)} now. Thank you.` : 'PayPal hasn’t confirmed the payment yet. Your credits come by themselves when it does.')
        } else if (r.invoice) {
          const { paid } = await invoicePaid(ws, r.invoice)
          toast(paid ? 'Invoice paid. Thank you.' : 'The payment didn’t finish. Nothing was charged.')
        } else {
          // PayPal can take a few seconds to turn a new subscription on.
          let p: Pay | undefined
          for (let i = 0; i < 6 && p?.status !== 'active'; i++) {
            if (i) await new Promise((res) => setTimeout(res, 2000))
            p = await refresh(ws)
          }
          toast(p?.status === 'active' ? `You’re on ${NAMES[p.plan ?? ''] ?? 'your new plan'}. Thank you.` : 'PayPal hasn’t confirmed the payment yet. The plan starts by itself when it does.')
        }
      } catch (e) {
        toast(errText(e))
      } finally {
        setChecking(false)
        await fresh()
      }
    })()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const p = q.data
  useEffect(() => {
    if (p && intent) dropPlan()
  }, [p, intent])
  if (q.isError && !p)
    return (
      <div className="errbox" role="alert">
        <span className="sp">{errText(q.error)}</span>
        <button type="button" className="btn sm" onClick={() => void q.refetch()}>
          Try again
        </button>
      </div>
    )
  if (!p || checking)
    return (
      <div className="card">
        <div className="row">
          <span className="spin" />
          <span className="rl">{checking ? 'Checking with PayPal…' : 'Loading your plan…'}</span>
        </div>
      </div>
    )
  const paying = p.status === 'active' || p.status === 'suspended'
  const settled = p.current === 'enterprise'
  // On a free coupon there is nothing to buy until its last month.
  const giftRuns = !!p.gift && (!p.planUntil || Date.parse(p.planUntil) - Date.now() > 30 * 86_400_000)
  // From Starter a person can move up without cancelling first.
  const offer: PaidPlan[] = giftRuns || settled ? [] : paying ? (p.plan === 'starter' && p.status === 'active' ? ['pro'] : []) : team ? ['team'] : ['starter', 'pro']
  return (
    <div className="pay">
      <Now p={p} ws={ws} owner={owner} members={members} toast={toast} fresh={fresh} />
      {!owner ? (
        <p className="hint">Only the workspace’s owner can change its plan or add credits.</p>
      ) : (
        <>
          {offer.length > 0 && <Choose key={offer.join()} offer={offer} p={p} ws={ws} members={members} toast={toast} fresh={fresh} intent={team ? null : intent} />}
          <AddCredits ws={ws} ready={p.status !== 'not_set_up'} />
        </>
      )}
      {p.payments.length > 0 && (
        <div className="card">
          <table className="tbl">
            <thead>
              <tr>
                <th>Payments</th>
                <th>For</th>
                <th>Status</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {p.payments.map((x, i) => (
                <tr key={i}>
                  <td>{longDay(x.at)}</td>
                  <td>{x.credits ? creditsOf(x.credits) : (x.invoice ?? 'Plan')}</td>
                  <td>
                    <Tag tone={x.status === 'completed' ? 'ok' : undefined}>{PAID[x.status] ?? x.status}</Tag>
                  </td>
                  <td className="num">{usd(x.cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** The plan as it stands. */
function Now({ p, ws, owner, members, toast, fresh }: { p: Pay; ws: string; owner: boolean; members: number; toast: Toast; fresh: () => Promise<unknown> }) {
  const [ask, setAsk] = useState<'cancel' | 'seats' | null>(null)
  const [n, setN] = useState(String(p.seats ?? members))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const paying = p.status === 'active' || p.status === 'suspended'
  const each = p.period === 'yearly' ? 'a year' : 'a month'
  const line =
    p.status === 'suspended'
      ? 'PayPal couldn’t take the last payment. Check your payment method at PayPal; it tries again by itself.'
      : p.status === 'active'
        ? `${usd(p.couponCents ?? p.regularCents ?? 0)} ${each}${p.coupon ? ` with ${p.coupon}` : ''}${p.paidUntil ? ` · next payment ${longDay(p.paidUntil)}` : ''}`
        : p.gift
          ? `Free with coupon ${p.gift}${p.planUntil ? ` until ${longDay(p.planUntil)}` : ''}`
          : p.status === 'cancelled' && p.paidUntil && p.current !== 'free'
            ? `Cancelled. It stays until ${longDay(p.paidUntil)}, then becomes Free.`
            : p.current === 'trial'
              ? p.trialEndsAt
                ? `Your free trial ends ${longDay(p.trialEndsAt)}. Nothing is charged before you choose a plan.`
                : 'Your free trial. Nothing is charged.'
              : p.current === 'free'
                ? 'No charge, no card needed.'
                : p.planUntil
                  ? `Until ${longDay(p.planUntil)}. Nothing is charged.`
                  : 'Nothing is charged.'
  const go = async (work: () => Promise<{ approveUrl?: string } | Pay>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      const r = await work()
      if ('approveUrl' in r && r.approveUrl) return location.assign(r.approveUrl)
      setAsk(null)
      toast(done)
      await fresh()
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }
  return (
    <div className="card">
      <div className="row">
        <div className="rl">
          <b>
            {NAMES[p.current] ?? p.current}
            {paying && (p.seats ?? 1) > 1 ? ` · ${p.seats} seats` : ''} {p.status === 'suspended' && <Tag tone="red">Payment failed</Tag>} {p.testMoney && <Tag tone="warn">Test money</Tag>}
          </b>
          <small>{line}</small>
        </div>
        {paying && owner && (
          <div className="rc">
            {p.status === 'suspended' && (
              <a className="btn sm pri" href="https://www.paypal.com/myaccount/autopay/" target="_blank" rel="noreferrer">
                Open PayPal
              </a>
            )}
            {p.plan === 'team' && p.status === 'active' && (
              <button type="button" className="btn sm" onClick={() => setAsk('seats')}>
                Change seats
              </button>
            )}
            <button type="button" className="btn sm" onClick={() => setAsk('cancel')}>
              Cancel plan
            </button>
          </div>
        )}
      </div>
      <Dialog
        open={ask === 'cancel'}
        onClose={() => (setAsk(null), setErr(''))}
        title="Cancel your plan?"
        sub={p.paidUntil ? `You keep it until ${longDay(p.paidUntil)}. After that you’re on Free: tasks, projects and code stay, and so do credits you bought.` : 'After what is paid for ends, you’re on Free. Tasks, projects, code and credits you bought stay.'}
        actions={
          <>
            <button className="btn" value="cancel">
              Keep plan
            </button>
            <button className="btn redfill" value="ok" disabled={busy}>
              {busy && <span className="spin" />}
              Cancel plan
            </button>
          </>
        }
        onSubmit={(v) => {
          if (v !== 'ok') return
          void go(() => cancel(ws), 'Cancelled. No more payments will be taken.')
          return false
        }}
      >
        {err && <span className="bad" role="alert">{err}</span>}
      </Dialog>
      <Dialog
        open={ask === 'seats'}
        onClose={() => (setAsk(null), setErr(''))}
        title="Change seats"
        sub="PayPal asks you to agree to the new amount. It applies from the next payment."
        actions={
          <>
            <button className="btn" value="cancel" formNoValidate>
              Cancel
            </button>
            <button className="btn pri" value="ok" disabled={busy || Number(n) === p.seats}>
              {busy && <span className="spin" />}
              Continue
            </button>
          </>
        }
        onSubmit={(v) => {
          if (v !== 'ok') return
          void go(() => setSeats(ws, Number(n)), 'Seats changed')
          return false
        }}
      >
        <div className="fld">
          <label htmlFor="pay-n">Seats</label>
          <input id="pay-n" className="inp" type="number" required min={Math.max(1, members)} max={1000} value={n} onChange={(e) => setN(e.target.value)} />
          <span className="hint">You have {members} {members === 1 ? 'member' : 'members'} now.</span>
        </div>
        {err && <span className="bad" role="alert">{err}</span>}
      </Dialog>
    </div>
  )
}

/** Credits on top of the plan, paid once. */
function AddCredits({ ws, ready }: { ws: string; ready: boolean }) {
  const [busy, setBusy] = useState(0)
  const [err, setErr] = useState('')
  const buy = async (dollars: number) => {
    setBusy(dollars)
    setErr('')
    try {
      await buyCredits(ws, dollars)
    } catch (e) {
      setErr(errText(e))
      setBusy(0)
    }
  }
  return (
    <div className="card buy" id="add-credits">
      <div className="rl">
        <b>Add credits</b>
        <small>{ready ? 'Paid once. Used after your plan’s credits, and good for 12 months. Waiting tasks go on right away.' : 'Credits go on sale soon.'}</small>
      </div>
      <div className="packs">
        {PACKS.map((d) => (
          <button key={d} type="button" className="btn" disabled={!ready || busy > 0} onClick={() => void buy(d)}>
            {busy === d && <span className="spin" />}
            {credits(d * PER_DOLLAR)} credits <span>{usd(d * 100)}</span>
          </button>
        ))}
      </div>
      {err && <span className="bad" role="alert">{err}</span>}
    </div>
  )
}

const brings = (k: PaidPlan) => {
  const P: PlanFacts = PLANS[k]
  return P.perMember ? `${credits(P.credits)} credits a month and ${P.tasks} tasks at once for each member. Credits are shared.` : `${credits(P.credits)} credits a month, ${P.tasks} tasks at once`
}

/** Choosing a plan: which one, how often to pay, seats for a team, a coupon, and the price. */
function Choose({ offer, p, ws, members, toast, fresh, intent }: { offer: PaidPlan[]; p: Pay; ws: string; members: number; toast: Toast; fresh: () => Promise<unknown>; intent: PlanIntent | null }) {
  const [plan, setPlan] = useState<PaidPlan>(intent && offer.includes(intent.plan) ? intent.plan : offer[0]!)
  const team = plan === 'team'
  const moving = p.status === 'active'
  const least = Math.max(1, members)
  const [period, setPeriod] = useState<'monthly' | 'yearly'>(intent?.period ?? 'monthly')
  const [seats, setSeatsText] = useState(String(least))
  const [typed, setTyped] = useState('')
  const [coupon, setCoupon] = useState('')
  const [price, setPrice] = useState<Quote | null>(null)
  const [codeErr, setCodeErr] = useState('')
  const [err, setErr] = useState<{ text: string; verify?: boolean } | null>(null)
  const [busy, setBusy] = useState<'code' | 'buy' | null>(null)
  // Coming from the pricing page, the choice is the first thing in view.
  useEffect(() => {
    if (intent) document.getElementById('choose-plan')?.scrollIntoView({ block: 'center' })
  }, [intent])
  const count = Math.round(Number(seats))
  const seatsOk = !team || (count >= least && count <= 1000)
  const buy = { plan, period, seats: team ? count : undefined, coupon: coupon || undefined }

  // The price for what is chosen now; an answer that comes late is dropped.
  useEffect(() => {
    if (!seatsOk) return
    let on = true
    const t = setTimeout(
      () =>
        quote(ws, buy).then(
          (r) => on && (setPrice(r), setErr(null)),
          (e: unknown) => {
            if (!on) return
            if (coupon) {
              setCoupon('')
              setCodeErr(errText(e))
            } else setErr({ text: errText(e) })
          },
        ),
      team ? 250 : 0,
    )
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [ws, plan, period, count, coupon, seatsOk]) // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    const code = typed.trim()
    if (!code) return setCodeErr('Type the code first.')
    setBusy('code')
    setCodeErr('')
    try {
      setPrice(await quote(ws, { ...buy, coupon: code }))
      setCoupon(code)
    } catch (e) {
      setCodeErr(errText(e))
    }
    setBusy(null)
  }
  const start = async () => {
    setBusy('buy')
    setErr(null)
    try {
      const r = await checkout(ws, buy)
      if (r.approveUrl) return location.assign(r.approveUrl)
      toast(`${NAMES[plan]} started. Enjoy.`)
      await fresh()
    } catch (e) {
      setErr({ text: errText(e), verify: e instanceof ApiError && e.code === 'verify_email' })
    }
    setBusy(null)
  }
  const each = period === 'yearly' ? 'a year' : 'a month'
  const free = !!price?.coupon?.free
  const later = price && !free && price.payments != null && price.nowCents !== price.regularCents ? `then ${usd(price.regularCents)} ${each}` : ''
  return (
    <div className="card" id="choose-plan">
      <div className="buy">
        {offer.length > 1 ? (
          <div className="offer" role="radiogroup" aria-label="Plan">
            {offer.map((k) => (
              <label key={k}>
                <input type="radio" name="pay-plan" checked={plan === k} onChange={() => setPlan(k)} />
                <span>
                  <b>{PLANS[k].name}</b>
                  <small>{brings(k)}</small>
                </span>
                <span>
                  ${period === 'yearly' ? PLANS[k].y : PLANS[k].m} <small>a month</small>
                </span>
              </label>
            ))}
          </div>
        ) : (
          <div className="rl">
            <b>{moving ? `Move to ${PLANS[plan].name}` : team && p.current === 'trial' ? 'Keep Team after the trial' : PLANS[plan].name}</b>
            <small>
              {brings(plan)}
              {moving && '. It starts when it is paid; Starter ends then, and the credits it has left stay for another month.'}
            </small>
          </div>
        )}
        <div className="pick">
          <Seg label="Pay" options={[['monthly', 'Monthly'], ['yearly', plan === 'pro' ? 'Yearly, 2 months free' : 'Yearly, 20% less']]} value={period} onChange={setPeriod} />
          {team && (
            <div className="fld">
              <label htmlFor="pay-seats">Seats</label>
              <input id="pay-seats" className={seatsOk ? 'inp' : 'inp bad'} type="number" min={least} max={1000} value={seats} onChange={(e) => setSeatsText(e.target.value)} />
            </div>
          )}
        </div>
        {!seatsOk && <span className="bad" role="alert">Choose at least {least}, one for each member.</span>}
        <div className="fld">
          <label htmlFor="pay-code">Coupon</label>
          {coupon ? (
            <span className="good">
              {price?.coupon?.code ?? coupon.toUpperCase()}: {price?.coupon?.words}{' '}
              <button type="button" className="btn sm ghost" onClick={() => (setCoupon(''), setTyped(''))}>
                Remove
              </button>
            </span>
          ) : (
            <form
              className="code"
              onSubmit={(e) => {
                e.preventDefault()
                void apply()
              }}
            >
              <input id="pay-code" className={codeErr ? 'inp bad' : 'inp'} autoComplete="off" spellCheck={false} maxLength={40} placeholder="If you have one" aria-describedby="pay-codeErr" value={typed} onChange={(e) => (setTyped(e.target.value), setCodeErr(''))} />
              <button className="btn" style={{ height: 38 }} disabled={busy !== null}>
                {busy === 'code' && <span className="spin" />}
                Apply
              </button>
            </form>
          )}
          <span className="bad" id="pay-codeErr" role="alert">{codeErr}</span>
        </div>
      </div>
      <div className="sum">
        <div className="tx" aria-live="polite">
          <b>{price ? (free ? 'Free' : `${usd(price.nowCents)} ${each}`) : '…'}</b>
          {price && price.nowCents !== price.regularCents && !free && <s>{usd(price.regularCents)}</s>}
          <small>
            {price && !price.ready
              ? 'Paid plans open soon. A free coupon already works.'
              : free
                ? `${price!.coupon!.words}. No card, and nothing to cancel.`
                : [later, 'Pay with PayPal or a card. Cancel any time.'].filter(Boolean).join('. ').replace(/^t/, 'T')}
          </small>
        </div>
        <button type="button" className="btn pri" disabled={!price?.ready || !seatsOk || busy !== null} onClick={() => void start()}>
          {busy === 'buy' && <span className="spin" />}
          {free ? `Start ${NAMES[plan]}` : 'Continue to PayPal'}
        </button>
      </div>
      {err && (
        <div className="sum">
          <span className="bad" role="alert">
            {err.text}
          </span>
          {err.verify && (
            <Link className="btn sm" to="/verify">
              Confirm email
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
