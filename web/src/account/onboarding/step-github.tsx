import type { Ref } from 'react'
import { Check, Cross, GitHubIcon } from '../icons'
import { ACCESS, PERMISSIONS, type Access } from './onboarding.data'
import { Radio, Step } from './parts'

interface Props {
  headingRef: Ref<HTMLHeadingElement>
  nextRef: Ref<HTMLButtonElement>
  access: Access
  onAccess: (a: Access) => void
  /** The GitHub account the app is connected as, once it is. */
  login: string | null
  waiting: boolean
  error: string
  onInstall: () => void
  onNext: () => void
  /** Sets up with no repository: the work is kept in the account. */
  onNone: () => void
}

/** Step 1: install the GitHub App. The page checks GitHub by itself while you finish there. */
export function StepGitHub({ headingRef, nextRef, access, onAccess, login, waiting, error, onInstall, onNext, onNone }: Props) {
  const connected = login !== null
  return (
    <Step n={1} title="Connect GitHub." headingRef={headingRef} sub="Install the GitHub App where your code lives. You decide which repositories the team can see, and you can change that on GitHub at any time.">
      <div className="block">
        <div className={connected ? 'link-row ok' : waiting ? 'link-row wait' : 'link-row'}>
          <span className="lr-ic">
            <span className="mark" />
          </span>
          <span className="wire">
            <i />
            <span className="ok">
              <Check size={12} stroke={2.6} />
            </span>
          </span>
          <span className="lr-ic gh">
            <GitHubIcon size={22} />
          </span>
        </div>
      </div>

      <div className="block">
        <div className="lab">Which repositories can the team see?</div>
        <div className="opts" role="radiogroup" aria-label="Repository access">
          {ACCESS.map((o) => (
            <Radio key={o.value} name="access" value={o.value} checked={access === o.value} onChange={() => onAccess(o.value)} title={o.title} note={o.note} rec={o.rec} />
          ))}
        </div>
      </div>

      <div className="block">
        <div className="lab">What the app asks for</div>
        <ul className="perm">
          {PERMISSIONS.map((p, i) => (
            <li key={i}>
              {p.ok ? <Check size={14} stroke={2.2} className="y" /> : <Cross className="n" />}
              <span>{p.parts.map((x, j) => (typeof x === 'string' ? x : <code key={j}>{x.code}</code>))}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="block">
        <div className={connected ? 'connected on' : 'connected'}>
          <span className="av">{(login ?? 'A').charAt(0).toUpperCase()}</span>
          <span>
            <b>Connected as {login}</b>
            <small>{access === 'all' ? 'Access to all repositories' : 'Access to the repositories you pick'}</small>
          </span>
        </div>
        {!connected && (
          <button className="btn install" type="button" disabled={waiting} onClick={onInstall}>
            <GitHubIcon size={17} />
            <span>{waiting ? 'Waiting for GitHub…' : 'Install the GitHub App'}</span>
          </button>
        )}
        <p className={waiting ? 'waitnote on' : 'waitnote'} role="status">
          Finish on GitHub, then come back. This page updates by itself.
        </p>
        {error && (
          <p className="err on" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="foot">
        {!connected && (
          <button className="btn ghost" type="button" onClick={onNone}>
            Continue without GitHub
          </button>
        )}
        <button ref={nextRef} className="btn next" type="button" disabled={!connected} onClick={onNext}>
          Continue
        </button>
      </div>
    </Step>
  )
}
