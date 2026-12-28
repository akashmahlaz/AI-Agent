// 5. Rate limited: the task reached the provider's per-minute limit. A ring
// counts down the 24 seconds, then the work resumes by
// itself.
import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import {
  Badge, Composer, cx, Dock, Icon, Lnk, s, Section, Spin, StateCard, Status, Thread, Tool, ToolButton, ToolIcon, TopBar, Turn, You,
  useScrollEnd, useTimers, type StateProps,
} from './parts'

const TOTAL = 24
const C = 175.9

export function RateState({ onMenu }: StateProps) {
  const { later, every } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [left, setLeft] = useState(TOTAL)
  const done = left <= 0

  useEffect(() => {
    const iv = every(() => setLeft((x) => Math.max(x - 1, 0)), reducedMotion() ? 60 : 1000)
    return () => clearInterval(iv)
  }, [every])
  useEffect(() => {
    if (done) scrollEnd()
  }, [done, scrollEnd])

  const clock = '0:' + String(left).padStart(2, '0')
  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Write tests for checkout"
        repo="kirana-app"
        branch="lc/checkout-tests"
        status={<Status>{done ? 'Working 7m' : `Waiting ${clock}`}</Status>}
      />
      <Thread scroller={scroller}>
        <You>
          Write tests for the checkout flow: address, payment, coupon and the order summary. Aim for the cases that broke in production this year.
        </You>
        <Turn>
          <p>I found 7 checkout incidents this year in the commit history. I’ll cover each one, starting with coupons.</p>
        </Turn>
        <Turn>
          <ToolButton
            icon={<ToolIcon n="edit" />}
            name={
              <>
                Wrote <b>coupon.test.ts</b> and 2 more
              </>
            }
            dur="1m 4s"
          />
        </Turn>
        {done && (
          <Turn appear>
            <Tool
              icon={<Spin />}
              name={
                <>
                  Writing <b>summary.test.ts</b>
                </>
              }
              dur="now"
            />
          </Turn>
        )}
        <StateCard
          badge={<Badge tone="grey" icon={<Icon n="clock" />} />}
          title={done ? 'The rate limit reset' : "Pausing for your provider's rate limit"}
          cause="Your key allows 50 requests a minute. This task reached it at 11:32, so it waits until the minute resets."
          foot={
            <>
              <small>Happens often? A key with a higher limit means fewer pauses.</small>
              <Lnk to="/settings" search={{ section: 'providers' }}>
                Change keys
              </Lnk>
            </>
          }
        >
          <div className={s.waitrow}>
            {done ? (
              <Badge tone="ok" icon={<Icon n="play" />} style={{ width: 64, height: 64, borderRadius: '50%' }} />
            ) : (
              <div className={s.ring} aria-live="polite">
                <svg width="64" height="64">
                  <circle className={s.t} cx="32" cy="32" r="28" />
                  <circle className={s.v} cx="32" cy="32" r="28" strokeDasharray="175.9" style={{ strokeDashoffset: C * (1 - left / TOTAL) }} />
                </svg>
                <span>{clock}</span>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <b style={{ fontWeight: 500 }}>{done ? 'Resumed. Back to work.' : 'Nothing to do. It continues by itself.'}</b>
              <div className={s.qline}>
                {done ? 'Pausing took 24 seconds. No work was repeated.' : 'The next request goes out when the minute resets.'}
              </div>
            </div>
          </div>
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="kirana-app" branch="lc/checkout-tests" />
      </Dock>
    </Section>
  )
}
