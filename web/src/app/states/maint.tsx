// 9. Scheduled maintenance: a countdown, a timeline of tonight with the
// 30-minute window, and what happens to each running task.
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { cx, Icon, route, s, Section, Spin, TopBar, useTimers, type StateProps } from './parts'

const START = 29 * 60 + 41

export function MaintState({ onMenu, toast }: StateProps) {
  const { every } = useTimers()
  const [left, setLeft] = useState(START)
  const [ticked, setTicked] = useState(false)

  useEffect(() => {
    const t = every(() => {
      setTicked(true)
      setLeft((x) => x - 1)
    }, 1000)
    return () => clearInterval(t)
  }, [every])

  const m = Math.floor(left / 60), sec = left % 60
  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Scheduled maintenance"
        repo="Tonight, 02:00 to 02:30 IST"
        right={
          <Link className={cx(s.btn, s.sm)} to={route('/status')}>
            Status page
          </Link>
        }
      />
      <div className={s.center}>
        <div className={s.cin}>
          <span className={s.count}>
            <Icon n="clock" />
            <span>
              Starts in {m}:{String(sec).padStart(2, '0')}
            </span>
          </span>
          <h1>We're upgrading the sandboxes tonight</h1>
          <p className={s.lead}>
            From 02:00 to 02:30 IST, cloud sandboxes move to faster storage. Running tasks pause on their own and pick up again afterwards. You don't
            need to do anything.
          </p>
          <div className={s.tl}>
            <div className={s.tlbar}>
              <div className={s.win} style={{ left: '50%', width: '12.5%' }}>
                <span>30 min</span>
              </div>
              {/* Before the first tick the design draws "now" at 37.6%. */}
              <div className={s.now} style={{ left: ticked ? `${50 - (left / 60 / 240) * 100}%` : '37.6%' }} />
            </div>
            <div className={s.tlax}>
              <span>00:00</span>
              <span>01:00</span>
              <span>02:00</span>
              <span>03:00</span>
              <span>04:00</span>
            </div>
          </div>
          <div className={cx(s.mlist, s.bx)}>
            <ul>
              <li>
                <Spin />
                <span>
                  Upgrade to React 19<small>dukaan-web · likely done before 02:00</small>
                </span>
                <span className={s.r}>no pause</span>
              </li>
              <li>
                <Spin />
                <span>
                  Speed up the deploy pipeline<small>ride-share-server</small>
                </span>
                <span className={s.r}>
                  pauses 02:00
                  <br />
                  resumes 02:30
                </span>
              </li>
              <li>
                <Icon n="clock" style={{ color: 'var(--faint)' }} />
                <span>
                  Nightly dependency check<small>automation · all repositories</small>
                </span>
                <span className={s.r}>moved to 02:45</span>
              </li>
            </ul>
          </div>
          <div className={s.acts}>
            <Link className={cx(s.btn, s.pri)} to={route('/status')}>
              Follow it on the status page
            </Link>
            <label style={{ display: 'inline-flex', gap: 10, alignItems: 'center', fontSize: '13.5px', color: 'var(--soft)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                className={s.sw}
                onChange={(e) => toast(e.target.checked ? "We'll email akashdeep@kirana.example at 02:30" : 'No email for this one')}
              />
              Email me when it's done
            </label>
          </div>
        </div>
      </div>
    </Section>
  )
}
