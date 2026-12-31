import { Link } from '@tanstack/react-router'
import { forwardRef, useRef, useState, type FormEvent } from 'react'
import { formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import type { Role } from './careers.data'

type Field = 'name' | 'email' | 'role' | 'link' | 'note'
type Values = Record<Field, string>
const EMPTY: Values = { name: '', email: '', role: '', link: '', note: '' }
const ORDER: Field[] = ['name', 'email', 'role', 'link', 'note']

function validate(v: Values): Partial<Record<Field, string>> {
  const t = (k: Field) => v[k].trim()
  const errs: Partial<Record<Field, string>> = {}
  if (t('name').length < 2) errs.name = 'Please tell us your name.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t('email'))) errs.email = 'Enter an email address like name@example.com.'
  if (!t('role')) errs.role = 'Choose a role, or a general application.'
  if (t('link') && !/^https?:\/\/[^\s.]+\.[^\s]{2,}$/.test(t('link'))) errs.link = 'Links should start with https:// and point to a page.'
  if (t('note').length < 40) errs.note = `A couple of sentences, please (${40 - t('note').length} more characters).`
  return errs
}

/**
 * The application form. It checks everything in the page, then sends it to the hiring inbox
 * (POST /careers/applications), which repeats the checks, and shows the thank-you state.
 */
export const ApplyForm = forwardRef<HTMLInputElement, { roles: Role[]; role: string; onRole: (id: string) => void }>(function ApplyForm({ roles, role, onRole }, nameRef) {
  const roleName = (id: string) => (id === 'general' ? 'General application' : (roles.find((r) => r.id === id)?.title ?? ''))
  const [v, setV] = useState<Values>(EMPTY)
  const [errs, setErrs] = useState<Partial<Record<Field, string>>>({})
  const [done, setDone] = useState<{ name: string; role: string } | null>(null)
  const refs = useRef<Partial<Record<Field, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null>>>({})
  const okRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const ticket = useFormTicket()
  const values = { ...v, role }

  const set = (k: Field, value: string) => {
    if (k === 'role') onRole(value)
    else setV((old) => ({ ...old, [k]: value }))
    setErrs((e) => ({ ...e, [k]: undefined }))
  }
  const bind = (k: Field) => ({
    id: `f-${k}`,
    name: k,
    value: values[k],
    'aria-invalid': errs[k] ? true : undefined,
    'aria-describedby': `e-${k}`,
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
  })
  const err = (k: Field) => (
    <span className="err" id={`e-${k}`}>
      {errs[k]}
    </span>
  )

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const found = validate(values)
    setErrs(found)
    const first = ORDER.find((k) => found[k])
    if (first) return refs.current[first]?.focus()
    setBusy(true)
    try {
      const t = (k: Field) => values[k].trim()
      await sendForm('/careers/applications', { name: t('name'), email: t('email'), role, link: t('link') || undefined, note: t('note') }, await ticket(), trapValue(form))
      setDone({ name: values.name.trim().split(' ')[0] ?? '', role: roleName(role) })
      requestAnimationFrame(() => okRef.current?.focus())
    } catch (err) {
      const fe = formError(err)
      const k = (ORDER as string[]).includes(fe.field ?? '') ? (fe.field as Field) : 'note'
      setErrs({ [k]: fe.message })
      refs.current[k]?.focus()
    } finally {
      setBusy(false)
    }
  }

  const again = () => {
    setV(EMPTY)
    onRole('')
    setErrs({})
    setDone(null)
    requestAnimationFrame(() => refs.current.name?.focus())
  }

  return (
    <form className={done ? 'glass done' : 'glass'} noValidate onSubmit={submit}>
      <div className="fields">
        <div className="two">
          <div className="field">
            <label htmlFor="f-name">Full name</label>
            <input
              className="input"
              autoComplete="name"
              required
              {...bind('name')}
              ref={(el) => {
                refs.current.name = el
                if (typeof nameRef === 'function') nameRef(el)
                else if (nameRef) nameRef.current = el
              }}
            />
            {err('name')}
          </div>
          <div className="field">
            <label htmlFor="f-email">Email</label>
            <input className="input" type="email" autoComplete="email" required {...bind('email')} ref={(el) => void (refs.current.email = el)} />
            {err('email')}
          </div>
        </div>
        <div className="field">
          <label htmlFor="f-role">Role</label>
          <select className="input" required {...bind('role')} ref={(el) => void (refs.current.role = el)}>
            <option value="">Choose a role</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
            <option value="general">General application</option>
          </select>
          {err('role')}
        </div>
        <div className="field">
          <label htmlFor="f-link">
            Link to your work{' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              (optional)
            </span>
          </label>
          <input className="input" type="url" placeholder="https://" inputMode="url" {...bind('link')} ref={(el) => void (refs.current.link = el)} />
          {err('link')}
        </div>
        <div className="field">
          <label htmlFor="f-note">What would you like to work on here?</label>
          <textarea className="input" maxLength={1200} required {...bind('note')} ref={(el) => void (refs.current.note = el)} />
          <div className="hintline">
            {err('note')}
            <span>{v.note.length} / 1200</span>
          </div>
        </div>
        <p className="fine">
          We use what you send only to consider you for roles, and delete it after 12 months unless you ask us to keep it. See our{' '}
          <Link to="/privacy">privacy policy</Link>.
        </p>
        <Trap />
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          Send application
        </button>
      </div>
      <div className="ok" role="status" aria-live="polite" tabIndex={-1} ref={okRef}>
        <div className="tick">
          <svg width="26" height="26" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </div>
        <h3 className="h3">Thanks, {done?.name}. It's with us.</h3>
        <p>
          Your application for <b style={{ fontWeight: 500 }}>{done?.role}</b> has reached the hiring team. A person will read it and reply within five working
          days.
        </p>
        <button className="btn ghost sm" type="button" style={{ marginTop: 22 }} onClick={again}>
          Send another
        </button>
      </div>
    </form>
  )
})
