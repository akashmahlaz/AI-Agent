// 2. Out of workspace hours: the pool ran out and the task paused mid-run.
// Owners can allow extra hours with a cap and resume everything at once.
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Badge, BusyLabel, Composer, cx, Dock, Icon, Kept, Lnk, route, s, Section, Spin, StateCard, Status, team, Thread, Tool, TopBar, Turn, You,
  useTimers, type StateProps,
} from './parts'
import { POOL_GROUPS, RESUMED } from './states.data'

const money = (n: number) => n.toLocaleString('en-US')

export function HoursState({ onMenu }: StateProps) {
  const { later, every } = useTimers()
  const [cap, setCap] = useState(200)
  const [busy, setBusy] = useState(false)
  const [on, setOn] = useState<number | null>(null)
  const [run, setRun] = useState(18)
  const scroller = useRef<HTMLDivElement>(null)
  const key = useRef<HTMLDivElement>(null)
  // The design opens this thread scrolled to its end as it was before the
  // pool's legend was drawn, so the card's top stays in view. Same here.
  useLayoutEffect(() => {
    const sc = scroller.current
    if (sc && key.current) sc.scrollTop = sc.scrollHeight - sc.clientHeight - key.current.getBoundingClientRect().height - 2
  }, [])

  const allow = () => {
    setBusy(true)
    later(() => {
      setOn(cap)
      every(() => setRun((n) => (n < 50 ? n + 1 : n)), 700)
    }, 1300)
  }

  const live = on !== null
  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Fix the flaky login test"
        repo="kirana-app"
        branch="lc/login-flake"
        status={live ? <Status>Working</Status> : <Status tone="warn">Paused · out of hours</Status>}
        team={live ? team('', '', 'busy', '') : team('off', 'off', 'off', 'off')}
      />
      <Thread scroller={scroller}>
        <You>The login test fails about one run in ten on CI. Find out why and fix it properly, no retries.</You>
        <Turn a="p">
          <p>
            It fails when the session cookie is set after the redirect starts. The test waits a fixed 500 ms instead of waiting for the cookie. Plan:
            wait on the real signal, then prove it by running the test 50 times.
          </p>
        </Turn>
        <Turn a="t">
          <Tool
            icon={<Spin still={!live} />}
            name={
              <>
                Running <b>login.spec.ts</b> 50 times
              </>
            }
            dur={`run ${run} of 50`}
          />
        </Turn>

        <StateCard
          ok={live}
          badge={live ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="warn" icon={<Icon n="clock" />} />}
          title={live ? `Extra hours are on, up to ${on} this month` : 'Kirana Labs has used all 12,000 workspace hours for December'}
          cause={
            live
              ? `The cap is $${money(on * 0.25)}. You'll get an email at 80%. All 6 paused tasks are running again, starting where they stopped.`
              : "Each member's 250 hours go into one pool for the workspace. The pool ran out at 14:20, so this task paused in the middle of run 18."
          }
          foot={
            live ? (
              <>
                <small>Change the cap any time in company billing.</small>
                <Link className={s.btn} to={route('/admin/billing')}>
                  Open company billing
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={busy} onClick={allow}>
                  <BusyLabel busy={busy} busyText="Turning on extra hours">
                    Allow extra hours and resume
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <small style={{ margin: 0 }}>Or wait: the pool refills on 1 January, in 7 days.</small>
              </>
            )
          }
        >
          {live ? (
            <ul className={cx(s.aff, s.bx)}>
              {RESUMED.map((n) => (
                <li key={n} className={s.appear}>
                  <Spin />
                  <span>{n}</span>
                  <small>resumed</small>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div>
                <div className={s.pool} aria-label="Hours used by group">
                  {POOL_GROUPS.map(([name, h, c]) => (
                    <i key={name} style={{ flex: h, background: c }} title={`${name}: ${money(h)} hours`} />
                  ))}
                </div>
                <div className={s.pkey} ref={key}>
                  {POOL_GROUPS.map(([name, h, c]) => (
                    <span key={name}>
                      <b style={{ background: c }} />
                      {name} <em>{money(h)}</em>
                    </span>
                  ))}
                </div>
              </div>
              <div className={cx(s.bx, s.cap)}>
                <label htmlFor="capR">Allow extra hours this month</label>
                <output>{cap} hours</output>
                <input type="range" id="capR" min={50} max={1000} step={50} value={cap} onChange={(e) => setCap(+e.target.value)} />
                <small>
                  At $0.25 an hour that is <b>at most ${money(cap * 0.25)}</b> on the next invoice. You only pay for hours used.
                </small>
              </div>
              <Kept>Paused, not lost. The sandbox is saved as it was. 3 paused tasks resume from the same line once hours are available.</Kept>
            </>
          )}
        </StateCard>
        <p style={{ fontSize: '12.5px', color: 'var(--faint)', textAlign: 'center' }}>
          Members see <b style={{ fontWeight: 500, color: 'var(--soft)' }}>Ask an admin for hours</b> here instead. Owners and admins can set caps in{' '}
          <Lnk to={route('/admin/billing')}>company billing</Lnk>.
        </p>
      </Thread>
      <Dock>
        <Composer repo="kirana-app" branch="lc/login-flake" />
      </Dock>
    </Section>
  )
}
