// 5. Rate limited: four agents reached the provider's per-minute limit and
// take turns. A ring counts down the 24 seconds, then the work resumes by
// itself.
import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from '@/app/ui-kit/cx'
import {
  AgentTag, Badge, Composer, cx, Dock, Icon, s, Section, Spin, StateCard, Status, team, Thread, Tool, ToolButton, ToolIcon, TopBar, Turn, You,
  useScrollEnd, useTimers, type StateProps,
} from './parts'

const TOTAL = 24
const C = 175.9

export function RateState({ onMenu, toast }: StateProps) {
  const { later, every } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [left, setLeft] = useState(TOTAL)
  const [two, setTwo] = useState(false)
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
        team={done ? team('', 'busy', 'busy', '') : team('', 'off', 'off', 'off')}
      />
      <Thread scroller={scroller}>
        <You>
          Write tests for the checkout flow: address, payment, coupon and the order summary. Aim for the cases that broke in production this year.
        </You>
        <Turn a="p">
          <p>I found 7 checkout incidents this year in the commit history. Each agent takes a part, so four are writing in parallel.</p>
        </Turn>
        <Turn a="c">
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
          <Turn a="t" appear>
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
          cause="Your key allows 50 requests a minute. Four agents working at once reached it at 11:32, so they're taking turns until the minute resets."
          foot={
            <>
              <small>Happens often? Fewer agents at once means fewer pauses.</small>
              {two ? (
                <span className={cx(s.tagx, s.ok)}>
                  <Icon n="check" />2 agents at a time on this task
                </span>
              ) : (
                <button
                  type="button"
                  className={cx(s.btn, s.sm)}
                  onClick={() => {
                    setTwo(true)
                    toast('This task now runs 2 agents at a time')
                  }}
                >
                  Use 2 agents at a time
                </button>
              )}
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
              <b style={{ fontWeight: 500 }}>{done ? 'Resumed. All four agents are back to work.' : 'Nothing to do. It continues by itself.'}</b>
              <div className={s.qline}>
                {done ? (
                  'Pausing took 24 seconds. No work was repeated.'
                ) : (
                  <>
                    Next in line <AgentTag a="c" />
                    <AgentTag a="t" />
                    <AgentTag a="r" />
                  </>
                )}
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
