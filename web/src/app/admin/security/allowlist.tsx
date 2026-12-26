// "Where people may sign in from": the address allowlist. It refuses any
// change that would lock you out (your own address must stay allowed), and
// shakes the row that would have done it.
import { DESIGN_TOOLS } from '@/app/ui-kit/preview'
import { Link } from '@tanstack/react-router'
import { useRef, useState, type FormEvent } from 'react'
import { Switch } from '@/app/ui-kit/controls'
import { cx } from '@/app/ui-kit/cx'
import { route } from '@/app/org/routes'
import { errText } from '@/app/org/api'
import { secApi, toRange, useLive } from './security.api'
import { MYIP as SAMPLE_IP, inRange, okCidr, seedIps, type IpRange } from './security.data'

export function Allowlist({ loading, fresh, toast }: { loading: boolean; fresh: boolean; toast: (msg: string, undo?: () => void) => void }) {
  const live = useLive()
  const al = live?.data.allowlist
  const MYIP = live ? (al?.yourIp ?? 'an address we can’t see') : SAMPLE_IP
  // Live ranges keep their server ids by range.
  const ids = useRef(new Map((al?.ranges ?? []).map((r) => [r.cidr, r.id])))
  const [ips, setIps] = useState<IpRange[]>(() => (al ? al.ranges.map(toRange) : fresh || !DESIGN_TOOLS ? [] : seedIps()))
  const [on, setOn] = useState(al ? al.enabled : !fresh)
  const [bad, setBad] = useState(false)
  const addr = useRef<HTMLInputElement>(null)
  const rows = useRef<Record<string, HTMLDivElement | null>>({})
  const mine = ips.find((r) => inRange(MYIP, r[0]))

  const toggle = (want: boolean) => {
    if (want && ips.length && !ips.some((x) => inRange(MYIP, x[0]))) return toast(`Add your own address, ${MYIP}, before you turn this on, or you’d lock yourself out.`)
    if (want && !ips.length) {
      toast('Add at least one address first.')
      addr.current?.focus()
      return
    }
    if (live) {
      // The server checks the same thing (your address stays allowed) before it saves.
      secApi.setAllowlist(live.ws, want).then(
        () => {
          setOn(want)
          toast(want ? 'Only listed addresses can sign in now. People elsewhere are signed out at their next request.' : 'Anyone with an account can sign in from anywhere.')
        },
        (e) => toast(errText(e)),
      )
      return
    }
    setOn(want)
    toast(want ? 'Only listed addresses can sign in now. People elsewhere are signed out at their next request.' : 'Anyone with an account can sign in from anywhere.')
  }

  const remove = (i: number) => {
    const r = ips[i]!
    const rest = ips.filter((_, j) => j !== i)
    if (on && inRange(MYIP, r[0]) && !rest.some((x) => inRange(MYIP, x[0]))) {
      toast(`That would lock you out: ${MYIP} is only allowed by ${r[1]}. Add another range for it first.`)
      rows.current[r[0]]?.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], {
        duration: 300,
      })
      return
    }
    const back = () =>
      setIps((l) => {
        const n = [...l]
        n.splice(i, 0, r)
        return n
      })
    if (live) {
      const id = ids.current.get(r[0])
      if (!id) return
      secApi.removeRange(live.ws, id).then(
        () => {
          setIps(rest)
          // Undo adds it back on the server.
          toast('Removed ' + r[1], () =>
            secApi.addRange(live.ws, r[0], r[1]).then(
              (x) => {
                ids.current.set(x.cidr, x.id)
                back()
              },
              (e) => toast(errText(e)),
            ),
          )
        },
        (e) => toast(errText(e)),
      )
      return
    }
    setIps(rest)
    toast('Removed ' + r[1], back)
  }

  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const els = e.currentTarget.elements
    const v = (els.namedItem('ipN') as HTMLInputElement).value.trim()
    const l = (els.namedItem('ipL') as HTMLInputElement).value.trim() || 'Unnamed range'
    if (!okCidr(v)) return setBad(true)
    setBad(false)
    if (live) {
      const form = e.currentTarget
      secApi.addRange(live.ws, v, l).then(
        (x) => {
          ids.current.set(x.cidr, x.id)
          setIps((list) => [...list, [x.cidr, x.label || l, 'You, today', 0]])
          form.reset()
          toast('Added ' + v + '. It works from the next sign-in.')
        },
        (err) => toast(errText(err)),
      )
      return
    }
    setIps((list) => [...list, [v.includes('/') ? v : v + '/32', l, 'Akashdeep, today', 0]])
    e.currentTarget.reset()
    toast('Added ' + v + '. It works from the next sign-in.')
  }

  return (
    <section className="sec" id="allow" aria-labelledby="hAllow" style={{ marginTop: 40 }}>
      <div className="shead">
        <div className="tx">
          <h2 id="hAllow">Where people may sign in from</h2>
          <p>
            Only addresses on this list can sign in to {live?.data.workspace ?? (DESIGN_TOOLS ? 'Kirana Labs' : 'the workspace')}. The break-glass owner account on{' '}
            <Link to={route('/admin/sso')} style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
              Single sign-on
            </Link>{' '}
            still works from anywhere, so a wrong list never locks the company out for good.
          </p>
        </div>
        <div className="rc" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <label htmlFor="ipOn" style={{ fontSize: 13, color: 'var(--soft)' }}>
            {on ? 'On' : 'Off'}
          </label>
          <Switch id="ipOn" checked={on} onChange={toggle} label="Address list" />
        </div>
      </div>
      <div className="card" style={loading || on ? undefined : { opacity: 0.55 }}>
        {loading ? (
          [0, 1, 2].map((i) => (
            <div key={i} className="ip">
              <span className="sk" style={{ height: 14, width: 140 }} />
              <span className="sk" style={{ height: 12, width: 120 }} />
              <span />
              <span />
            </div>
          ))
        ) : (
          <>
            <div className="myip">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <circle cx="8" cy="8" r="5.5" />
                <path d="M2.5 8h11M8 2.5c1.6 1.6 2.4 3.4 2.4 5.5S9.6 11.9 8 13.5C6.4 11.9 5.6 10.1 5.6 8S6.4 4.1 8 2.5z" />
              </svg>
              <span>
                You're signed in from{' '}
                <b className="mono" style={{ fontWeight: 500 }}>
                  {MYIP}
                </b>
              </span>
              <span className="sp" />
              {!on ? (
                <span className="tag">List is off: any address can sign in</span>
              ) : mine ? (
                <span className="tag ok">
                  <i />
                  Allowed by {mine[1]}
                </span>
              ) : (
                <span className="tag red">
                  <i />
                  Not on the list
                </span>
              )}
            </div>
            {ips.length ? (
              ips.map((r, i) => (
                <div
                  key={r[0]}
                  ref={(el) => {
                    rows.current[r[0]] = el
                  }}
                  className={cx('ip', inRange(MYIP, r[0]) && 'me')}
                >
                  <span>
                    <code>{r[0]}</code>
                    <small>{r[0].includes('/') ? 2 ** (32 - +r[0].split('/')[1]!) + ' addresses' : '1 address'}</small>
                  </span>
                  <span className="c2">
                    <span style={{ fontSize: 13.5 }}>{r[1]}</span>
                    <small>{r[2]}</small>
                  </span>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    {r[3]} sign-ins this week
                  </span>
                  <button type="button" className="iconbtn" aria-label={`Remove ${r[0]}`} onClick={() => remove(i)}>
                    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />
                    </svg>
                  </button>
                </div>
              ))
            ) : (
              <div className="empty">No addresses yet. While the list is empty, anyone with an account can sign in from anywhere.</div>
            )}
            <form className="ipadd" noValidate onSubmit={add}>
              <div className="fld">
                <input ref={addr} className={cx('inp mono', bad && 'bad')} name="ipN" placeholder="e.g. 203.0.113.0/24" aria-label="Address or range" />
                {bad && <span className="err">Use an address like 203.0.113.7 or a range like 203.0.113.0/24.</span>}
              </div>
              <input className="inp" name="ipL" placeholder="Label, e.g. Pune office" aria-label="Label" />
              <button className="btn" type="submit">
                Add
              </button>
            </form>
            <div className="cfoot">
              <small>
                {al
                  ? al.blockedThisWeek
                    ? `${al.blockedThisWeek} sign-ins blocked this week, from ${al.blockedAddresses} address${al.blockedAddresses === 1 ? '' : 'es'}.`
                    : 'Nothing blocked yet.'
                  : fresh
                    ? 'Nothing blocked yet.'
                    : '17 sign-ins blocked this week, from 9 addresses. Most were people on home Wi-Fi without the VPN.'}
              </small>
              <Link className="btn sm ghost" to={route('/admin/audit')}>
                See them
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
