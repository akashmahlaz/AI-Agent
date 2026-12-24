import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { PERMISSIONS, QS_PROMPT, QS_STEPS, REPOS } from './docs.data'

const GITHUB = 'M8 .2a8 8 0 00-2.5 15.6c.4 0 .5-.2.5-.4v-1.5c-2.2.5-2.7-1-2.7-1-.4-.9-.9-1.2-.9-1.2-.7-.5.1-.5.1-.5.8.1 1.2.8 1.2.8.7 1.3 1.9.9 2.4.7 0-.5.3-.9.5-1.1-1.8-.2-3.6-.9-3.6-4 0-.9.3-1.6.8-2.1-.1-.2-.4-1 .1-2.1 0 0 .7-.2 2.2.8a7.4 7.4 0 014 0c1.5-1 2.2-.8 2.2-.8.4 1.1.2 1.9.1 2.1.5.6.8 1.3.8 2.1 0 3.1-1.9 3.8-3.6 4 .3.3.6.8.6 1.5v2.2c0 .2.1.5.6.4A8 8 0 008 .2z'

const reducedMotion = () => typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Types the example task two characters at a time, with a caret. */
function Typed() {
  const [n, setN] = useState(() => (reducedMotion() ? QS_PROMPT.length : 0))
  const reduce = useRef(reducedMotion()).current
  useEffect(() => {
    if (reduce) return
    const t = window.setInterval(() => {
      setN((i) => {
        const next = i + 2
        if (next >= QS_PROMPT.length) window.clearInterval(t)
        return next
      })
    }, 28)
    return () => window.clearInterval(t)
  }, [reduce])
  return (
    <div className="compose" aria-live="off">
      {QS_PROMPT.slice(0, n)}
      {!reduce && <span className="caret" />}
    </div>
  )
}

function RepoIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M3 2.5h8.5v11H4.5A1.5 1.5 0 013 12V2.5z" />
      <path d="M3 11.5c0-.8.7-1.5 1.5-1.5h7" />
    </svg>
  )
}

