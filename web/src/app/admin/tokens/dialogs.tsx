// The three dialogs of the API tokens page: rotate a token (pick an overlap,
// see who would notice, then the shown-once token), revoke an account (type
// its name to confirm) and make a new service account (then its shown-once
// token). Everything happens in the page; nothing is sent anywhere.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { GROUPS, G, REPOS, type GroupId } from '@/app/org/data'
import { route } from '@/app/org/routes'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { Check, Lock } from './icons'
import { Once, useSeal } from './once'
import { NOW, SCOPE_KEYS, SCOPES, type Scope, type ServiceAccount } from './tokens.data'

type Toast = (msg: string) => void
type Phase = 'pick' | 'busy' | 'once'

/** The overlap choices: hours the old token keeps working. */
const OVERLAPS = [
  [0, 'Stop now', 'Breaks the next run'],
  [1, '1 hour', 'Swap it right away'],
  [24, '24 hours', 'Most teams pick this'],
  [168, '7 days', 'The longest allowed'],
] as const
type Overlap = (typeof OVERLAPS)[number][0]
const OLD_WIDTH: Record<Overlap, number> = { 0: 1, 1: 12, 24: 42, 168: 92 }

function untilLabel(h: number) {
  if (!h) return 'Old token stops · now'
  const d = NOW()
  d.setHours(d.getHours() + h)
  return 'Old token stops · ' + d.toLocaleString('en-US', { month: 'short', day: 'numeric' }) + ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}
const swapWithin = (h: number) => (h === 168 ? '7 days' : h === 1 ? '1 hour' : '24 hours')

const Spin = () => <span className="spin" />

/** Rotate: a new token now, the old one fades out over the overlap. */
export function RotateDialog({
  account,
  open,
  onClose,
  onRotated,
  toast,
}: {
  account: ServiceAccount | undefined
  open: boolean
  onClose: () => void
  onRotated: (id: string, h: number, tail: string) => void
  toast: Toast
}) {
  const [h, setH] = useState<Overlap>(24)
  const [phase, setPhase] = useState<Phase>('pick')
  const seal = useSeal(() => toast('Copied. It seals when you press Done.'))
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    setH(24)
    setPhase('pick')
    seal.clear()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const id = account?.id ?? ''
  const uses = account?.uses ?? []

  const submit = (v: string) => {
    if (v !== 'go') return
    if (phase === 'once') {
      if (!seal.isSealing()) seal.seal()
      timer.current = setTimeout(onClose, reducedMotion() ? 60 : 1100)
      return false
    }
    if (phase === 'busy') return false
    setPhase('busy')
    const hh = h
    timer.current = setTimeout(() => {
      setPhase('once')
      seal.start((tail) => onRotated(id, hh, tail))
    }, 800)
    return false
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        // Closing with the token still showing seals it, as Done does.
        if (phase === 'once' && !seal.isSealing()) seal.seal()
        onClose()
      }}
      onSubmit={submit}
      title={
        <>
          Rotate the token for <span className="mono">{id}</span>
        </>
      }
      sub="You get a new token now. The old one keeps working for the overlap you pick, so nothing breaks while you swap it in."
      left={phase === 'once' ? (h ? untilLabel(h).replace('Old token stops · ', 'Old token works until ') : 'Old token has stopped') : 'Logged as a rotation in the audit log'}
      actions={
        <>
          {phase !== 'once' && (
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          )}
          <button className="btn pri" value="go" disabled={phase === 'busy'}>
            {phase === 'busy' ? (
              <>
                <Spin />
                Making it
              </>
            ) : phase === 'once' ? (
              'Done, seal it'
            ) : (
              'Make the new token'
            )}
          </button>
        </>
      }
    >
      {phase === 'once' ? (
        <Once s={seal.s} name={id} onCopy={seal.copy} />
      ) : (
        <>
          <div className="fld">
            <span className="lb">Who used the old token this week</span>
            <div className="impact">
              {uses.length ? (
                uses.map(([, k, p, n, nx]) => (
                  <div key={k + p} className={cx('imp', h > 0 && 'ok')}>
                    <span className="dot">{h ? <Check /> : '!'}</span>
                    <span>
                      <b>
                        {k} · {n}
                      </b>
                      <small>{p}</small>
                    </span>
                    <span className="when">{h ? 'Swap within ' + swapWithin(h) : nx}</span>
                  </div>
                ))
              ) : (
                <div className="imp ok">
                  <span className="dot">
                    <Check />
                  </span>
                  <span>
                    <b>Nothing used it this week</b>
                    <small>Rotating now breaks nothing we can see.</small>
                  </span>
                  <span className="when" />
                </div>
              )}
            </div>
          </div>
          <div className="fld">
            <span className="lb">Old token keeps working for</span>
            <div className="overlap">
              {OVERLAPS.map(([v, l, sm]) => (
                <label key={v}>
                  <input type="radio" name="ov" value={v} checked={h === v} onChange={() => setH(v)} />
                  {l}
                  <small>{sm}</small>
                </label>
              ))}
            </div>
            <div className="tl" aria-hidden>
              <span className="ln" />
              <span className="new" />
              <span className="old" style={{ width: OLD_WIDTH[h] + '%' }} />
              <span className="lab" style={{ left: 0 }}>
                Now
              </span>
              <span className="lab" style={{ right: 0 }}>
                {untilLabel(h)}
              </span>
            </div>
          </div>
        </>
      )}
    </Dialog>
  )
}

