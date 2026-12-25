// 3. GitHub disconnected: the app was removed from the organisation, or your
// own account link was revoked. Reinstalling draws the wire back and the
// waiting tasks resume one by one.
import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Badge, BusyLabel, CauseSeg, Composer, cx, DotOk, DotWarn, Dock, Icon, Kept, NameNode, s, Section, Spin, StateCard, Status, team, Thread, TopBar, Turn,
  Code, You, useTimers, type StateProps,
} from './parts'

type Cause = 'app' | 'me'
const V = {
  app: {
    h: 'The GitHub app was removed from kirana-labs',
    c: "Rohan Das uninstalled it on GitHub at 10:42. Without it, agents can't fetch new commits or open pull requests.",
    b: 'Reinstall the GitHub app',
    n: 'Needs owner access to kirana-labs on GitHub.',
    o: 'kirana-labs',
    k: 'All work is safe in the sandboxes. Tasks pick up where they paused once GitHub is back.',
    done: 'GitHub is connected again',
    after: 'Installed on kirana-labs with access to all 6 repositories. Waiting tasks are resuming now.',
  },
  me: {
    h: 'Your GitHub account is no longer linked',
    c: 'You revoked access from your GitHub settings on 24 December. Pull requests are opened in your name, so agents need that link to open yours.',
    b: 'Reconnect my GitHub account',
    n: 'Takes about 10 seconds. Other members are not affected.',
    o: '@akashdeep',
    k: "Only your tasks are waiting. Your teammates' tasks keep running.",
    done: 'Your GitHub account is linked again',
    after: 'Linked as @akashdeep. Your waiting tasks are resuming now.',
  },
}
const AFFECTED: [name: string, kind: 'task' | 'pr'][] = [
  ['Add UPI payments at checkout', 'task'],
  ['Fix the flaky login test', 'task'],
  ['Hindi language menu', 'pr'],
]

export function GithubState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const [cause, setCause] = useState<Cause>('app')
  const [busy, setBusy] = useState(false)
  const [linked, setLinked] = useState(false)
  const [resumed, setResumed] = useState(0)
  const [back, setBack] = useState(false)
  const d = V[cause]
  const items = AFFECTED.filter((_, i) => !(cause === 'me' && i === 1))

  const fix = () => {
    setBusy(true)
    later(() => {
      setLinked(true)
      items.forEach((_, i) => later(() => setResumed(i + 1), 500 + i * 450))
      later(() => setBack(true), 500 + items.length * 450)
    }, 1500)
  }

  return (
    <Section>
      <TopBar
        onMenu={onMenu}
        title="Add UPI payments at checkout"
        repo="kirana-app"
        branch="lc/upi-checkout"
        status={back ? <Status>Working 13m</Status> : <Status tone="warn">Paused · GitHub disconnected</Status>}
        team={back ? team('', '', 'busy', '') : team('off', 'off', 'off', 'off')}
        review={[412, 88]}
        pr={back}
      />
      <Thread>
        <You>Add UPI as a payment option at checkout. Show it first for customers in India, keep cards first everywhere else.</You>
        <Turn a="c">
          <p>
            UPI is added with VPA validation, and checkout orders methods by the shipping country. I was pulling the latest <Code>main</Code> before
            the final test run when GitHub stopped answering.
          </p>
        </Turn>
        <StateCard
          ok={linked}
          badge={linked ? <Badge tone="ok" icon={<Icon n="link" />} /> : <Badge tone="blue" icon={<Icon n="unlink" />} />}
          title={linked ? d.done : d.h}
          aside={
            <CauseSeg
              label="Cause"
              value={cause}
              onChange={setCause}
              options={[
                ['app', 'App removed'],
                ['me', 'Your account'],
              ]}
              hidden={busy}
            />
          }
          cause={linked ? d.after : d.c}
          foot={
            back ? (
              <>
                <small>Nothing was lost while GitHub was away.</small>
                <Link className={s.btn} to="/settings" search={{ section: 'github' }}>
                  GitHub settings
                </Link>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={busy} onClick={fix}>
                  <BusyLabel busy={busy} busyText="Waiting for GitHub">
                    <Icon n="branch" />
                    <span>{d.b}</span>
                  </BusyLabel>
                </button>
                <span className={s.sp} />
                <small style={{ margin: 0 }}>{d.n}</small>
              </>
            )
          }
        >
          <div className={cx(s.bx, s.link2)}>
            <div className={s.node}>
              <NameNode />
            </div>
            <svg className={s.wsvg} viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden="true">
              <path className={s.bg} d="M2 12H198" />
              <path className={s.fg} d="M2 12H198" strokeDasharray="196" style={{ strokeDashoffset: linked ? 0 : 196 }} />
              <g className={s.cut} style={{ opacity: linked ? 0 : undefined }}>
                <circle cx="100" cy="12" r="10" fill="var(--card)" stroke="var(--line2)" />
                <path d="M96 8l8 8M104 8l-8 8" stroke="var(--del)" strokeWidth="1.8" strokeLinecap="round" />
              </g>
            </svg>
            <div className={s.node}>
              <span className={s.ghm}>
                <Icon n="branch" />
              </span>
              <span>
                GitHub<small>{d.o}</small>
              </span>
            </div>
          </div>
          <ul className={cx(s.aff, s.bx)}>
            {items.map(([name, kind], i) => {
              const done = i < resumed
              return (
                <li key={name}>
                  {kind === 'task' ? <Spin still={!done} /> : done ? <DotOk /> : <DotWarn />}
                  <span>{name}</span>
                  <small>{done ? (i === 2 ? 'pull request can open' : 'running') : kind === 'pr' ? "can't open its PR" : 'paused'}</small>
                </li>
              )
            })}
          </ul>
          <Kept>{d.k}</Kept>
        </StateCard>
      </Thread>
      <Dock>
        <Composer repo="kirana-app" branch="lc/upi-checkout" mode={back ? undefined : 'warn'} />
      </Dock>
    </Section>
  )
}
