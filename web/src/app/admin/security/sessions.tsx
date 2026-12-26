// "Signed-in sessions and devices": who is signed in where, sign out one
// session (with Undo) or everyone at once (typed confirmation, rows going
// out one by one), and the device rules.
import { DESIGN_TOOLS } from '@/app/ui-kit/preview'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Dialog } from '@/app/ui-kit/dialog'
import { Switch } from '@/app/ui-kit/controls'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { useAdminScroller } from '../shell'
import { errText } from '@/app/org/api'
import { clearSession } from '@/lib/api'
import { secApi, toSession, useLive } from './security.api'
import { SESSIONS as SAMPLE, type DeviceKind } from './security.data'

type Filter = 'all' | 'unm' | 'new'

const DEVICE: Record<DeviceKind, ReactNode> = {
  mac: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <rect x="2.5" y="3" width="11" height="7.5" rx="1.2" />
      <path d="M1 13h14" />
    </svg>
  ),
  win: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <rect x="2" y="2.5" width="12" height="8.5" rx="1.2" />
      <path d="M6 13.5h4M8 11v2.5" />
    </svg>
  ),
  ph: (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <rect x="4.5" y="1.5" width="7" height="13" rx="1.8" />
      <path d="M7.2 12.3h1.6" />
    </svg>
  ),
}

const RULES: [string, string, string][] = [
  ['Unmanaged devices can view, not download', 'Transcripts, diffs and audit exports open in the browser only.', 'Downloads'],
  ['Email the person when a new device signs in', 'With the device, place and a button to sign it out.', 'New device emails'],
  ['Phone app opens with Face ID or a fingerprint', 'Asked every time the app comes back after 5 minutes away.', 'Phone app lock'],
]

