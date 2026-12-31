import { useState, type Ref } from 'react'
import { Link } from '@tanstack/react-router'
import { INSTALL, PLACES, type Place } from './onboarding.data'
import { Radio, Step } from './parts'

interface Props {
  headingRef: Ref<HTMLHeadingElement>
  place: Place
  onPlace: (p: Place) => void
  /** The models the plan has, by name; null while loading or when they didn't load. */
  models: string[] | null
  /** They have a key of their own already. */
  ownKey: boolean
  onBack: () => void
  onOpen: () => void
}

/** Step 2: where to work. The models come with the plan, so there is nothing to set up for them. */
export function StepStart(p: Props) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard.writeText(INSTALL).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1600)
      },
      () => {},
    )
  const names = p.models ?? []
  const none = p.models?.length === 0 && !p.ownKey
  return (
    <Step n={2} title="Where do you want to start?" headingRef={p.headingRef} sub="It is the same account in both, so you can switch whenever you like.">
      <div className="block">
        <div className="opts" role="radiogroup" aria-label="Where to start">
          {PLACES.map((o) => (
            <Radio key={o.value} name="place" value={o.value} checked={p.place === o.value} onChange={() => p.onPlace(o.value)} title={o.title} note={o.note} />
          ))}
        </div>
        {p.place === 'terminal' && (
          <div className="keybox on">
            <div className="cmdline">
              <code>{INSTALL}</code>
              <button type="button" className="btn ghost" onClick={copy}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="hint">
              Then type <code>love</code> in any project. It opens this browser once to sign you in.
            </p>
          </div>
        )}
      </div>

      <div className="block">
        <div className="lab">Models</div>
        {none ? (
          <p className="hint">
            Your models are on their way and appear by themselves. If you have a key of your own, you can{' '}
            <Link to="/settings" search={{ section: 'providers' }}>
              use it meanwhile
            </Link>
            .
          </p>
        ) : (
          <p className="hint">
            {names.length > 0
              ? `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}: ready, with no key to paste. You choose one per task.`
              : 'You choose one per task, and can add a key of your own in Settings.'}
          </p>
        )}
      </div>

      <div className="foot">
        <button className="btn ghost" type="button" onClick={p.onBack}>
          Back
        </button>
        <button className="btn next" type="button" onClick={p.onOpen}>
          Open lovecode
        </button>
      </div>
    </Step>
  )
}
