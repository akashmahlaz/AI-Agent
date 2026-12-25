// 8. Branch conflict: main moved while the agents worked. A small branch
// graph and the clashing lines explain it; the agents can rebase and fix it,
// step by step, and the graph moves the branch on top of the new main.
import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AgentTag, Badge, BusyLabel, Code, Composer, cx, Dock, Icon, Lnk, s, Section, Spin, StateCard, Status, team, Thread, TopBar, Turn, You, useScrollEnd,
  useTimers, type Agent, type StateProps,
} from './parts'

const STEPS: [Agent, React.ReactNode][] = [
  ['p', 'Read #482 to see what moved and why'],
  [
    'c',
    <>
      Rebase on main and move Hindi into <Code>locales/hi.json</Code>
    </>,
  ],
  ['t', 'Run all tests on top of the new main'],
  ['r', 'Review the merged result again'],
]

export function ConflictState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [rebasing, setRebasing] = useState(false)
  const [step, setStep] = useState<{ on: number; done: number }>({ on: -1, done: 0 })
  const [moved, setMoved] = useState(false)
  const [clean, setClean] = useState(false)

  const rebase = () => {
    setRebasing(true)
    STEPS.forEach((_, i) => {
      later(() => setStep((x) => ({ ...x, on: i })), 300 + i * 1000)
      later(() => setStep({ on: -1, done: i + 1 }), 1200 + i * 1000)
    })
    later(() => setMoved(true), 1300)
    later(() => {
      setClean(true)
      scrollEnd()
    }, 1300 + STEPS.length * 1000)
  }

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Hindi language menu"
        repo="kirana-app"
        branch="lc/hindi-menu"
        status={clean ? <Status tone="ok">Ready for review</Status> : <Status tone="warn">Conflicts with main</Status>}
        team={team('', '', '', '')}
        review={[186, 12]}
        pr={clean}
      />
      <Thread scroller={scroller}>
        <You>Add Hindi to the language menu, with every label translated.</You>
        <Turn a="r">
          <p>
            The change looks right and all 418 tests passed. Before opening the pull request I checked <Code>main</Code> again, and it has moved.
          </p>
        </Turn>
        <StateCard
          ok={clean}
          badge={clean ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="warn" icon={<Icon n="branch" />} />}
          title={
            clean ? (
              <>
                Clean on top of the latest <Code style={{ fontSize: 14 }}>main</Code>
              </>
            ) : (
              <>
                <Code style={{ fontSize: 14 }}>main</Code> changed while the agents worked
              </>
            )
          }
          cause={
            clean ? (
              <>
                Hindi now lives in <Code>locales/hi.json</Code>, following the new layout from #482. All 418 tests pass on top of main, and the
                Reviewer checked the result again.
              </>
            ) : (
              'Priya Nair merged #482, “Move menu labels to locale files”, 40 minutes ago. It changes 2 of the same files, so this branch no longer applies cleanly.'
            )
          }
          foot={
            clean ? (
              <>
                <small>2 files changed again during the rebase.</small>
                <Link className={cx(s.btn, s.pri)} to="/review/$id" params={{ id: 'sample' }}>
                  Review and open PR
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={rebasing} onClick={rebase}>
                  <BusyLabel busy={rebasing} busyText="Rebasing">
                    Let the agents rebase and fix it
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <Lnk to="/review/$id" params={{ id: 'sample' }}>Resolve it myself</Lnk>
              </>
            )
          }
        >
          <div className={s.bx} style={{ padding: '10px 14px 4px' }}>
            <svg className={s.graph} viewBox="0 0 560 96" preserveAspectRatio="xMidYMid meet" aria-label="Branch graph">
              <path className={s.m} d="M20 30H540" />
              <path className={s.o} d={moved ? 'M380 30 C 410 30 410 72 440 72 H 520' : 'M120 30 C 160 30 160 72 200 72 H 400'} />
              <circle className={s.cm} cx="40" cy="30" r="6" />
              <circle className={s.cm} cx="120" cy="30" r="6" />
              <circle className={s.new} cx="300" cy="30" r="7" />
              <circle className={s.cm} cx="380" cy="30" r="6" />
              <circle className={s.co} cx={moved ? 460 : 250} cy="72" r="6" />
              <circle className={s.co} cx={moved ? 490 : 330} cy="72" r="6" />
              <circle className={s.co} cx={moved ? 520 : 400} cy="72" r="6" />
              <text x="20" y="16">
                main
              </text>
              <text x="268" y="16" style={{ fill: 'var(--warn)' }}>
                #482 · Priya
              </text>
              <text className={s.tx2} x={moved ? 300 : 412} y={moved ? 92 : 76}>
                lc/hindi-menu
              </text>
            </svg>
          </div>
          {!rebasing && (
            <div className={s.bx} style={{ overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', font: '12.5px var(--mono)', color: 'var(--soft)' }}>
                <Icon n="file" />
                <span style={{ flex: 1 }}>src/menu/labels.ts</span>
                <span className={cx(s.tagx, s.warn)}>conflict</span>
              </div>
              <div className={s.split}>
                <div>
                  <div className={s.hd}>main, after #482</div>
                  <div className={s.l}>import en from "../locales/en.json"</div>
                  <div className={cx(s.l, s.x)}>export const labels = {'{ en, ta }'}</div>
                </div>
                <div>
                  <div className={s.hd}>this branch</div>
                  <div className={s.l}>export const labels = {'{'}</div>
                  <div className={cx(s.l, s.x)}>{'  en: EN, ta: TA, hi: HI }'}</div>
                </div>
              </div>
              <div
                style={{ padding: '8px 12px', borderTop: '1px solid var(--line)', font: '12.5px var(--mono)', color: 'var(--faint)', display: 'flex', gap: 8 }}
              >
                <Icon n="file" />
                src/menu/LanguageMenu.tsx
                <span style={{ marginLeft: 'auto' }} className={cx(s.tagx, s.warn)}>
                  conflict
                </span>
              </div>
            </div>
          )}
          {rebasing && (
            <ul className={cx(s.steps, s.appear)}>
              {STEPS.map(([a, t], i) => {
                const done = i < step.done
                const on = i === step.on
                return (
                  <li key={a} className={cx(on && s.on, done && s.done)}>
                    <AgentTag a={a} />
                    {t}
                    <span className={s.r}>{on ? <Spin /> : done ? <Icon n="check" /> : null}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="kirana-app" branch="lc/hindi-menu" />
      </Dock>
    </Section>
  )
}
