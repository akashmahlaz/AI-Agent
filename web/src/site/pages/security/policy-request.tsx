import { useRef, useState, type FormEvent } from 'react'
import { formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import { POLICY_DOCS } from './security.data'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const plural = (n: number) => `${n} document${n > 1 ? 's' : ''}`

/** Choose security documents and leave a work email; the request reaches the security team (POST /trust/document-requests). */
export function PolicyRequest() {
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [selError, setSelError] = useState(false)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState('')
  const [sent, setSent] = useState<{ n: number; to: string } | null>(null)
  const firstBox = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const sentRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const ticket = useFormTicket()

  const toggle = (i: number) => {
    setPicked((p) => {
      const next = new Set(p)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
    setSelError(false)
    setSent(null)
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const n = picked.size
    const ok = EMAIL.test(email.trim())
    setSelError(!n)
    if (!ok) setEmailError('Enter a work email like name@company.com.')
    if (!n) return firstBox.current?.focus()
    if (!ok) return emailRef.current?.focus()
    setBusy(true)
    try {
      const documents = POLICY_DOCS.filter((_, i) => picked.has(i)).map((d) => d.title)
      await sendForm('/trust/document-requests', { email: email.trim(), documents }, await ticket(), trapValue(form))
      setSent({ n, to: email.trim() })
      requestAnimationFrame(() => sentRef.current?.focus())
    } catch (err) {
      setEmailError(formError(err).message)
      emailRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={submit}>
      <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
        <legend className="sr" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          Choose documents
        </legend>
        <div className="pols">
          {POLICY_DOCS.map((d, i) => (
            <label className="pol" key={d.title}>
              <input type="checkbox" value={d.title} id={`pd${i}`} ref={i === 0 ? firstBox : undefined} checked={picked.has(i)} onChange={() => toggle(i)} />
              <span className="doc" aria-hidden="true">
                <i>PDF</i>
              </span>
              <span>
                <b>{d.title}</b>
                <small>{d.text}</small>
              </span>
              <span className="sz">{d.size}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <p className="sel" style={selError ? { color: 'var(--del)' } : undefined}>
        {selError ? 'Choose at least one document above.' : picked.size ? `${plural(picked.size)} selected` : 'No documents selected'}
      </p>
      <div className="req">
        <div className="field">
          <label htmlFor="p-email">Work email</label>
          <input
            className="input"
            id="p-email"
            type="email"
            autoComplete="email"
            aria-describedby="p-err"
            aria-invalid={emailError ? true : undefined}
            ref={emailRef}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setEmailError('')
            }}
          />
          <span className="err" id="p-err">
            {emailError}
          </span>
        </div>
        <Trap />
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          Request documents
        </button>
      </div>
      <div className={sent ? 'sent show' : 'sent'} role="status" tabIndex={-1} ref={sentRef}>
        {sent && (
          <>
            <b style={{ fontWeight: 500 }}>Request received.</b> We'll send {plural(sent.n)} to {sent.to} as soon as {sent.n > 1 ? 'they are' : 'it is'} ready.
            Some documents need a signed NDA first, and we'll include it if so.
          </>
        )}
      </div>
    </form>
  )
}
