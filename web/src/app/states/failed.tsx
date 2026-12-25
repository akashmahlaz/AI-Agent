// 1. A run that failed: the Tester stopped at the test step. The card shows
// the checkpoint rail and offers a retry from checkpoint 3 with the fix, or
// as is (which fails the same way and says so).
import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Badge, BusyLabel, Code, Composer, cx, DiffCard, Dock, HINT, Icon, Kept, Lnk, Plan, s, Section, Spin, StateCard, Status, team, Thread, Tool, ToolIcon,
  route, TopBar, Turn, You, useScrollEnd, useTimers, type StateProps,
} from './parts'

type Run = { fix: boolean; done: boolean; secs: number }
type Phase = 'stopped' | 'running' | 'again' | 'fixed'

export function FailedState({ onMenu }: StateProps) {
  const { later, every } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [phase, setPhase] = useState<Phase>('stopped')
  const [busy, setBusy] = useState<false | 'fix' | 'plain'>(false)
  const [runs, setRuns] = useState<Run[]>([])

  const run = (fix: boolean) => {
    setBusy(fix ? 'fix' : 'plain')
    setPhase('running')
    setRuns((r) => [...r, { fix, done: false, secs: 0 }])
    scrollEnd()
    const tick = every(() => setRuns((r) => r.map((x, i) => (i === r.length - 1 ? { ...x, secs: x.secs + 1 } : x))), 1000)
    later(
      () => {
        clearInterval(tick)
        setRuns((r) => r.map((x, i) => (i === r.length - 1 ? { ...x, done: true } : x)))
        setBusy(false)
        setPhase(fix ? 'fixed' : 'again')
        scrollEnd()
      },
      fix ? 2800 : 2200,
    )
  }

  const fixed = phase === 'fixed'
  const running = phase === 'running'
  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Upgrade to React 19"
        repo="dukaan-web"
        branch="lc/react-19"
        status={fixed ? <Status tone="ok">Ready for review</Status> : <Status tone="warn">Stopped · needs you</Status>}
        team={team('', '', '', fixed ? 'busy' : 'off')}
        review={[640, 512]}
      />
      <Thread scroller={scroller}>
        <You>Upgrade dukaan-web to React 19 and fix whatever breaks. Keep the bundle size about the same.</You>
        <Turn a="p">
          <Plan
            items={[
              ['ok', 'Bump react, react-dom and their types'],
              ['ok', 'Run the official codemods on 214 files'],
              ['ok', 'Fix type errors from the new ref and context APIs'],
              [fixed ? 'ok' : 'no', 'Run the full test suite and compare bundle size'],
            ]}
          />
        </Turn>
        <Turn a="c">
          <DiffCard
            title="Edited 31 files"
            add={640}
            del={512}
            files={[
              ['src/cart/CartDrawer.tsx', 48, 61],
              ['src/app/providers.tsx', 22, 30],
            ]}
            more="+29 more files"
          />
        </Turn>
        <Turn a="t">
          <Tool
            icon={<ToolIcon n="x" tone="bad" />}
            name={
              <>
                Ran <b>pnpm test</b>, twice
              </>
            }
            dur="1m 12s"
            tail={
              <>
                <span className={s.fail}>✕</span> src/cart/CartDrawer.test.tsx  (3 failed){'\n'}
                <span className={s.fail}>Tests  3 failed</span> · 418 passed
              </>
            }
            full={
              <>
                {'> dukaan-web@3.1.0 test\n> vitest run\n\n '}
                <span className={s.fail}>✕</span>
                {' src/cart/CartDrawer.test.tsx (3)\n   '}
                <span className={s.fail}>✕</span>
                {' opens when an item is added\n     '}
                <mark>TypeError: act is not a function</mark>
                {'\n       at render (node_modules/@testing-library/react/dist/pure.js:94)\n   '}
                <span className={s.fail}>✕</span>
                {' closes on Escape\n   '}
                <span className={s.fail}>✕</span>
                {' keeps focus inside the drawer\n ✓ 52 other test files (418)\n\n Tests  3 failed | 418 passed (421)'}
              </>
            }
          />
          <p>
            The three failures come from the test library, not from our code. <Code>@testing-library/react</Code> 13 calls an API that React 19
            removed. I stopped instead of guessing at a fix.
          </p>
        </Turn>

        <StateCard
          ok={fixed}
          badge={fixed ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="red" icon={<Icon n="alert" />} />}
          title={fixed ? 'Back on track, from where it stopped' : 'The run stopped at the test step'}
          cause={
            fixed ? (
              'The test library is now version 16. All 421 tests pass and the bundle is 0.7 kB smaller. The retry took 47 seconds instead of redoing 21 minutes.'
            ) : phase === 'again' ? (
              "Same result: the same 3 tests fail for the same reason. Retrying without a change won't help this time. Upgrading the test library to version 16 should."
            ) : (
              <>
                3 tests in <Code>CartDrawer</Code> fail because the installed test library is too old for React 19. Version 16 supports it. Everything
                before the test step is finished.
              </>
            )
          }
          foot={
            fixed ? (
              <>
                <small>The Reviewer is checking the final change.</small>
                <Link className={cx(s.btn, s.pri)} to="/review/$id" params={{ id: 'sample' }}>
                  Review changes
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={running} onClick={() => run(true)}>
                  <BusyLabel busy={!!busy} busyText={busy === 'plain' ? 'Retrying as is' : 'Retrying from checkpoint 3'}>
                    <Icon n="refresh" />
                    Retry with test library 16
                  </BusyLabel>
                </button>
                {phase !== 'again' && (
                  <button type="button" className={cx(s.btn, s.ghost)} disabled={running} onClick={() => run(false)}>
                    Retry as is
                  </button>
                )}
                <span className={s.sp} />
                <Lnk to={route('/environments')}>Edit setup commands</Lnk>
              </>
            )
          }
        >
          <div className={s.rail}>
            <span className={cx(s.stp, s.done)}>
              <Icon n="check" />
              Plan
            </span>
            <span className={s.wire} />
            <span className={cx(s.stp, s.done)}>
              <Icon n="check" />
              Upgrade
            </span>
            <span className={s.wire} />
            <span className={cx(s.stp, s.done)}>
              <Icon n="check" />
              Fix types
            </span>
            <span className={cx(s.wire, !running && !fixed && s.br)} />
            {running ? (
              <span className={cx(s.stp, s.run)}>
                <Spin />
                Tests
              </span>
            ) : fixed ? (
              <span className={cx(s.stp, s.ok2)}>
                <Icon n="check" />
                Tests
              </span>
            ) : (
              <span className={cx(s.stp, s.bad)}>
                <Icon n="x" />
                Tests
              </span>
            )}
            <span className={s.cp}>{running ? 'resumed from checkpoint 3' : fixed ? 'all 4 steps done' : 'checkpoint 3 of 4'}</span>
          </div>
          {!fixed && (
            <Kept>
              Saved at checkpoint 3: the plan, 31 edited files and 21 minutes of work. Nothing reached GitHub. A retry starts from here, not from the
              beginning.
            </Kept>
          )}
        </StateCard>
        {runs.map((r, i) => (
          <RetryTurn key={i} run={r} />
        ))}
      </Thread>
      <Dock>
        <Composer repo="dukaan-web" branch="lc/react-19" />
        <p className={s.hint}>{HINT}</p>
      </Dock>
    </Section>
  )
}

