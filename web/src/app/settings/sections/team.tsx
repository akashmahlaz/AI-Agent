// Team and members: the pooled hours, invites, members and their roles,
// and what each role can do. Sample data; nothing is sent.
import { useState, type FormEvent } from 'react'
import { Check, Mail } from '../icons'
import { PLANS, ROLES, type Role } from '../settings.data'
import s from '../settings.module.css'
import { cx, emailOk, fmt, n0, plural, Sec, useStore } from '../store'

export function TeamSection() {
  const store = useStore()
  const { members, setMembers, plan } = store
  const P = PLANS[plan]
  const [confirm, setConfirm] = useState<string | null>(null)
  const [mail, setMail] = useState('')
  const [role, setRole] = useState<Role>('Member')
  const [err, setErr] = useState<string | null>(null)
  const pend = members.length - store.billed
  const who = P.perMember ? `${plural(store.billed, 'member')}${pend ? ` · ${plural(pend, 'invite')} pending` : ''}` : '1 of 1 person'
  const pct = Math.min(100, (store.used / store.includedHours) * 100)
  const hours = `${fmt(store.used)} of ${n0(store.includedHours)} ${P.perMember ? 'pooled ' : ''}hours used`

  const invite = (e: FormEvent) => {
    e.preventDefault()
    const v = mail.trim().toLowerCase()
    if (!emailOk(v)) return setErr('Enter a valid email address.')
    if (members.some((u) => u.m === v)) return setErr('That person is already in the workspace.')
    if (!P.perMember) return setErr(`${plan} is for one person. Switch to Team to invite members.`)
    setErr(null)
    setMembers([...members, { n: v.split('@')[0]!, m: v, r: role, pending: true, g: 'g5' }])
    setMail('')
    store.toast(`Invite sent to ${v}`)
  }

  return (
    <Sec
      id="team"
      desc="Everyone here shares repositories, providers and the pool of workspace hours. Roles decide who can open pull requests and who can change money and keys."
    >
      <div className={s.card}>
        <div className={s.seats}>
          <div className={s.rl}>
            <b>
              {who} · {hours}
            </b>
            <small>
              {P.perMember
                ? `Team bills $${P.m} per member a month, with no member limit. Each new member adds ${P.hrs} hours to the pool once they accept.`
                : `${plan} is for one person. Switch to Team to invite others.`}
            </small>
          </div>
          <div className={s.meter} role="img" aria-label={`${hours} in December`} style={{ maxWidth: 260 }}>
            <b style={{ width: `${pct}%` }} />
          </div>
        </div>
        <form className={s.invite} noValidate onSubmit={invite}>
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
          <button className={cx(s.btn, s.pri)} type="submit" style={{ height: 38 }}>
            Send invite
          </button>
        </form>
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
                  {u.r === 'Owner' ? (
                    <span className={s.tag}>Owner</span>
                  ) : (
                    <select
                      className={s.sel}
                      style={{ width: 120, height: 32 }}
                      aria-label={`Role for ${u.n}`}
                      value={u.r}
                      onChange={(e) => {
                        const r = e.target.value as Role
                        setMembers(members.map((x, j) => (j === i ? { ...x, r } : x)))
                        store.toast(`${u.n} is now ${r === 'Admin' ? 'an' : 'a'} ${r}`)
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
                          setMembers(members.filter((x) => x.m !== u.m))
                          setConfirm(null)
                          store.toast(`${u.n} removed. Their open tasks move to you.`)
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
                        setMembers(members.filter((x) => x.m !== u.m))
                        store.toast('Invite cancelled')
                      }}
                    >
                      {u.pending ? 'Cancel invite' : 'Remove'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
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
