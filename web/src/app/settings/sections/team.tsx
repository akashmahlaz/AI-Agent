// Team and members: the shared credits, invites, members and their roles,
// and what each role can do. Invites, roles and removals go to the server
// (the same endpoints as the admin console), for owners and admins.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { errText, wsApi, ROLE_KEY } from '@/app/org/api'
import { Check, Mail } from '../icons'
import { PLANS, type PlanFacts } from '@/lib/plans'
import { credits, creditsQuery } from '@/lib/usage'
import { ROLES, type Role } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, plural, Sec, useStore } from '../store'

export function TeamSection() {
  const store = useStore()
  const { members, plan, lead } = store
  const [busy, setBusy] = useState(false)
  // Each change goes to the server; the table refreshes from it.
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn()
      store.toast(ok)
    } catch (e) {
      store.toast(errText(e))
    }
    await store.refetchMembers()
  }
  const P: PlanFacts = PLANS[plan]
  const { data: c } = useQuery(creditsQuery)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [mail, setMail] = useState('')
  const [role, setRole] = useState<Role>('Member')
  const [err, setErr] = useState<string | null>(null)
  const pend = Math.max(0, members.length - store.billed)
  const who = P.perMember ? `${plural(store.billed, 'member')}${pend ? ` · ${plural(pend, 'invite')} pending` : ''}` : '1 of 1 person'
  const left = c?.on ? `${credits(c.left)} credits left` : ''

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const v = mail.trim().toLowerCase()
    if (!emailOk(v)) return setErr('Enter a valid email address.')
    if (members.some((u) => u.m === v)) return setErr('That person is already in the workspace.')
    if (!store.team) return setErr('This is your personal workspace. Create a team workspace to invite people.')
    setErr(null)
    setBusy(true)
    try {
      const r = await wsApi.invite(store.wsId, [v], ROLE_KEY[role], [])
      const skipped = r.skipped[0]
      if (skipped) setErr(skipped.reason)
      else {
        setMail('')
        store.toast(`Invite sent to ${v}`)
      }
    } catch (e2) {
      setErr(errText(e2))
    } finally {
      setBusy(false)
    }
    await store.refetchMembers()
  }

  return (
    <Sec
      id="team"
      desc="Everyone here shares repositories, providers and credits. Roles decide who can open pull requests and who can change money and keys."
    >
      <div className={s.card}>
        <div className={s.seats}>
          <div className={s.rl}>
            <b>
              {[who, left].filter(Boolean).join(' · ')}
            </b>
            <small>
              {P.perMember
                ? `Team is $${P.m} a member a month, with no member limit. Each member adds ${credits(P.credits)} credits a month for everyone.`
                : `${P.name} is for one person. Create a team to invite others.`}
            </small>
          </div>
          {c?.on && (
            <div className={s.meter} role="img" aria-label={`${c.percent}% of the credits used`} style={{ maxWidth: 260 }}>
              <b style={{ width: `${c.percent}%` }} />
            </div>
          )}
        </div>
        {lead ? (
          <form className={s.invite} noValidate onSubmit={(e) => void invite(e)}>
            <div className={s.fld}>
              <input
                className={cx(s.inp, err && s.bad)}
                type="email"
                placeholder="name@company.com"
                aria-label="Email to invite"
                value={mail}
                onChange={(e) => {
                  setMail(e.target.value)
                  setErr(null)
                }}
              />
              {err && <span className={s.err}>{err}</span>}
            </div>
            <select className={s.sel} aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option>Member</option>
              <option>Admin</option>
              <option>Viewer</option>
            </select>
            <button className={cx(s.btn, s.pri)} type="submit" style={{ height: 38 }} disabled={busy}>
              Send invite
            </button>
          </form>
        ) : (
          <div className={s.cfoot}>
            <small>{store.team ? 'An owner or admin invites people and changes roles.' : 'A team shares its repositories, credits and tasks.'}</small>
            {!store.team && (
              <Link className={cx(s.btn, s.pri)} to="/workspace/new">
                Create a team
              </Link>
            )}
          </div>
        )}
      </div>
      <div className={s.card}>
        <table className={cx(s.tbl, s.members)}>
          <thead>
            <tr>
              <th>Member</th>
              <th>Role</th>
              <th className={s['hide-s']}>Last active</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {members.map((u, i) => (
              <tr key={u.m}>
                <td>
                  <div className={s.who}>
                    <span className={cx(s.av, u.g && s[u.g])}>{u.pending ? <Mail /> : u.n[0]}</span>
                    <div>
                      {u.n}
                      {i === 0 && (
                        <>
                          {' '}
                          <span className={s.tag}>You</span>
                        </>
                      )}
                      <small>{u.m}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {u.r === 'Owner' || !lead ? (
                    <span className={s.tag}>{u.r}</span>
                  ) : (
                    <select
                      className={s.sel}
                      style={{ width: 120, height: 32 }}
                      aria-label={`Role for ${u.n}`}
                      value={u.r}
                      disabled={u.pending}
                      onChange={(e) => {
                        const r = e.target.value as Role
                        if (u.id) void act(() => wsApi.setRoles(store.wsId, [u.id!], ROLE_KEY[r]), `${u.n} is now ${r === 'Admin' ? 'an' : 'a'} ${r}`)
                      }}
                    >
                      <option>Admin</option>
                      <option>Member</option>
                      <option>Viewer</option>
                    </select>
                  )}
                </td>
                <td className={s['hide-s']} style={{ color: 'var(--faint)' }}>
                  {u.pending ? <span className={cx(s.tag, s.warn)}>Invite sent</span> : u.a}
                </td>
                <td style={{ textAlign: 'right' }}>
                  {i === 0 ? null : confirm === u.m ? (
                    <span className={s.confirm}>
                      Remove?
                      <button
                        type="button"
                        className={cx(s.btn, s.sm, s.red)}
                        onClick={() => {
                          setConfirm(null)
                          if (u.id) void act(() => wsApi.remove(store.wsId, [u.id!]), `${u.n} removed. Their open tasks move to you.`)
                        }}
                      >
                        Remove
                      </button>
                      <button type="button" className={cx(s.btn, s.sm)} onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={cx(s.btn, s.sm)}
                      onClick={() => {
                        if (!u.pending) return setConfirm(u.m)
                        if (u.inviteId) void act(() => wsApi.revokeInvite(store.wsId, u.inviteId!), 'Invite cancelled')
                      }}
                    >
                      {u.pending ? 'Cancel invite' : 'Remove'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {store.team && !lead && store.billed > members.length && (
              <tr>
                <td colSpan={4} style={{ color: 'var(--faint)' }}>
                  And {store.billed - members.length === 1 ? '1 other person' : `${store.billed - members.length} other people`}. Owners and admins see the full list.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className={s.blk}>
        <h2>What each role can do</h2>
        <div className={s.card}>
          <table className={cx(s.tbl, s.matrix)}>
            <thead>
              <tr>
                <th />
                <th>Owner</th>
                <th>Admin</th>
                <th>Member</th>
                <th>Viewer</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map(([t, ...v]) => (
                <tr key={t}>
                  <td>{t}</td>
                  {v.map((x, j) => (
                    <td key={j}>
                      {x ? (
                        <span className={s.ck} aria-label="Yes">
                          <Check />
                        </span>
                      ) : (
                        <span className={s.no} aria-label="No">
                          —
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Sec>
  )
}
