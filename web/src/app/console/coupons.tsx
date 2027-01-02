import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Dialog, Switch, Tag, useToast } from '@/app/ui-kit'
import { day, PLAN, post, put, say, type Coupon } from './api'
import { Actions, Failed, Head, Skeleton, useRead } from './bits'

const what = (c: Pick<Coupon, 'kind' | 'percent' | 'months' | 'plan'>) => {
  const plan = c.plan ? PLAN[c.plan] : 'Any plan'
  const time = c.months ? `for ${c.months} month${c.months === 1 ? '' : 's'}` : 'with no end'
  return c.kind === 'free' ? `${plan} free ${time}` : `${c.percent}% off ${plan} ${time}`
}

const copy = (text: string, toast: (t: string) => void) => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Your browser didn’t let us copy. Select the code instead.'))

export function CouponsPage() {
  const q = useRead<{ coupons: Coupon[] }>('/platform/coupons')
  const qc = useQueryClient()
  const [make, setMake] = useState(false)
  const [open, setOpen] = useState<Coupon | null>(null)
  const [node, toast] = useToast()
  const list = q.data?.coupons
  const turn = async (c: Coupon, active: boolean) => {
    try {
      await put(`/platform/coupons/${c.id}`, { active })
      await qc.invalidateQueries({ queryKey: ['platform', '/platform/coupons'] })
      toast(active ? `${c.code} works again` : `${c.code} is off`)
    } catch (e) {
      toast(say(e))
    }
  }
  return (
    <>
      <Head
        title="Coupons"
        acts={
          <button type="button" className="btn pri" onClick={() => setMake(true)}>
            New coupon
          </button>
        }
      >
        Codes to share with friends and customers. A free coupon starts the plan at once, without a card or PayPal.
      </Head>
      {q.isError && !list ? <Failed q={q} /> : !list ? <Skeleton /> : !list.length ? (
        <div className="card">
          <div className="empty">No coupons yet. Make one and share its code.</div>
        </div>
      ) : (
        <div className="card scrollx">
          <table className="tbl">
            <thead>
              <tr>
                <th>Code</th>
                <th>Gives</th>
                <th className="num">Used</th>
                <th>Last day</th>
                <th>On</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const over = !!c.expiresAt && Date.parse(c.expiresAt) < Date.now()
                const full = c.maxUses != null && c.used >= c.maxUses
                return (
                  <tr key={c.id} className={c.active && !over && !full ? undefined : 'off'}>
                    <td>
                      <code className="code">{c.code}</code> {over ? <Tag>Expired</Tag> : full ? <Tag>Used up</Tag> : null}
                      {c.note && <small>{c.note}</small>}
                    </td>
                    <td>{what(c)}</td>
                    <td className="num">
                      {c.used}
                      {c.maxUses != null && ` of ${c.maxUses}`}
                    </td>
                    <td>{c.expiresAt ? day(c.expiresAt) : 'None'}</td>
                    <td>
                      <Switch checked={c.active} onChange={(v) => void turn(c, v)} label={`${c.code} can be used`} />
                    </td>
                    <td className="end">
                      {c.people.length > 0 && (
                        <button type="button" className="btn sm" onClick={() => setOpen(c)}>
                          Who used it
                        </button>
                      )}
                      <button type="button" className="btn sm" onClick={() => void copy(c.code, toast)}>
                        Copy
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {make && <NewCoupon onClose={() => setMake(false)} toast={toast} />}
      <Dialog open={!!open} onClose={() => setOpen(null)} title={open?.code ?? ''} sub="People who used this coupon" actions={<button className="btn" value="cancel">Close</button>}>
        <table className="tbl">
          <tbody>
            {open?.people.map((p) => (
              <tr key={p.email}>
                <td>{p.email}</td>
                <td className="num">{day(p.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Dialog>
      {node}
    </>
  )
}

function NewCoupon({ onClose, toast }: { onClose: () => void; toast: (t: string) => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState({ code: '', kind: 'free' as 'free' | 'percent', percent: '50', months: '3', plan: 'pro' as '' | 'starter' | 'pro' | 'team', maxUses: '1', maxSeats: '5', last: '', note: '' })
  const set = (v: Partial<typeof f>) => setF((o) => ({ ...o, ...v }))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [made, setMade] = useState('')
  const num = (v: string) => (v.trim() ? Number(v) : null)
  // 100% off is the plan for free, and starts without PayPal.
  const free = f.kind === 'free' || num(f.percent) === 100
  const save = async () => {
    setBusy(true)
    setErr('')
    try {
      const r = await post<{ code: string }>('/platform/coupons', {
        code: f.code.trim(), kind: f.kind, percent: f.kind === 'percent' ? num(f.percent) : null, months: num(f.months), plan: f.plan || null,
        maxUses: num(f.maxUses), maxSeats: num(f.maxSeats), expiresAt: f.last ? new Date(f.last + 'T23:59:59').toISOString() : null, note: f.note,
      })
      await qc.invalidateQueries({ queryKey: ['platform', '/platform/coupons'] })
      setMade(r.code)
    } catch (e) {
      setErr(say(e))
    } finally {
      setBusy(false)
    }
  }
  if (made)
    return (
      <Dialog key="made" open onClose={onClose} title="Coupon ready" sub={what({ kind: free ? 'free' : 'percent', percent: num(f.percent), months: num(f.months), plan: f.plan || null })} actions={<button className="btn pri" value="cancel">Done</button>}>
        <div className="made">
          <code>{made}</code>
          <button type="button" className="btn sm" onClick={() => void copy(made, toast)}>
            Copy
          </button>
        </div>
        <span className="hint muted">They enter it in Settings, under Billing, when they choose a plan.</span>
      </Dialog>
    )
  return (
    <Dialog
      key="new"
      open
      wide
      onClose={onClose}
      title="New coupon"
      actions={<Actions busy={busy} ok="Create coupon" />}
      onSubmit={(v) => {
        if (v !== 'ok') return
        void save()
        return false
      }}
    >
      <div className="grid2">
        <div className="fld">
          <label htmlFor="cc-kind">Gives</label>
          <select id="cc-kind" className="sel" value={f.kind} onChange={(e) => set({ kind: e.target.value as 'free' })}>
            <option value="free">100% off: the plan for free</option>
            <option value="percent">A part of the price off</option>
          </select>
        </div>
        <div className="fld">
          <label htmlFor="cc-plan">Plan</label>
          <select id="cc-plan" className="sel" value={f.plan} onChange={(e) => set({ plan: e.target.value as 'pro' })}>
            <option value="starter">Starter</option>
            <option value="pro">Pro</option>
            <option value="team">Team</option>
            <option value="">Any of them</option>
          </select>
        </div>
        {f.kind === 'percent' && (
          <div className="fld">
            <label htmlFor="cc-pct">Percent off</label>
            <input id="cc-pct" className="inp" type="number" min={1} max={100} required value={f.percent} onChange={(e) => set({ percent: e.target.value })} />
          </div>
        )}
        <div className="fld">
          <label htmlFor="cc-months">Months</label>
          <input id="cc-months" className="inp" type="number" min={1} max={60} placeholder="No end" value={f.months} onChange={(e) => set({ months: e.target.value })} />
        </div>
        <div className="fld">
          <label htmlFor="cc-uses">People who can use it</label>
          <input id="cc-uses" className="inp" type="number" min={1} placeholder="Any number" value={f.maxUses} onChange={(e) => set({ maxUses: e.target.value })} />
        </div>
        {free && (f.plan === '' || f.plan === 'team') && (
          <div className="fld">
            <label htmlFor="cc-seats">Members covered in a team</label>
            <input id="cc-seats" className="inp" type="number" min={1} max={1000} value={f.maxSeats} onChange={(e) => set({ maxSeats: e.target.value })} />
          </div>
        )}
        <div className="fld">
          <label htmlFor="cc-last">Last day to use it</label>
          <input id="cc-last" className="inp" type="date" value={f.last} onChange={(e) => set({ last: e.target.value })} />
        </div>
        <div className="fld">
          <label htmlFor="cc-code">Code</label>
          <input id="cc-code" className="inp mono" maxLength={40} placeholder="Made for you" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase() })} />
        </div>
      </div>
      <div className="fld">
        <label htmlFor="cc-note">Note to yourself</label>
        <input id="cc-note" className="inp" maxLength={200} value={f.note} onChange={(e) => set({ note: e.target.value })} />
      </div>
      {err && <div className="errbox" role="alert">{err}</div>}
    </Dialog>
  )
}
