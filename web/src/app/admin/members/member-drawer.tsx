// The member drawer: a person's profile, numbers, role, groups (click to add
// or remove), the repositories their agents can open, sign-in, recent
// activity and the suspend/remove or ownership actions.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Drawer } from '@/app/ui-kit/drawer'
import { useQuery } from '@tanstack/react-query'
import { ago, auditQuery, describe, short, uuidOf } from '@/app/org/api'
import { route } from '@/app/org/routes'
import { RECENT, RECENT_WHEN, ROLE_D, type PGroup, type Person } from './members.data'
import { useMembersCtx } from './members-ctx'
import { Chevron, GitHub, Lock, Okta, X } from './icons'
import { RoleMark, StatusTag } from './people'

/** This month, short ("Dec"). */
const MON = new Date().toLocaleDateString('en-US', { month: 'short' })

export function MemberDrawer({
  m,
  pos,
  groups,
  onClose,
  onStep,
  onRole,
  onToggleGroup,
  onNudge,
  onSignOut,
  onTransfer,
  onSuspend,
  onRemove,
}: {
  m: Person | null
  /** Index in the shown list and its length. */
  pos: { i: number; n: number }
  groups: PGroup[]
  onClose: () => void
  onStep: (d: 1 | -1) => void
  onRole: (m: Person) => void
  onToggleGroup: (m: Person, g: string) => void
  onNudge: (m: Person) => void
  onSignOut: (m: Person) => void
  onTransfer: () => void
  onSuspend: (m: Person) => void
  onRemove: (m: Person) => void
}) {
  // The design puts focus on Close when the drawer opens. The shared drawer
  // focuses its first button after 50 ms, so this runs just after it.
  const close = useRef<HTMLButtonElement>(null)
  const open = m != null
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => close.current?.focus(), 60)
    return () => clearTimeout(t)
  }, [open])
  return (
    <Drawer open={open} onClose={onClose} label="Member details">
      <div className="drh">
        <small>{m && pos.i >= 0 ? `${pos.i + 1} of ${pos.n}` : ''}</small>
        <button type="button" className="iconbtn" aria-label="Previous member" disabled={pos.i <= 0} onClick={() => onStep(-1)}>
          <Chevron up />
        </button>
        <button type="button" className="iconbtn" aria-label="Next member" disabled={pos.i < 0 || pos.i >= pos.n - 1} onClick={() => onStep(1)}>
          <Chevron />
        </button>
        <button ref={close} type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          <X s={15} w={1.6} />
        </button>
      </div>
      <div className="drb">{m && <Body key={m.id} m={m} groups={groups} {...{ onRole, onToggleGroup, onNudge, onSignOut, onTransfer, onSuspend, onRemove }} />}</div>
    </Drawer>
  )
}