/** The four-step quickstart: tabs on the left, a small scene for each step on the right. */
export function Quickstart() {
  const [step, setStep] = useState(0)
  // The scene keeps its own small state: installed after step 1, pull request opened in step 4.
  const [installed, setInstalled] = useState(false)
  const [opened, setOpened] = useState(false)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  const go = (n: number, focus = false) => {
    setStep(n)
    if (n === 1) setInstalled(true)
    if (focus) tabs.current[n]?.focus()
  }
  const next = () => {
    if (step === 3) {
      setOpened(false)
      setInstalled(false)
    }
    go((step + 1) % 4)
  }
  const onKey = (e: KeyboardEvent, i: number) => {
    const k = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key]
    if (!k) return
    e.preventDefault()
    go((i + k + 4) % 4, true)
  }

  return (
    <div className="qs">
      <div className="steps" role="tablist" aria-label="Quickstart steps">
        {QS_STEPS.map((s, i) => (
          <button
            key={s.title}
            ref={(el) => {
              tabs.current[i] = el
            }}
            role="tab"
            id={`st${i + 1}`}
            aria-controls={`sc${i + 1}`}
            aria-selected={i === step}
            tabIndex={i === step ? 0 : -1}
            className={i < step ? 'done' : undefined}
            onClick={() => go(i)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="n">{i + 1}</span>
            <span>
              <b>{s.title}</b>
              <small>{s.hint}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="stage">
        <Scene n={0} step={step}>
          <p className="say">
            <b>Install the GitHub App</b> on your account or organization and choose which repositories it can see. You can change the list at any time in GitHub.
          </p>
          <div className="mock">
            <div className="hd">
              <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
                <path fill="currentColor" d={GITHUB} />
              </svg>
              GitHub App permissions<span className="tag">Selected repositories only</span>
            </div>
            <div className="perm">
              {PERMISSIONS.map(([what, level]) => (
                <div key={what}>
                  <span>{what}</span>
                  <span>{level}</span>
                </div>
              ))}
            </div>
            <span className={installed ? 'fakebtn ok' : 'fakebtn'}>{installed ? '✓ Installed' : 'Install on 1 repository'}</span>
          </div>
        </Scene>

        <Scene n={1} step={step}>
          <p className="say">
            <b>Pick the repository and the branch</b> the agents start from. Create a new branch if you want their work kept apart from everyone else's.
          </p>
          <div className="mock">
            <div className="hd">
              Repository<span className="tag">3 available</span>
            </div>
            <div className="repo">
              {REPOS.map((r) => (
                <div key={r.name} className={r.selected ? 'sel' : undefined}>
                  <RepoIcon />
                  {r.owner}
                  {r.selected ? <b style={{ fontWeight: 500 }}>{r.name}</b> : r.name}
                  <small>{r.lang}</small>
                </div>
              ))}
            </div>
            <div className="br">
              <div>
                ⑂ main <span style={{ marginLeft: 'auto', color: 'var(--faint)' }}>start from here</span>
              </div>
              <div className="new">
                ＋ agents/fix-login-race <span style={{ marginLeft: 'auto' }}>new branch</span>
              </div>
            </div>
          </div>
        </Scene>

        <Scene n={2} step={step}>
          <p className="say">
            <b>Describe the outcome, not the steps.</b> Say what is wrong, what done looks like, and anything the team must not touch.
          </p>
          <div className="mock">
            {step === 2 && <Typed />}
            <div className="chips">
              <span className="tag">your-org/checkout</span>
              <span className="tag">⑂ agents/fix-login-race</span>
              <span className="tag">Team · 4 agents</span>
              <span className="tag">Auto</span>
              <span className="send" aria-hidden="true">
                ↑
              </span>
            </div>
          </div>
        </Scene>

        <Scene n={3} step={step}>
          <p className="say">
            <b>Read it like a teammate's work.</b> The summary, the test run and the reviewer's notes come first. The pull request is opened only when you press the button.
          </p>
          <div className="mock">
            <div className="hd">
              Fix the flaky login test
              <span className="tag" style={{ background: '#e9f8ef', color: '#178a4c' }}>
                Ready for review
              </span>
            </div>
            <div className="sum">
              <span>Edited 4 files</span>
              <span className="mono">
                <span className="a">+96</span> <span className="d">−31</span>
              </span>
              <span className="mono" style={{ color: 'var(--soft)' }}>
                200 of 200 runs passed
              </span>
            </div>
            <div className="fl" style={{ marginTop: 8 }}>
              <span>auth/session.ts</span>
              <span>
                <span className="a">+42</span> <span className="d">−18</span>
              </span>
            </div>
            <div className="fl">
              <span>tests/login.test.ts</span>
              <span>
                <span className="a">+38</span> <span className="d">−9</span>
              </span>
            </div>
            <div className="rv">
              <span className="agent a-review">R</span>
              <div>
                <b style={{ fontWeight: 500 }}>Reviewer</b> · The refresh is now awaited before the redirect. I checked the two other callers; neither depended on the old timing.
              </div>
            </div>
            <button className={opened ? 'openpr done' : 'openpr'} type="button" onClick={() => setOpened(true)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <circle cx="4" cy="3.5" r="1.6" />
                <circle cx="4" cy="12.5" r="1.6" />
                <circle cx="12" cy="12.5" r="1.6" />
                <path d="M4 5v6M12 11V7.5c0-2-1-3-3-3H7" />
              </svg>
              <span>{opened ? 'Pull request opened' : 'Open pull request'}</span>
            </button>
            <p className={opened ? 'prline show' : 'prline'} role="status">
              Pull request #142 opened on <code>agents/fix-login-race</code> → <code>main</code>. This is a preview; nothing was sent.
            </p>
          </div>
        </Scene>

        <div className="qsnav">
          <div className="dots" aria-hidden="true">
            {QS_STEPS.map((s, i) => (
              <i key={s.title} className={i === step ? 'on' : undefined} />
            ))}
          </div>
          <button className="btn sm" type="button" onClick={next}>
            {step === 3 ? 'Start again' : 'Next step'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Scene({ n, step, children }: { n: number; step: number; children: ReactNode }) {
  const on = n === step
  return (
    <div className={on ? 'scene on' : 'scene'} id={`sc${n + 1}`} role="tabpanel" aria-labelledby={`st${n + 1}`} hidden={!on}>
      {children}
    </div>
  )
}