export function Sessions({
  loading,
  fresh,
  toast,
  onSignedOutAll,
}: {
  loading: boolean
  fresh: boolean
  toast: (msg: string, undo?: () => void) => void
  onSignedOutAll: (n?: number) => void
}) {
  const live = useLive()
  const SESSIONS = live ? live.sessions.map((s, i) => toSession(s, i, live.me)) : DESIGN_TOOLS ? SAMPLE : []
  const dev = live?.data.devices
  const people = new Set(SESSIONS.map((s) => s.n)).size
  const devices = new Set(SESSIONS.map((s) => s.n + s.d)).size
  // A sign-out waits out its Undo, then goes to the server (at once if the page closes).
  const pending = useRef(new Map<number, () => void>())
  useEffect(() => {
    const p = pending.current
    return () => p.forEach((go) => go())
  }, [])
  const [gone, setGone] = useState<Set<number>>(() => new Set())
  const [fil, setFil] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [managed, setManaged] = useState(false)
  const [rules, setRules] = useState(dev ? [!!dev.viewOnlyUnmanaged, dev.newDeviceEmail ?? true, !!dev.phoneLock] : [true, true, true])
  const [outOpen, setOutOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [bad, setBad] = useState(false)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const list = useRef<HTMLDivElement>(null)
  const scroller = useAdminScroller()
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const qq = q.trim().toLowerCase()
  const rows = SESSIONS.filter((s) => (fil === 'all' || (fil === 'unm' && !s.man) || (fil === 'new' && s.nw)) && (!qq || `${s.n} ${s.loc} ${s.d}`.toLowerCase().includes(qq)))

  const signOutAll = (all: boolean) => {
    if (live) {
      secApi.signOutAll(live.ws, all).then(
        (r) => {
          setFil('all')
          setQ('')
          const targets = SESSIONS.filter((s) => all || !s.me)
          targets.forEach((s) => setGone((g) => new Set(g).add(s.i)))
          toast(all ? `Signed out ${r.ended} sessions, yours too. Redirecting you to sign in…` : `Signed out ${r.ended} sessions. Admins were alerted.`)
          onSignedOutAll(r.ended)
          if (all) {
            clearSession()
            timers.current.push(setTimeout(() => location.replace('/login'), 1500))
          } else live.refresh()
        },
        (e) => toast(errText(e)),
      )
      return
    }
    setFil('all')
    setQ('')
    const targets = SESSIONS.filter((s) => all || !s.me)
    const step = reducedMotion() ? 0 : 110
    targets.forEach((s, i) =>
      timers.current.push(
        setTimeout(() => {
          setGone((g) => new Set(g).add(s.i))
          if (i === targets.length - 1) {
            toast(all ? 'Signed out 64 sessions, yours too. Redirecting you to sign in…' : 'Signed out 63 sessions on 51 devices. Admins were alerted.')
            onSignedOutAll()
          }
        }, i * step),
      ),
    )
  }

  return (
    <section className="sec" id="devices" aria-labelledby="hDev">
      <div className="shead">
        <div className="tx">
          <h2 id="hDev">Signed-in sessions and devices</h2>
          <p>
            {loading
              ? 'Loading sessions…'
              : live
                ? `${SESSIONS.length} sessions on ${devices} devices for ${people} people right now. Showing the most recent.`
                : fresh
                  ? 'Every device signed in to Kirana Labs right now.'
                  : '64 sessions on 52 devices for 46 people right now. Showing the most recent.'}
          </p>
        </div>
        <button
          type="button"
          className="btn red"
          onClick={() => {
            setTyped('')
            setBad(false)
            setOutOpen(true)
          }}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 3H3.5v10H6M10 5l3 3-3 3M13 8H6.5" />
          </svg>
          Sign out everywhere
        </button>
      </div>
      <div className="sfil">
        <div className="seg" role="group" aria-label="Show">
          {(
            [
              ['all', 'All'],
              ['unm', 'Unmanaged'],
              ['new', 'New this week'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={fil === k} onClick={() => setFil(k)}>
              {l}
            </button>
          ))}
        </div>
        <input
          className="inp"
          placeholder="Search people or places"
          style={{ maxWidth: 260, height: 34 }}
          aria-label="Search sessions"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="card" ref={list}>
        {loading ? (
          [0, 1, 2, 3].map((i) => (
            <div key={i} className="srow">
              <span className="who">
                <span className="av sk" />
                <span className="sk" style={{ height: 12, width: 120 }} />
              </span>
              <span className="sk" style={{ height: 12, width: 150 }} />
              <span className="sk c3" style={{ height: 12, width: 90 }} />
              <span className="c4" />
              <span />
            </div>
          ))
        ) : (
          <>
            <div className="srow hd">
              <span>Person</span>
              <span>Device</span>
              <span className="c3">Place</span>
              <span className="c4">Last active</span>
              <span />
            </div>
            {rows.length ? (
              rows.map((s) => {
                const out = gone.has(s.i)
                return (
                  <div key={s.i} className={cx('srow', out && 'gone')}>
                    <span className="who">
                      <Avatar name={s.n} />
                      <span>
                        <b style={{ fontWeight: 500 }}>{(s.you ?? s.n === 'Akashdeep') ? 'You' : s.n}</b>
                        <small>Signed in {s.since}</small>
                      </span>
                    </span>
                    <span className="dev c2">
                      <span className="di">{DEVICE[s.k]}</span>
                      <span>
                        <span>{s.d}</span>
                        <small>
                          {s.sub ?? (s.man ? 'Managed' : 'Not managed')}
                          {s.flag && (
                            <>
                              {' · '}
                              <span style={{ color: 'var(--warn)' }}>{s.flag}</span>
                            </>
                          )}
                        </small>
                      </span>
                    </span>
                    <span className="c3">{s.loc}</span>
                    <span className="c4 muted">{out ? 'Signed out' : s.last}</span>
                    <span className="act">
                      {s.me ? (
                        <span className="tag">This device</span>
                      ) : out ? null : (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => {
                            setGone((g) => new Set(g).add(s.i))
                            let cancel = () => {}
                            if (live && s.sid) {
                              const sid = s.sid
                              let done = false
                              const go = () => {
                                if (done) return
                                done = true
                                clearTimeout(t)
                                pending.current.delete(s.i)
                                secApi.signOut(live.ws, sid).catch((e) => toast(errText(e)))
                              }
                              const t = setTimeout(go, 5000)
                              pending.current.set(s.i, go)
                              cancel = () => {
                                done = true
                                clearTimeout(t)
                                pending.current.delete(s.i)
                              }
                            }
                            toast(`${s.n} is signed out of ${s.d.split(' · ')[0]}.`, () => {
                              cancel()
                              setGone((g) => {
                                const n = new Set(g)
                                n.delete(s.i)
                                return n
                              })
                            })
                          }}
                        >
                          Sign out
                        </button>
                      )}
                    </span>
                  </div>
                )
              })
            ) : (
              <div className="empty">No sessions match.</div>
            )}
            <div className="cfoot">
              <small>
                {rows.length} of {live ? SESSIONS.length : 64} shown
              </small>
              <button type="button" className="btn sm ghost" onClick={() => toast(live ? `All ${SESSIONS.length} sessions are showing` : 'All 64 sessions would load here')}>
                Show all {live ? SESSIONS.length : 64}
              </button>
            </div>
          </>
        )}
      </div>
      <div className="card mt" style={{ marginTop: 12 }}>
        <div className="row">
          <div className="rl">
            <b>Only managed devices</b>
            {live ? (
              <small>Needs single sign-on to tell us which devices your company manages.</small>
            ) : (
              <small>
                Checked through Okta's device trust.{' '}
                <span
                  role="button"
                  tabIndex={0}
                  className="unm"
                  onClick={() => {
                    setFil('unm')
                    list.current?.scrollIntoView({
                      block: 'center',
                      behavior: scroller ? 'smooth' : 'auto',
                    })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.currentTarget.click()
                    }
                  }}
                >
                  8 sessions
                </span>{' '}
                today are on devices your company doesn't manage.
              </small>
            )}
          </div>
          <div className="rc">
            <Switch
              checked={managed}
              label="Only managed devices"
              onChange={(on) => {
                if (live) {
                  // Refused until single sign-on tells us which devices are managed.
                  secApi.setDevices(live.ws, { managedOnly: on }).then(
                    () => {
                      setManaged(on)
                      toast(on ? 'Sessions on unmanaged devices will be signed out at their next request.' : 'Any device can sign in again.')
                    },
                    (e) => toast(errText(e)),
                  )
                  return
                }
                setManaged(on)
                toast(on ? '8 sessions on unmanaged devices will be signed out at their next request.' : 'Any device can sign in again.')
              }}
            />
          </div>
        </div>
        {RULES.map(([b, s, t], i) => (
          <div key={b} className="row">
            <div className="rl">
              <b>{b}</b>
              <small>{s}</small>
            </div>
            <div className="rc">
              <Switch
                checked={rules[i]!}
                label={b}
                onChange={(on) => {
                  const done = () => {
                    setRules((r) => r.map((x, j) => (j === i ? on : x)))
                    toast(t + (on ? ' on' : ' off'))
                  }
                  if (!live) return done()
                  const key = (['viewOnlyUnmanaged', 'newDeviceEmail', 'phoneLock'] as const)[i]!
                  secApi.setDevices(live.ws, { [key]: on }).then(done, (e) => toast(errText(e)))
                }}
              />
            </div>
          </div>
        ))}
      </div>

      <Dialog
        open={outOpen}
        onClose={() => setOutOpen(false)}
        noValidate
        title="Sign out everywhere?"
        sub="Use this when a laptop goes missing or you suspect a leak. Running tasks keep going; people just sign in again."
        left="Logged, and admins are alerted."
        actions={
          <>
            <button type="submit" className="btn" value="cancel" formNoValidate>
              Cancel
            </button>
            <button type="submit" className="btn redfill" value="go">
              Sign everyone out
            </button>
          </>
        }
        onSubmit={(v, e) => {
          if (v !== 'go') return
          const els = e.currentTarget.elements
          const value = (els.namedItem('oType') as HTMLInputElement | null)?.value ?? typed
          if (value.trim().toLowerCase() !== 'sign out') {
            setBad(true)
            return false
          }
          signOutAll((els.namedItem('who') as RadioNodeList).value === 'all')
        }}
      >
        <div className="radios">
          <label className="radio">
            <input type="radio" name="who" value="others" defaultChecked />
            <span>
              <b>Everyone except me</b>
              <small>{live ? `${SESSIONS.filter((s) => !s.me).length} sessions` : '63 sessions on 51 devices'}</small>
            </span>
          </label>
          <label className="radio">
            <input type="radio" name="who" value="all" />
            <span>
              <b>Everyone, including me</b>
              <small>You'll sign in again straight after.</small>
            </span>
          </label>
        </div>
        <div className="fld">
          <label htmlFor="oType">
            Type <b className="mono">sign out</b> to confirm
          </label>
          <input
            className={cx('inp mono', bad && 'bad')}
            id="oType"
            name="oType"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.form?.querySelector<HTMLButtonElement>('button[value=go]')?.click()
              }
            }}
          />
          {bad && <span className="err">Type the two words exactly.</span>}
        </div>
      </Dialog>
    </section>
  )
}
