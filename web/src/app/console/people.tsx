import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { credits, shortDay, type Credits } from '@/lib/usage'
import { getUser } from '@/lib/api'
import { Dialog, Seg, Tag, useToast } from '@/app/ui-kit'
import { cost, day, PLAN, post, put, say, type Person, type Team } from './api'
import { Actions, Failed, Head, Pages, Skeleton, useRead, useSearch } from './bits'

const SHOW = [['', 'Everyone'], ['admins', 'Admins'], ['suspended', 'Suspended'], ['unverified', 'Unconfirmed']] as const

export function PeoplePage() {
  const [typed, find, setFind] = useSearch()
  const [show, setShow] = useState<(typeof SHOW)[number][0]>('')
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [find, show])
  const q = useRead<{ users: Person[]; total: number; pageSize: number }>(`/platform/users?q=${encodeURIComponent(find)}&show=${show}&page=${page}`)
  const [open, setOpen] = useState<Person | null>(null)
  const [plan, setPlan] = useState<Person | null>(null)
  const [give, setGive] = useState<Person | null>(null)
  const [node, toast] = useToast()
  const d = q.data
  return (
    <>
      <Head title="People">Everyone with an account. Give someone a plan, make them an admin, or stop an account that is being misused.</Head>
      {q.isError && !d ? <Failed q={q} /> : (
        <div className="card">
          <div className="bar">
            <input className="inp" type="search" placeholder="Find by name or email" aria-label="Find a person" value={typed} onChange={(e) => setFind(e.target.value)} />
            <Seg label="Show" options={SHOW} value={show} onChange={setShow} />
          </div>
          {!d ? <Skeleton /> : !d.users.length ? <div className="empty">Nobody matches.</div> : (
            <div className="scrollx">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Plan</th>
                    <th className="less">Joined</th>
                    <th>Last active</th>
                    <th className="num less">Tasks</th>
                    <th className="num">Model cost</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {d.users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        {u.name || u.email.split('@')[0]} {u.role === 'admin' && <Tag tone="blue">Admin</Tag>} {u.suspendedAt && <Tag tone="red">Suspended</Tag>} {!u.verified && <Tag tone="warn">Email not confirmed</Tag>}
                        <small>{u.email}</small>
                      </td>
                      <td>
                        {PLAN[u.plan ?? 'free'] ?? u.plan}
                        {u.planUntil && <small>until {day(u.planUntil)}</small>}
                      </td>
                      <td className="less">{day(u.joinedAt)}</td>
                      <td>{u.activeAt ? day(u.activeAt) : 'Never'}</td>
                      <td className="num less">{u.tasks}</td>
                      <td className="num">
                        {cost(u.costMicros)}
                        {u.paidCostMicros > 0 && u.paidCostMicros < u.costMicros && <small>{cost(u.paidCostMicros)} of it on a paid plan</small>}
                      </td>
                      <td className="end">
                        {u.workspaceId && (
                          <>
                            <button type="button" className="btn sm" onClick={() => setGive(u)}>
                              Credits
                            </button>
                            <button type="button" className="btn sm" onClick={() => setPlan(u)}>
                              Set plan
                            </button>
                          </>
                        )}
                        <button type="button" className="btn sm" onClick={() => setOpen(u)}>
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {d && <Pages page={page} size={d.pageSize} total={d.total} onPage={setPage} />}
        </div>
      )}
      {open && <Manage key={open.id} person={open} onClose={() => setOpen(null)} toast={toast} />}
      {give && <CreditsDialog id={give.workspaceId!} name={give.name || give.email} onClose={() => setGive(null)} toast={toast} />}
      {plan && <PlanDialog id={plan.workspaceId!} name={plan.name || plan.email} plan={plan.plan ?? 'free'} plans={['free', 'starter', 'pro']} onClose={() => setPlan(null)} toast={toast} />}
      {node}
    </>
  )
}

function Manage({ person: u, onClose, toast }: { person: Person; onClose: () => void; toast: (t: string) => void }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [reason, setReason] = useState('')
  const self = getUser()?.id === u.id
  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setErr('')
    try {
      await work()
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast(done)
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title={u.name || u.email} sub={u.email} actions={<button className="btn" value="cancel">Close</button>}>
      {!u.verified && (
        <div className="row" style={{ padding: 0 }}>
          <div className="rl">
            <b>Email not confirmed</b>
            <small>Confirm it yourself only if you know the address is theirs.</small>
          </div>
          <button type="button" className="btn sm" disabled={busy} onClick={() => void act(() => post(`/platform/users/${u.id}/verify`, {}), 'Email confirmed')}>
            Confirm email
          </button>
        </div>
      )}
      <div className="row" style={{ padding: 0, border: 0 }}>
        <div className="rl">
          <b>{u.role === 'admin' ? 'Admin' : 'Not an admin'}</b>
          <small>{self ? 'This is you. Another admin can change it.' : 'Admins see this console and can change everything in it.'}</small>
        </div>
        {!self && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void act(() => put(`/platform/users/${u.id}/role`, { role: u.role === 'admin' ? 'user' : 'admin' }), u.role === 'admin' ? 'No longer an admin' : 'Now an admin')}>
            {u.role === 'admin' ? 'Remove admin' : 'Make admin'}
          </button>
        )}
      </div>
      {!self &&
        (u.suspendedAt ? (
          <div className="row" style={{ padding: 0, border: 0 }}>
            <div className="rl">
              <b>Suspended {day(u.suspendedAt)}</b>
              <small>{u.suspendedReason || 'No reason was given.'}</small>
            </div>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void act(() => post(`/support/staff/accounts/${u.id}/unsuspend`, {}), 'The account works again')}>
              Lift suspension
            </button>
          </div>
        ) : (
          <div className="fld">
            <label htmlFor="cs-why">Suspend this account</label>
            <input id="cs-why" className="inp" maxLength={300} placeholder="Why, in a sentence they will read" value={reason} onChange={(e) => setReason(e.target.value)} />
            <span className="hint">They are signed out and can’t start tasks. Nothing is deleted.</span>
            <div>
              <button type="button" className="btn sm red" disabled={busy || reason.trim().length < 4} onClick={() => void act(() => post(`/support/staff/accounts/${u.id}/suspend`, { reason: reason.trim() }), 'Account suspended')}>
                Suspend
              </button>
            </div>
          </div>
        ))}
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}