/** Revoke: every token on the account stops; type its name to confirm. */
export function RevokeDialog({ account, open, onClose, onRevoked }: { account: ServiceAccount | undefined; open: boolean; onClose: () => void; onRevoked: (id: string) => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    setTyped('')
    setBusy(false)
    const t = setTimeout(() => input.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [open])
  const id = account?.id ?? ''
  const n = account?.tokens.length ?? 0
  return (
    <Dialog
      open={open}
      onClose={onClose}
      onSubmit={(v) => {
        if (v !== 'go' || typed.trim() !== id || busy) return false
        setBusy(true)
        timer.current = setTimeout(() => {
          onClose()
          onRevoked(id)
        }, 700)
        return false
      }}
      title={
        <>
          Revoke <span className="mono">{id}</span>?
        </>
      }
      sub={`${n === 1 ? 'Its token stops' : 'All ' + n + ' of its tokens stop'} working straight away. This can't be undone; you'd make a new account instead.`}
      left="Running tasks finish; new ones are refused"
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn redfill" value="go" disabled={busy || typed.trim() !== id}>
            {busy ? (
              <>
                <Spin />
                Revoking
              </>
            ) : (
              'Revoke'
            )}
          </button>
        </>
      }
    >
      <div className="fld">
        <span className="lb">What fails on its next run</span>
        <div className="impact">
          {account?.uses.length ? (
            account.uses.map(([, k, p, , nx]) => (
              <div key={k + p} className="imp">
                <span className="dot">!</span>
                <span>
                  <b>{k}</b>
                  <small>{p}</small>
                </span>
                <span className="when">{nx}</span>
              </div>
            ))
          ) : (
            <div className="imp ok">
              <span className="dot">
                <Check />
              </span>
              <span>
                <b>Nothing we can see</b>
                <small>No pipeline, automation or schedule used it in 41 days. Safe to revoke.</small>
              </span>
              <span className="when" />
            </div>
          )}
        </div>
      </div>
      <div className="fld">
        <label htmlFor="revType">
          Type <b className="mono">{id}</b> to confirm
        </label>
        <input ref={input} className="inp mono" id="revType" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
    </Dialog>
  )
}