/** The Tester's turn for one retry. */
function RetryTurn({ run }: { run: Run }) {
  return (
    <Turn a="t" appear>
      {run.fix && (
        <Tool
          icon={<ToolIcon n="term" />}
          name={
            <>
              Ran <b>pnpm add -D @testing-library/react@16</b>
            </>
          }
          dur="6s"
        />
      )}
      {!run.done ? (
        <Tool
          icon={<Spin />}
          name={
            <>
              Running <b>pnpm test</b>
            </>
          }
          dur={`${run.secs}s`}
        />
      ) : run.fix ? (
        <div className={s.tool}>
          <div className={s.tr}>
            <ToolIcon n="check" tone="ok" />
            <span className={s.name}>
              Ran <b>pnpm test</b>
            </span>
            <span className={s.dur}>41s</span>
          </div>
          <div className={s.tail}>
            <span className={s.pass}>Tests  421 passed</span> · bundle 182.4 kB, was 183.1 kB
          </div>
        </div>
      ) : (
        <div className={s.tool}>
          <div className={s.tr}>
            <ToolIcon n="x" tone="bad" />
            <span className={s.name}>
              Ran <b>pnpm test</b>
            </span>
            <span className={s.dur}>38s</span>
          </div>
          <div className={s.tail}>
            <span className={s.fail}>Tests  3 failed</span> · 418 passed · same 3 tests
          </div>
        </div>
      )}
    </Turn>
  )
}
