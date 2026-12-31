import './love.css'
import { useState } from 'react'

export const INSTALL = 'curl -fsSL https://lovecode.in/install.sh | sh'

/** The one line that installs love, with a button that copies it. */
export function Install() {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard.writeText(INSTALL).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  return (
    <div className="love-install">
      <code>{INSTALL}</code>
      <button type="button" className="btn" onClick={copy} aria-live="polite">
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
