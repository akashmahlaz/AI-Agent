// 2. Out of credits: the month's credits ran out and the task paused mid-run.
// An owner adds some and everything goes on at once.
import { useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Badge, BusyLabel, Composer, cx, Dock, Icon, Kept, Lnk, route, s, Section, Spin, StateCard, Status, Thread, Tool, TopBar, Turn, You,
  useTimers, type StateProps,
} from './parts'
import { PER_DOLLAR } from '@/lib/plans'
import { POOL_GROUPS, RESUMED } from './states.data'

const money = (n: number) => n.toLocaleString('en-US')

export function CreditsState({ onMenu }: StateProps) {
  const { later, every } = useTimers()
  const [usd, setUsd] = useState(25)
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
      setOn(usd * PER_DOLLAR)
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
        status={live ? <Status>Working</Status> : <Status tone="warn">Waiting for credits</Status>}
      />
      <Thread scroller={scroller}>
        <You>The login test fails about one run in ten on CI. Find out why and fix it properly, no retries.</You>
        <Turn>
          <p>
            It fails when the session cookie is set after the redirect starts. The test waits a fixed 500 ms instead of waiting for the cookie. Plan:
            wait on the real signal, then prove it by running the test 50 times.
          </p>
        </Turn>
        <Turn>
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
          title={live ? `${money(on)} credits added` : 'Kirana Labs has used its 120,000 credits for December'}
          cause={
            live
              ? 'All 6 waiting tasks are running again, starting where they stopped. What you don’t use stays for 12 months.'
              : 'Every member’s 2,500 credits are shared by the workspace. They ran out at 14:20, so this task paused in the middle of run 18.'
          }
          foot={
            live ? (
              <>
                <small>Budgets for each group are in company billing.</small>
                <Link className={s.btn} to={route('/admin/billing')}>
                  Open company billing
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={busy} onClick={allow}>
                  <BusyLabel busy={busy} busyText="Adding credits">
                    Add credits and go on
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <small style={{ margin: 0 }}>Or wait: new credits come on 1 January, in 7 days.</small>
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
                <div className={s.pool} aria-label="Credits used by group">
                  {POOL_GROUPS.map(([name, h, c]) => (
                    <i key={name} style={{ flex: h, background: c }} title={`${name}: ${money(h)} credits`} />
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
                <label htmlFor="capR">Add credits</label>
                <output>{money(usd * PER_DOLLAR)} credits</output>
                <input type="range" id="capR" min={5} max={100} step={5} value={usd} onChange={(e) => setUsd(+e.target.value)} />
                <small>
                  <b>${usd}</b>, paid now with PayPal. Nothing is charged later.
                </small>
              </div>
              <Kept>Paused, not lost. The sandbox is saved as it was. The waiting tasks go on from the same line once there are credits.</Kept>
            </>
          )}
        </StateCard>
        <p style={{ fontSize: '12.5px', color: 'var(--faint)', textAlign: 'center' }}>
          Members see <b style={{ fontWeight: 500, color: 'var(--soft)' }}>Ask an admin for credits</b> here instead. Owners and admins can set budgets in{' '}
          <Lnk to={route('/admin/billing')}>company billing</Lnk>.
        </p>
      </Thread>
      <Dock>
        <Composer repo="kirana-app" branch="lc/login-flake" />
      </Dock>
    </Section>
  )
}
