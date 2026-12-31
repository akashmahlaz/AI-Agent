import type { Ref } from 'react'
import { Link } from '@tanstack/react-router'
import { Lock } from '../icons'
import { PasswordField } from '../password-field'
import { KEY_MODES, MODES, NEEDS_URL, PROVIDERS, type KeyMode, type Mode } from './onboarding.data'
import { Radio, Step } from './parts'

interface Props {
  /** lovecode's own models the plan has; null while loading. */
  included: string[] | null
  headingRef: Ref<HTMLHeadingElement>
  provRef: Ref<HTMLSelectElement>
  urlRef: Ref<HTMLInputElement>
  keyRef: Ref<HTMLInputElement>
  km: KeyMode
  onKm: (v: KeyMode) => void
  prov: string
  onProv: (v: string) => void
  url: string
  onUrl: (v: string) => void
  onUrlBlur: () => void
  apiKey: string
  onKey: (v: string) => void
  onKeyBlur: () => void
  keyErr: string
  urlErr: string
  mode: Mode
  onMode: (v: Mode) => void
  onBack: () => void
  onNext: () => void
  onLater: () => void
}

/**
 * Step 3: what powers the team. A key is checked in the page, then saved with
 * POST /providers on Continue; the default mode is saved to preferences.
 */
export function StepModels(p: Props) {
  const none = p.included?.length === 0
  return (
    <Step n={3} title="Choose what powers the team." headingRef={p.headingRef} sub={none ? 'Bring a key from the provider you already pay. You can add more in Settings.' : 'Start with the included models, or bring a key from the provider you already pay. You can mix both later in Settings.'}>
      <div className="block">
        <div className="opts" role="radiogroup" aria-label="Models">
          {KEY_MODES.filter((o) => !(none && o.value === 'included')).map((o) => (
            <Radio key={o.value} name="km" value={o.value} checked={p.km === o.value} onChange={() => p.onKm(o.value)} title={o.title} note={o.value === 'included' && p.included?.length ? `${p.included.slice(0, 3).join(', ')}${p.included.length > 3 ? ' and more' : ''}. No key needed.` : o.note} rec={o.rec} />
          ))}
        </div>
        <div className={p.km === 'own' ? 'keybox on' : 'keybox'}>
          <div className="field">
            <label htmlFor="prov">Provider</label>
            <select ref={p.provRef} className="input" id="prov" value={p.prov} onChange={(e) => p.onProv(e.target.value)}>
              {PROVIDERS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field" hidden={!NEEDS_URL.includes(p.prov)}>
            <label htmlFor="baseUrl">Base URL</label>
            <input
              ref={p.urlRef}
              className="input mono"
              id="baseUrl"
              placeholder="https://models.internal.example/v1"
              spellCheck={false}
              aria-describedby="urlErr"
              aria-invalid={p.urlErr ? true : undefined}
              value={p.url}
              onChange={(e) => p.onUrl(e.target.value)}
              onBlur={p.onUrlBlur}
            />
            <p className={p.urlErr ? 'err on' : 'err'} id="urlErr" role="alert">
              {p.urlErr}
            </p>
          </div>
          <div className="field">
            <label htmlFor="key">API key</label>
            <PasswordField
              id="key"
              inputRef={p.keyRef}
              value={p.apiKey}
              onChange={p.onKey}
              onBlur={p.onKeyBlur}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your key"
              describedBy="keyErr"
              invalid={!!p.keyErr}
            />
            <p className={p.keyErr ? 'err on' : 'err'} id="keyErr" role="alert">
              {p.keyErr}
            </p>
          </div>
          <div className="lock">
            <Lock />
            <span>
              Stored encrypted and never shown again. Our servers use it for the team's model calls; it never enters a task's workspace. Remove it any time in{' '}
              <Link className="ulink" to="/settings" search={{ section: 'providers' }}>
                Settings
              </Link>
              .
            </span>
          </div>
        </div>
      </div>

      <div className="block">
        <div className="lab">
          Default mode <small>Change it per task</small>
        </div>
        <div className="modes" role="radiogroup" aria-label="Default mode">
          {MODES.map((o) => (
            <Radio key={o.value} name="mode" value={o.value} checked={p.mode === o.value} onChange={() => p.onMode(o.value)} title={o.value} note={o.note} />
          ))}
        </div>
      </div>

      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.onBack}>
          Back
        </button>
        {none && (
          <button className="btn ghost next" type="button" onClick={p.onLater}>
            Add a key later
          </button>
        )}
        <button className={none ? 'btn' : 'btn next'} type="button" onClick={p.onNext}>
          Continue
        </button>
      </div>
    </Step>
  )
}