const EXPIRY = [30, 90, 180, 365] as const
const EXP_LABEL: Record<(typeof EXPIRY)[number], string> = { 30: '30 days', 90: '90 days', 180: '180 days', 365: '1 year' }
const NAME_HINT = 'Lowercase letters, numbers and dashes. It shows in the audit log next to everything it does.'
const endDate = (days: number) => {
  const d = new Date(2026, 11, 25)
  d.setDate(d.getDate() + days)
  return d
}

/** A new service account, then its shown-once token. */
export function NewDialog({
  open,
  onClose,
  existing,
  onCreated,
  toast,
}: {
  open: boolean
  onClose: () => void
  /** Names already taken. */
  existing: string[]
  onCreated: (s: ServiceAccount) => void
  toast: Toast
}) {
  const [name, setName] = useState('')
  const [hint, setHint] = useState<{ text: string; err: boolean }>({ text: NAME_HINT, err: false })
  const [group, setGroup] = useState<GroupId>('payments')
  const [role, setRole] = useState('Member')
  const [repos, setRepos] = useState<string[]>([])
  const [repoErr, setRepoErr] = useState(false)
  // As in the design, the scopes and the end date stay as you left them.
  const [scopes, setScopes] = useState<Scope[]>(['start', 'read'])
  const [exp, setExp] = useState<(typeof EXPIRY)[number]>(90)
  const [expHint, setExpHint] = useState("Ends March 25, 2027. Never isn't allowed by your policy.")
  const [phase, setPhase] = useState<Phase>('pick')
  const [made, setMade] = useState('')
  const seal = useSeal(() => toast('Copied. It seals when you press Done.'))
  const nameRef = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    setName('')
    setHint({ text: NAME_HINT, err: false })
    setRepoErr(false)
    setGroup('payments')
    setRepos([G.payments.repos[0]!])
    setPhase('pick')
    seal.clear()
    const t = setTimeout(() => nameRef.current?.focus(), 50)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const pickGroup = (g: GroupId) => {
    setGroup(g)
    setRepos([G[g].repos[0]!])
  }

  const submit = (v: string) => {
    if (v !== 'go') return
    if (phase === 'once') {
      if (!seal.isSealing()) seal.seal()
      timer.current = setTimeout(onClose, reducedMotion() ? 60 : 1100)
      return false
    }
    if (phase === 'busy') return false
    const nm = name.trim()
    let bad = false
    if (!/^[a-z0-9][a-z0-9-]{2,30}$/.test(nm)) {
      bad = true
      setHint({ text: nm ? 'Use 3 to 31 lowercase letters, numbers or dashes, starting with a letter or number.' : 'Give it a name, like nightly-tests.', err: true })
    } else if (existing.includes(nm)) {
      bad = true
      setHint({ text: 'There’s already a service account called ' + nm + '.', err: true })
    } else setHint((h) => ({ ...h, err: false }))
    setRepoErr(!repos.length)
    if (!repos.length) bad = true
    if (bad) return false
    setPhase('busy')
    timer.current = setTimeout(() => {
      const end = endDate(exp)
      const s: ServiceAccount = {
        id: nm,
        ab: nm.replace(/[^a-z0-9]/g, '').slice(0, 2),
        desc: 'New service account',
        g: group,
        owner: 'Akashdeep',
        created: 'Dec 25',
        role,
        repos: REPOS.filter((r) => repos.includes(r)),
        scopes: SCOPE_KEYS.filter((k) => scopes.includes(k)),
        ends: end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
        left: exp,
        total: exp,
        last: 'not yet',
        from: 'No calls yet',
        calls: 0,
        spark: Array(14).fill(0),
        st: 'idle',
        tokens: [],
        uses: [],
        log: [['10:40', ['was created by ', { b: 'Akashdeep' }], '—']],
      }
      setMade(nm)
      setPhase('once')
      seal.start((tail) => {
        onCreated({ ...s, tokens: [{ n: 'main', end: tail, created: 'Just now', used: 'not yet', st: 'live' }] })
        toast(`${nm} is ready. Its token is sealed.`)
      })
    }, 800)
    return false
  }

  const g = G[group]
  return (
    <Dialog
      open={open}
      className="dnew"
      noValidate
      onClose={() => {
        if (phase === 'once' && !seal.isSealing()) seal.seal()
        onClose()
      }}
      onSubmit={submit}
      title="New service account"
      sub="For something that isn't a person: a CI job, a script, a bot. Give it only what that one job needs."
      left={phase === 'once' ? 'Created · logged in the audit log' : 'Nothing is created until you press Create'}
      actions={
        <>
          {phase !== 'once' && (
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          )}
          <button className="btn pri" value="go" disabled={phase === 'busy'}>
            {phase === 'busy' ? (
              <>
                <Spin />
                Creating
              </>
            ) : phase === 'once' ? (
              'Done, seal it'
            ) : (
              'Create and show the token'
            )}
          </button>
        </>
      }
    >
      {phase === 'once' ? (
        <Once s={seal.s} name={made} onCopy={seal.copy} />
      ) : (
        <>
          <div className="fld">
            <label htmlFor="nName">Name</label>
            <input ref={nameRef} className={cx('inp mono', hint.err && 'bad')} id="nName" placeholder="nightly-tests" autoComplete="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
            <span className={hint.err ? 'err' : 'hint'}>{hint.text}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }} className="two">
            <div className="fld">
              <label htmlFor="nGroup">Owned by</label>
              <select className="sel" id="nGroup" value={group} onChange={(e) => pickGroup(e.target.value as GroupId)}>
                {GROUPS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.n}
                  </option>
                ))}
              </select>
              <span className="hint">The group lead gets expiry reminders.</span>
            </div>
            <div className="fld">
              <label htmlFor="nRole">Role</label>
              <select className="sel" id="nRole" value={role} onChange={(e) => setRole(e.target.value)}>
                <option>Member</option>
                <option>Viewer</option>
                <option>Release manager</option>
                <option>Contractor</option>
              </select>
              <span className="hint">
                <Link to={route('/admin/roles')} style={{ textDecoration: 'underline' }}>
                  Compare roles
                </Link>
              </span>
            </div>
          </div>
          <div className="fld">
            <span className="lb">Repositories</span>
            <div className="chk">
              {REPOS.map((r) => {
                const ok = g.repos.includes(r)
                return (
                  <label key={r} className={ok ? undefined : 'dis'} title={ok ? '' : 'Not in ' + g.n + '’s repositories'}>
                    <input
                      type="checkbox"
                      value={r}
                      disabled={!ok}
                      checked={ok && repos.includes(r)}
                      onChange={(e) => setRepos((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))}
                    />
                    <span className="mono" style={{ fontSize: 12.5 }}>
                      {r}
                    </span>
                  </label>
                )
              })}
            </div>
            <span className={cx('err', !repoErr && 'hidden')}>Pick at least one repository.</span>
          </div>
          <div className="fld">
            <span className="lb">It may</span>
            <div className="chk">
              {SCOPE_KEYS.map((k) => (
                <label key={k}>
                  <input type="checkbox" value={k} checked={scopes.includes(k)} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))} />
                  {SCOPES[k]}
                </label>
              ))}
              <label className="dis" title="Only a person can open a pull request">
                <input type="checkbox" disabled />
                <Lock /> Open pull requests
              </label>
            </div>
          </div>
          <div className="fld">
            <span className="lb">Ends after</span>
            <div className="seg">
              {EXPIRY.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={exp === d}
                  onClick={() => {
                    setExp(d)
                    setExpHint('Ends ' + endDate(d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + '. Never isn’t allowed by your policy.')
                  }}
                >
                  {EXP_LABEL[d]}
                </button>
              ))}
              <button type="button" disabled title="Your policy caps tokens at one year">
                Never
              </button>
            </div>
            <span className="hint">{expHint}</span>
          </div>
        </>
      )}
    </Dialog>
  )
}
