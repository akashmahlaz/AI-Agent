// 6. Offline: this window lost its connection, but the cloud sandbox keeps
// working. A message typed meanwhile waits in a queue. Reconnecting catches
// up on what happened and sends the queued message.
import { useEffect, useRef, useState } from 'react'
import {
  BusyLabel, Code, Composer, cx, Dock, Icon, s, Section, Spin, Status, team, Thread, ToolButton, ToolIcon, TopBar, Turn, You, useScrollEnd, useTimers,
  type StateProps,
} from './parts'

const QUEUED = 'Also add a loading state to the Pay button.'

export function OfflineState({ onMenu }: StateProps) {
  const { later, every } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [secs, setSecs] = useState(14 * 60 + 12)
  const [busy, setBusy] = useState(false)
  const [online, setOnline] = useState(false)
  const [caught, setCaught] = useState(false)
  const [bannerGone, setBannerGone] = useState(false)

  useEffect(() => {
    const t = every(() => setSecs((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [every])

  const reconnect = () => {
    setBusy(true)
    later(() => {
      setOnline(true)
      later(() => {
        setCaught(true)
        scrollEnd()
        later(() => setBannerGone(true), 3500)
      }, 500)
    }, 1400)
  }

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Add UPI payments at checkout"
        repo="kirana-app"
        branch="lc/upi-checkout"
        status={<Status>{online ? 'Working 15m' : 'Last update 11:48'}</Status>}
        team={team('', 'busy', 'busy', '')}
      />
      <div className={cx(s.banner, online && s.ok, bannerGone && s.hidden)}>
        <Icon n={online ? 'wifi' : 'wifioff'} />
        {online ? (
          <span>
            <b>Back online.</b> Caught up on 3 minutes of work across 6 tasks.
          </span>
        ) : (
          <span>
            <b>You're offline.</b> <span>Your 6 running tasks keep going in the cloud. This window catches up when you're back.</span>
          </span>
        )}
        <span className={s.sp} />
        {!online && (
          <button type="button" className={cx(s.btn, s.sm)} disabled={busy} onClick={reconnect}>
            <BusyLabel busy={busy} busyText="Reconnecting">
              Reconnect now
            </BusyLabel>
          </button>
        )}
      </div>
      <Thread scroller={scroller}>
        <You>Also show the UPI reference on the order success page.</You>
        <Turn a="c">
          <ToolButton
            icon={<ToolIcon n="edit" />}
            name={
              <>
                Editing <b>src/order/Success.tsx</b>
              </>
            }
            dur="11:48"
          />
        </Turn>
        <div className={cx(s.bx, s.relay)}>
          <div className={s.dev}>
            <span className={s.ic}>
              <Icon n="laptop" />
            </span>
            This window<small>{online ? 'online' : 'offline'}</small>
          </div>
          <div className={cx(s.dots, online && s.live)}>
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className={s.dev}>
            <span className={s.ic}>
              <Icon n="cloud" />
              <Spin />
            </span>
            Cloud sandbox<small>working {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</small>
          </div>
        </div>
        {caught && (
          <>
            <div className={cx(s.catch, s.appear)}>
              <b>While you were away</b>
              <ul>
                <li>
                  <Icon n="check" style={{ color: 'var(--add)' }} />
                  Coder edited <Code>Success.tsx</Code> and <Code>api/orders/get.ts</Code>
                </li>
                <li>
                  <Icon n="check" style={{ color: 'var(--add)' }} />
                  Tester ran 212 tests, all passed
                </li>
                <li>
                  <Icon n="check" style={{ color: 'var(--add)' }} />
                  Reviewer left 1 note on the UPI reference format
                </li>
              </ul>
            </div>
            <You className={s.appear}>{QUEUED}</You>
            <Turn a="c" appear>
              <span className={cx(s.think, s.shimmer)}>Thinking…</span>
            </Turn>
          </>
        )}
      </Thread>
      <Dock>
        <div className={s.queued}>
          {!caught && (
            <div>
              <div className={s.u}>{QUEUED}</div>
              <div className={s.q}>
                <Icon n="clock" />
                Queued. Sends when you're back online.
              </div>
            </div>
          )}
        </div>
        <Composer repo="kirana-app" branch="lc/upi-checkout" />
      </Dock>
    </Section>
  )
}