/** What a workspace has left, and a way to give it more. */
function CreditsDialog({ id, name, onClose, toast }: { id: string; name: string; onClose: () => void; toast: (t: string) => void }) {
  const qc = useQueryClient()
  const q = useRead<Credits>(`/platform/workspaces/${id}/credits`)
  const [n, setN] = useState('300')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const c = q.data
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      await post(`/platform/workspaces/${id}/credits`, { credits: Number(n), note: note.trim() })
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast(`${name} got ${credits(Number(n))} credits`)
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Credits"
      sub={name}
      actions={<Actions busy={busy} ok="Give credits" />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      <p>{c ? `${credits(c.left)} left on ${c.planName}, ${credits(c.used)} used.${c.resets ? ` New ones come on ${shortDay(c.resets)}.` : ''}` : q.isError ? say(q.error) : 'Reading what is left…'}</p>
      <div className="grid2">
        <div className="fld">
          <label htmlFor="cs-credits">Give</label>
          <input id="cs-credits" className="inp" type="number" min={1} max={1000000} required value={n} onChange={(e) => setN(e.target.value)} />
        </div>
        <div className="fld">
          <label htmlFor="cs-note">Why</label>
          <input id="cs-note" className="inp" maxLength={200} placeholder="They see this" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
      <span className="hint muted">Nothing is charged. They can be used for a year, and a task waiting for credits goes on at once.</span>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}

/** Gives a workspace a plan without a payment. */
export function PlanDialog({ id, name, plan, plans, onClose, toast }: { id: string; name: string; plan: string; plans: string[]; onClose: () => void; toast: (t: string) => void }) {
  const qc = useQueryClient()
  const [to, setTo] = useState(plans.includes(plan) ? plan : plans[1]!)
  const [months, setMonths] = useState('1')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      await put(`/platform/workspaces/${id}/plan`, { plan: to, months: to === 'free' || months === '' ? null : Number(months) })
      await qc.invalidateQueries({ queryKey: ['platform'] })
      toast(`${name} is on ${PLAN[to]}`)
      onClose()
    } catch (e) {
      setErr(say(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Set plan"
      sub={name}
      actions={<Actions busy={busy} ok="Set plan" />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      <div className="grid2">
        <div className="fld">
          <label htmlFor="cs-plan">Plan</label>
          <select id="cs-plan" className="sel" value={to} onChange={(e) => setTo(e.target.value)}>
            {plans.map((p) => (
              <option key={p} value={p}>
                {PLAN[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="fld">
          <label htmlFor="cs-for">For</label>
          <select id="cs-for" className="sel" value={months} disabled={to === 'free'} onChange={(e) => setMonths(e.target.value)}>
            {[['1', '1 month'], ['3', '3 months'], ['6', '6 months'], ['12', '1 year'], ['', 'No end']].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>
      <span className="hint muted">Nothing is charged. When the time is up, the plan goes back to Free.</span>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}

export function TeamsPage() {
  const [typed, find, setFind] = useSearch()
  const [page, setPage] = useState(0)
  useEffect(() => setPage(0), [find])
  const q = useRead<{ workspaces: Team[]; total: number; pageSize: number }>(`/platform/workspaces?q=${encodeURIComponent(find)}&page=${page}`)
  const [plan, setPlan] = useState<Team | null>(null)
  const [give, setGive] = useState<Team | null>(null)
  const [node, toast] = useToast()
  const d = q.data
  return (
    <>
      <Head title="Teams">Team workspaces and the plan each one is on.</Head>
      {q.isError && !d ? <Failed q={q} /> : (
        <div className="card">
          <div className="bar">
            <input className="inp" type="search" placeholder="Find a team" aria-label="Find a team" value={typed} onChange={(e) => setFind(e.target.value)} />
          </div>
          {!d ? <Skeleton /> : !d.workspaces.length ? <div className="empty">{find ? 'No team matches.' : 'No teams yet. They show here once someone creates one.'}</div> : (
            <div className="scrollx">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Team</th>
                    <th>Owner</th>
                    <th>Plan</th>
                    <th className="num">Members</th>
                    <th className="num">Tasks</th>
                    <th className="less">Created</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {d.workspaces.map((w) => {
                    const until = w.plan === 'trial' ? w.trialEndsAt : w.planUntil
                    return (
                      <tr key={w.id}>
                        <td>
                          {w.name}
                          {w.slug && <small className="mono">{w.slug}</small>}
                        </td>
                        <td>{w.owner ?? ''}</td>
                        <td>
                          {PLAN[w.plan] ?? w.plan} {w.pays && <Tag tone="ok">Paying</Tag>}
                          {until && <small>until {day(until)}</small>}
                        </td>
                        <td className="num">{w.members}</td>
                        <td className="num">{w.tasks}</td>
                        <td className="less">{day(w.createdAt)}</td>
                        <td className="end">
                          <button type="button" className="btn sm" onClick={() => setGive(w)}>
                            Credits
                          </button>
                          <button type="button" className="btn sm" disabled={w.pays} title={w.pays ? 'It pays through PayPal. The owner has to cancel that first.' : undefined} onClick={() => setPlan(w)}>
                            Set plan
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {d && <Pages page={page} size={d.pageSize} total={d.total} onPage={setPage} />}
        </div>
      )}
      {give && <CreditsDialog id={give.id} name={give.name} onClose={() => setGive(null)} toast={toast} />}
      {plan && <PlanDialog id={plan.id} name={plan.name} plan={plan.plan} plans={['free', 'team', 'enterprise']} onClose={() => setPlan(null)} toast={toast} />}
      {node}
    </>
  )
}
