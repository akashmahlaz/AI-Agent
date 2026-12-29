// 11. No repositories yet: repository cards drop into a private sandbox, the
// app's permissions are spelled out, and installing the GitHub app lists the
// connected repositories.
import { useState, type CSSProperties } from 'react'
import { Link } from '@tanstack/react-router'
import { BusyLabel, cx, Icon, Lnk, s, Section, TopBar, useTimers, type StateProps } from './parts'
import { CONNECTED } from './states.data'

const FALLING: [name: string, style: CSSProperties][] = [
  ['kirana-app', { left: '4%', ['--dx' as string]: '120px', animationDelay: '0s' }],
  ['billing-api', { left: '38%', ['--dx' as string]: '20px', animationDelay: '1.4s' }],
  ['dukaan-web', { right: '4%', ['--dx' as string]: '-110px', animationDelay: '2.8s' }],
]

export function NoReposState({ onMenu }: StateProps) {
  const { later } = useTimers()
  const [busy, setBusy] = useState(false)
  const [installed, setInstalled] = useState(false)
  const [shown, setShown] = useState(0)
  const [ready, setReady] = useState(false)

  const install = () => {
    setBusy(true)
    later(() => {
      setInstalled(true)
      CONNECTED.forEach((_, i) => later(() => setShown(i + 1), i * 220))
      later(() => setReady(true), 1400)
    }, 1600)
  }

  return (
    <Section>
      <TopBar onMenu={onMenu} title="New task" repo="Kirana Labs · no repositories yet" />
      <div className={s.center}>
        <div className={s.cin} style={{ paddingTop: '6vh' }}>
          <div className={cx(s.dropzone, installed && s.hidden)} aria-hidden="true">
            {FALLING.map(([name, style]) => (
              <span key={name} className={s.rcard} style={style}>
                <Icon n="branch" />
                {name}
              </span>
            ))}
            <div className={s.sandbox}>
              <Icon n="lock" />
              Private sandbox, no network
            </div>
          </div>
          <h1>{installed ? '6 repositories connected' : 'Connect a repository to begin'}</h1>
          <p className={s.lead}>
            {installed
              ? 'The GitHub app is installed on kirana-labs. Your team can start tasks on any of these now.'
              : 'Install the GitHub app on kirana-labs and choose repositories. Each task gets its own copy in a sandbox, and changes come back to you as a pull request.'}
          </p>
          <div className={cx(s.wide, s.bx)}>
            {installed ? (
              <ul className={s.rl2}>
                {CONNECTED.map(([name, lang], i) => (
                  <li key={name} className={s.appear} style={{ opacity: i < shown ? 1 : 0 }}>
                    <Icon n="check" style={{ color: 'var(--add)' }} />
                    {name}
                    <small>{lang}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className={s.perms}>
                <li>
                  <Icon n="check" className={s.ok} />
                  <span>
                    Reads code, issues and checks<small>So agents can plan against the real codebase.</small>
                  </span>
                </li>
                <li>
                  <Icon n="check" className={s.ok} />
                  <span>
                    Opens branches and pull requests<small>Only after someone in your team presses Open PR.</small>
                  </span>
                </li>
                <li>
                  <Icon n="x" className={s.no} />
                  <span>
                    Never pushes to your default branch<small>Merging stays a human decision on GitHub.</small>
                  </span>
                </li>
              </ul>
            )}
          </div>
          <div className={s.acts}>
            {ready ? (
              <>
                <Link className={cx(s.btn, s.pri)} to="/chat">
                  Start the first task
                </Link>
                <Lnk to="/integrations" search={{ open: 'github' }}>
                  Change repository access
                </Lnk>
              </>
            ) : (
              <>
                <button type="button" className={cx(s.btn, s.pri)} disabled={busy} onClick={install}>
                  <BusyLabel busy={busy} busyText="Waiting for GitHub">
                    <Icon n="branch" />
                    <span>Install the GitHub app</span>
                  </BusyLabel>
                </button>
                <Lnk to="/integrations" search={{ open: 'github' }}>
                  Use a personal account instead
                </Lnk>
              </>
            )}
          </div>
        </div>
      </div>
    </Section>
  )
}