function Body({
  m,
  groups,
  onRole,
  onToggleGroup,
  onNudge,
  onSignOut,
  onTransfer,
  onSuspend,
  onRemove,
}: {
  m: Person
  groups: PGroup[]
  onRole: (m: Person) => void
  onToggleGroup: (m: Person, g: string) => void
  onNudge: (m: Person) => void
  onSignOut: (m: Person) => void
  onTransfer: () => void
  onSuspend: (m: Person) => void
  onRemove: (m: Person) => void
}) {
  // "Remind" and "Sign out everywhere" stay done for this person while the drawer shows them.
  const [nudged, setNudged] = useState(false)
  const [signedOut, setSignedOut] = useState(false)
  const mine = groups.filter((g) => m.groups.includes(g.id))
  const reach = new Set(mine.flatMap((g) => g.repos))
  const from = (r: string) => mine.filter((g) => g.repos.includes(r)).map((g) => g.n).join(', ')
  const isOwner = m.role === 'Owner'
  const seed = m.id * 7
  const ctx = useMembersCtx()
  const REPOS = ctx.repos
  // Live: the person's last three audit events.
  const recent = useQuery({ ...auditQuery(ctx.ws ?? '', ctx.ws ? uuidOf(m.id) : undefined, 3), enabled: !!ctx.ws })
  const gh = m.signin === 'github'
  return (
    <>
      <div className="prof">
        <Avatar name={m.n} size="lg" />
        <div>
          <h3>{m.n}</h3>
          <p className="mono" style={{ fontSize: 12.5 }}>
            {m.e}
          </p>
          <div className="tags">
            <span className="tag">
              <RoleMark role={m.role} style={{ fontSize: 12 }} />
            </span>
            <StatusTag m={m} />
            <span className="tag">{`Joined ${m.joined}`}</span>
          </div>
        </div>
      </div>
      <div className="trio">
        <div>
          <small>Tasks · {MON}</small>
          <b>{m.tasks}</b>
        </div>
        <div>
          <small>Hours · {MON}</small>
          <b>{m.hrs}</b>
        </div>
        <div>
          <small>Merged PRs</small>
          <b>{m.merged ?? Math.round(m.tasks * 0.62)}</b>
        </div>
      </div>
      <div className="dsec">
        <h4>
          Role{' '}
          {!isOwner && (
            <button type="button" onClick={() => onRole(m)}>
              Change
            </button>
          )}
        </h4>
        <div className="dline">
          <span className="grow">
            <b style={{ fontWeight: 500 }}>{m.role}</b>
            <small>{ROLE_D[m.role]}</small>
          </span>
        </div>
      </div>
      <div className="dsec">
        <h4>
          Groups <span style={{ fontWeight: 400 }}>Click to add or remove</span>
        </h4>
        <div className="gpick">
          {groups.map((g) => (
            <button key={g.id} type="button" aria-pressed={m.groups.includes(g.id)} onClick={() => onToggleGroup(m, g.id)}>
              <i style={{ background: g.c }} />
              {g.n}
            </button>
          ))}
        </div>
      </div>
      <div className="dsec">
        <h4>Repositories their agents can open</h4>
        <div className="repos">
          {REPOS.map((r) =>
            reach.has(r) ? (
              <div className="repo" key={r}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--add)" strokeWidth="1.8" aria-hidden>
                  <path d="M3.5 8.5l3 3 6-7" />
                </svg>
                <code>{short(r)}</code>
                <small>{`via ${from(r)}`}</small>
              </div>
            ) : (
              <div className="repo off" key={r}>
                <Lock />
                <code>{short(r)}</code>
                <small>no group</small>
              </div>
            ),
          )}
        </div>
      </div>
      <div className="dsec">
        <h4>Sign-in</h4>
        <div className="dline">
          {gh ? <GitHub /> : m.via ? null : <Okta />}
          {m.via ? (
            <span className="grow">
              {gh && ctx.idp ? 'GitHub only' : m.via}
              <small>
                {gh && ctx.idp
                  ? ctx.enforceDay
                    ? `Needs ${ctx.idp} from ${ctx.enforceDay}.`
                    : `${ctx.idp} isn't required yet.`
                  : ctx.idp
                    ? `Signs in through ${ctx.idp}${m.provisioned ? ' · provisioned by SCIM' : ''}${m.sessions ? ` · ${m.sessions} ${m.sessions === 1 ? 'device' : 'devices'} signed in` : ''}`
                    : 'Single sign-on is off for this workspace'}
              </small>
            </span>
          ) : (
            <span className="grow">
              {gh ? 'GitHub only' : 'Okta single sign-on'}
              <small>{gh ? 'Needs Okta from January 6. Reminder sent Dec 23.' : 'Provisioned by SCIM · 2 devices signed in'}</small>
            </span>
          )}
          {gh && (!m.via || ctx.idp) ? (
            <button
              type="button"
              className="btn sm"
              disabled={nudged}
              onClick={() => {
                setNudged(true)
                onNudge(m)
              }}
            >
              {nudged ? 'Reminded' : 'Remind'}
            </button>
          ) : (
            <button
              type="button"
              className="btn sm ghost"
              disabled={signedOut}
              onClick={() => {
                setSignedOut(true)
                onSignOut(m)
              }}
            >
              {signedOut ? 'Signed out' : 'Sign out everywhere'}
            </button>
          )}
        </div>
      </div>
      <div className="dsec">
        <h4>
          Recent activity{' '}
          <Link to={route('/admin/audit')} style={{ fontWeight: 400, fontSize: 12.5, color: 'var(--soft)' }}>
            Audit log
          </Link>
        </h4>
        <div className="acts-list">
          {ctx.ws ? (
            (recent.data ?? []).map((e) => (
              <div className="al" key={e.id}>
                <i />
                <span>{describe(e)}</span>
                <small>{ago(e.createdAt)}</small>
              </div>
            ))
          ) : m.status === 'new' ? (
            <div className="al">
              <i />
              <span>Joined through an invite from Meera Iyer</span>
              <small>today</small>
            </div>
          ) : (
            [0, 1, 2].map((k) => (
              <div className="al" key={k}>
                <i />
                <span>{RECENT[(seed + k * 3) % RECENT.length]}</span>
                <small>{RECENT_WHEN[k]}</small>
              </div>
            ))
          )}
        </div>
      </div>
      {isOwner ? (
        <div className="dsec">
          <h4>Ownership</h4>
          <div className="dline">
            <span className="grow">
              {`You own ${ctx.name}`}
              <small>Billing and deleting the workspace are yours. Hand it to an admin if you leave.</small>
            </span>
            <button type="button" className="btn sm" onClick={onTransfer}>
              Transfer
            </button>
          </div>
        </div>
      ) : (
        <div className="danger">
          <button type="button" className="btn sm" onClick={() => onSuspend(m)}>
            {m.status === 'suspended' ? 'Restore access' : 'Suspend'}
          </button>
          <button type="button" className="btn sm red" onClick={() => onRemove(m)}>
            Remove from workspace
          </button>
        </div>
      )}
    </>
  )
}
