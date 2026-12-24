import { useEffect, useState } from 'react'

type Choice = { prefs: boolean; analytics: boolean }
const KEY = 'lc-cookie-consent'
const DEFAULT: Choice = { prefs: true, analytics: false }

function load(): Choice {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULT, ...(JSON.parse(raw) as Partial<Choice>) }
  } catch {
    // Storage blocked or unreadable: fall back to the defaults.
  }
  return DEFAULT
}

function save(c: Choice) {
  try {
    localStorage.setItem(KEY, JSON.stringify(c))
  } catch {
    // Storage blocked: the choice still shows on the page.
  }
}

const ROWS: { k: keyof Choice | 'essential'; title: string; text: string; label: string }[] = [
  { k: 'essential', title: 'Essential', text: 'Sign-in, security and remembering these choices. Always on.', label: 'Essential cookies, always on' },
  { k: 'prefs', title: 'Preferences', text: 'Theme, layout and your last-used repository.', label: 'Preference cookies' },
  { k: 'analytics', title: 'Analytics', text: 'Anonymous, first-party counts of page and feature use.', label: 'Analytics cookies' },
]

/** The cookie choices on the cookies page. They are kept in this browser only. */
export function CookiePrefs() {
  const [choice, setChoice] = useState<Choice>(DEFAULT)
  const [saved, setSaved] = useState('')
  useEffect(() => setChoice(load()), [])

  const toggle = (k: keyof Choice) => {
    setChoice((c) => ({ ...c, [k]: !c[k] }))
    setSaved('')
  }
  const onSave = () => {
    save(choice)
    const on = ROWS.filter((r) => r.k !== 'essential' && choice[r.k]).map((r) => r.title)
    setSaved(`Saved. Essential${on.length ? ', ' + on.join(' and ').toLowerCase() : ' only'} cookies are on in this browser.`)
  }
  const onReject = () => {
    const none = { prefs: false, analytics: false }
    setChoice(none)
    save(none)
    setSaved('Saved. Only essential cookies are on in this browser.')
  }

  return (
    <div className="prefs" id="prefs">
      {ROWS.map((r) => (
        <div className="pref" key={r.k}>
          <div>
            <b>{r.title}</b>
            <span>{r.text}</span>
          </div>
          {r.k === 'essential' ? (
            <button type="button" className="sw" role="switch" aria-checked="true" disabled aria-label={r.label} />
          ) : (
            <button type="button" className="sw" role="switch" aria-checked={choice[r.k]} aria-label={r.label} onClick={() => toggle(r.k as keyof Choice)} />
          )}
        </div>
      ))}
      <div className="prefbar">
        <button type="button" className="btn sm" onClick={onSave}>
          Save choices
        </button>
        <button type="button" className="btn ghost sm" onClick={onReject}>
          Essential only
        </button>
        <span className={saved ? 'saved show' : 'saved'} role="status" aria-live="polite">
          {saved}
        </span>
      </div>
    </div>
  )
}
