// 7. Stopped by a policy: a workspace rule holds one change (the deploy
// workflow) until the Platform group approves it. The diff stays blurred
// behind a lock until it does.
import { useRef, useState } from 'react'
import {
  Badge, BusyLabel, Code, Composer, cx, Dock, Icon, Kept, Lnk, Plan, route, s, Section, StateCard, Status, team, Thread, Tool, ToolIcon, TopBar, Turn,
  You, useScrollEnd, useTimers, type StateProps,
} from './parts'

type Line = ['' | 'add' | 'del', string, string]
const LINES: Line[] = [
  ['', '18', '  test:'],
  ['del', '19', '    runs-on: ubuntu-latest'],
  ['add', '19', '    runs-on: ubuntu-latest'],
  ['add', '20', '    strategy:'],
  ['add', '21', '      matrix: { shard: [1, 2, 3, 4] }'],
  ['del', '20', '    steps: [checkout, test]'],
  ['add', '22', '    steps: [checkout, restore-cache, "test --shard ${{ matrix.shard }}/4"]'],
]

export function PolicyState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const scroller = useRef<HTMLDivElement>(null)
  const scrollEnd = useScrollEnd(scroller, later)
  const [phase, setPhase] = useState<'held' | 'sending' | 'asked' | 'approved'>('held')

  const ask = () => {
    setPhase('sending')
    later(() => {
      setPhase('asked')
      later(() => {
        setPhase('approved')
        scrollEnd()
      }, 3200)
    }, 900)
  }
  const approved = phase === 'approved'
  const asked = phase === 'asked' || approved

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Speed up the deploy pipeline"
        repo="ride-share-server"
        branch="lc/faster-deploy"
        status={approved ? <Status>Working 18m</Status> : <Status tone="vio">1 change held for approval</Status>}
        team={team('', 'busy', '', '')}
      />
      <Thread scroller={scroller}>
        <You>Deploys take 14 minutes. Get them under 6 without skipping tests.</You>
        <Turn a="p">
          <Plan
            items={[
              ['ok', 'Cache the Rust build between runs'],
              ['ok', 'Split the integration tests into 4 parallel jobs'],
              ['ok', 'Build the image once, deploy it twice'],
            ]}
          />
        </Turn>
        <Turn a="c">
          <p>Done in 4 files outside CI. The last change is to the deploy workflow itself:</p>
          {approved ? (
            <Tool
              icon={<ToolIcon n="edit" />}
              name={
                <>
                  Edited <b>.github/workflows/deploy.yml</b>
                </>
              }
              dur="+8 −3"
            />
          ) : (
            <Tool
              held
              icon={<Icon n="lock" className={s.ic} style={{ color: 'var(--merged)' }} />}
              name={
                <>
                  Held <b>.github/workflows/deploy.yml</b>
                </>
              }
              dur="+8 −3"
            />
          )}
        </Turn>
        <StateCard
          ok={approved}
          badge={approved ? <Badge tone="ok" icon={<Icon n="check" />} /> : <Badge tone="vio" icon={<Icon n="shield" />} />}
          title={approved ? 'Platform approved the change' : 'A workspace policy is holding one change'}
          cause={
            approved ? (
              'The Coder applied it and the Tester is running the new pipeline. The approval is saved in the audit log with the diff it covered.'
            ) : (
              <>
                In Kirana Labs, changes to CI workflows and <Code>infra/</Code> need an approval from the Platform group. Farah Qureshi set this policy
                on 30 November.
              </>
            )
          }
          foot={
            approved ? (
              <>
                <small>Deploys now take about 5 minutes in the test run.</small>
                <Lnk to={route('/admin/audit')}>View in the audit log</Lnk>
              </>
            ) : asked ? (
              <>
                <small>You'll get a notification when Platform answers. The agents wait on this file only.</small>
                <Lnk to={route('/inbox')}>See it in the inbox</Lnk>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={phase === 'sending'} onClick={ask}>
                  <BusyLabel busy={phase === 'sending'} busyText="Sending">
                    Ask Platform to approve
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <Lnk to={route('/admin/policies')}>Read the policy</Lnk>
              </>
            )
          }
        >
          <div className={cx(s.gate, !approved && s.locked)}>
            <div className={s.fn}>
              <Icon n="file" />
              <span>.github/workflows/deploy.yml</span>
              <span className={s.a}>+8</span>
              <span className={s.d}>−3</span>
            </div>
            <div className={s.lines}>
              {LINES.map(([k, n, t], i) => (
                <div key={i} className={cx(s.ln, k && s[k])}>
                  <i>{n}</i>
                  <b>{k === 'add' ? '+' : k === 'del' ? '−' : ' '}</b>
                  {t}
                </div>
              ))}
            </div>
            <div className={s.lock}>
              <span>
                <Icon n="lock" />
                <span>Waiting for Platform</span>
              </span>
            </div>
          </div>
          {asked && (
            <div className={cx(s.bx, s.req, s.appear)}>
              <span className={s.avs}>
                <span className={cx(s.av, s.sm, s.g3)}>F</span>
                <span className={cx(s.av, s.sm, s.g2)}>D</span>
              </span>
              <span>
                <b>{approved ? 'Approved by Diego Ramos' : 'Asked Platform to approve'}</b>
                <small>
                  {approved ? '“Sharding looks good. Keep the cache key on Cargo.lock.” · just now' : 'Farah Qureshi and Diego Ramos · usually within 2 hours'}
                </small>
              </span>
              <span className={s.rt}>
                {approved ? (
                  <span className={cx(s.tagx, s.ok)}>
                    <Icon n="check" />
                    Approved
                  </span>
                ) : (
                  <span className={s.pend}>
                    <i />
                    Pending
                  </span>
                )}
              </span>
            </div>
          )}
          <Kept>The other 4 files are done and tested. Only this file waits. Nothing has been pushed anywhere.</Kept>
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="ride-share-server" branch="lc/faster-deploy" />
      </Dock>
    </Section>
  )
}

