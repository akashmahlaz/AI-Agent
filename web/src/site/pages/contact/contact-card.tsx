import { Link } from '@tanstack/react-router'
import { useRef, useState, type FormEvent } from 'react'
import { formError, sendForm, useFormTicket } from '@/site/live'
import { Trap, trapValue } from '@/site/trap'
import { PATHS, SIZES, TOPICS, URGENCY, type Field, type PathKey } from './contact.data'

type Values = Record<Field, string>
const EMPTY: Values = { name: '', email: '', company: '', size: '', topic: '', task: '', urgency: 'slowing', pub: '', deadline: '', msg: '' }
const ORDER: Field[] = ['name', 'email', 'company', 'size', 'topic', 'task', 'pub', 'deadline', 'msg']
const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)
const WORK_EMAIL = 'A work email helps us find your team. Use a personal one only if you must.'

type Receipt = { ref: string; title: string; read: string; eta: string; email: string; time: string; msg: string }

/** The routing slip, the form for the chosen path, and the receipt once it's sent. */
export function ContactCard({ path }: { path: PathKey }) {
  const c = PATHS[path]
  const [v, setV] = useState<Values>(EMPTY)
  const [errs, setErrs] = useState<Partial<Record<Field, string>>>({})
  const [warned, setWarned] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [busy, setBusy] = useState(false)
  const ticket = useFormTicket()
  const sent = receipt !== null
  const [shownPath, setShownPath] = useState(path)
  const refs = useRef<Partial<Record<Field, HTMLElement | null>>>({})
  const receiptRef = useRef<HTMLDivElement>(null)

  // Errors belong to one path, so switching paths clears them. Picking a path
  // after sending starts a new message.
  if (shownPath !== path) {
    setShownPath(path)
    setErrs({})
    if (sent) {
      setV(EMPTY)
      setWarned(false)
      setReceipt(null)
    }
  }

  const t = (k: Field) => v[k].trim()
  const ready = (k: Field) => (k === 'email' ? emailOk(t('email')) : k === 'msg' ? t('msg').length >= 20 : t(k).length > 0)
  const n = c.need.filter(ready).length

  const set = (k: Field, value: string) => {
    setV((old) => ({ ...old, [k]: value }))
    setErrs((e) => ({ ...e, [k]: undefined }))
  }
  const bind = (k: Field) => ({
    id: `c-${k}`,
    name: k,
    value: v[k],
    'aria-invalid': errs[k] ? true : undefined,
    'aria-describedby': errs[k] ? `e-${k}` : undefined,
    ref: (el: HTMLElement | null) => void (refs.current[k] = el),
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
    const found: Partial<Record<Field, string>> = {}
    if (t('name').length < 2) found.name = 'Please tell us your name.'
    if (!emailOk(t('email'))) found.email = 'Enter an email address like name@example.com.'
    if (path === 'sales') {
      if (!t('company')) found.company = 'Which company are you with?'
      if (/@(gmail|yahoo|outlook|hotmail|icloud|proton)\./i.test(t('email')) && !found.email) found.email = WORK_EMAIL
    }
    if (path === 'support') {
      if (!t('topic')) found.topic = 'Choose the closest topic.'
      if (t('task') && !/^T-\d{3,}$/i.test(t('task')) && !/^https?:\/\//.test(t('task'))) found.task = 'Use a task ID like T-48213, or paste the task link.'
    }
    if (path === 'press') {
      if (!t('pub')) found.pub = 'Which publication or show is this for?'
      if (t('deadline') && new Date(t('deadline') + 'T23:59:59') < new Date()) found.deadline = 'That date has passed. Choose today or later.'
    }
    if (t('msg').length < 20) found.msg = `A little more detail, please (${20 - t('msg').length} more characters).`
    if (/(sk-|ghp_|github_pat_|-----BEGIN)/.test(t('msg'))) found.msg = 'This looks like it contains a key or token. Please remove it: we never need it.'
    // A task's own link from the app (/chat/<id>) counts as a task link too.
    if (found.task && /^\/chat\/[0-9a-f-]{36}$/i.test(t('task'))) delete found.task
    // The personal email check is a soft warning: it lets the message through on a second try.
    if (found.email === WORK_EMAIL) {
      if (warned) delete found.email
      else setWarned(true)
    }
    setErrs(found)
    const first = ORDER.find((k) => found[k])
    if (first) return refs.current[first]?.focus()
    // The server issues the reference, routes security reports to the security team and repeats these checks.
    setBusy(true)
    try {
      const body: Record<string, unknown> = { path, name: t('name'), email: t('email'), msg: t('msg') }
      if (path === 'sales') Object.assign(body, { company: t('company'), size: t('size') || undefined })
      if (path === 'support') Object.assign(body, { topic: t('topic'), task: t('task') || undefined, urgency: v.urgency })
      if (path === 'press') Object.assign(body, { pub: t('pub'), deadline: t('deadline') || undefined })
      const r = await sendForm<{ reference: string; receivedAt: string; team: string }>('/contact/messages', body, await ticket(), trapValue(form))
      const team = r.team === 'security' ? 'security team' : c.team.toLowerCase()
      setReceipt({
        ref: r.reference,
        title: `Thanks, ${t('name').split(' ')[0]}. It's with the ${team}.`,
        read: `Someone from the ${team} will read it in full.`,
        eta: c.etaLong,
        email: t('email'),
        time: new Date(r.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        msg: t('msg'),
      })
      requestAnimationFrame(() => receiptRef.current?.focus())
    } catch (err) {
      const fe = formError(err)
      const k = (ORDER as string[]).includes(fe.field ?? '') ? (fe.field as Field) : 'msg'
      setErrs({ [k]: fe.message })
      refs.current[k]?.focus()
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setV(EMPTY)
    setWarned(false)
    setErrs({})
    setReceipt(null)
  }

  const name = t('name')
  const show = (p: PathKey) => (path === p ? 'show' : '')

  return (
    <div className={sent ? 'card sent' : 'card'}>
      <div className="slip" aria-hidden="true">
        <span className="k">{sent ? 'Delivered' : 'Routing slip'}</span>
        <div className="route">
          <div className="end">
            <span className="av me">{name ? name[0]!.toUpperCase() : '?'}</span>
            <div>
              <b>{name || 'You'}</b>
              <small>{t('email') || 'your email'}</small>
            </div>
          </div>
          <div className="line">
            <i />
          </div>
          <div className="end r">
            <div>
              <b>{c.team}</b>
              <small>Replies in {c.eta}</small>
            </div>
            <span className="av" style={{ background: c.icon.bg }}>
              {c.av}
            </span>
          </div>
        </div>
        <div className="meter">
          {c.need.map((k, i) => (
            <span key={k} className={i < n ? 'on' : undefined} />
          ))}
        </div>
        <div className="meta">
          <span>{n === c.need.length ? 'Ready to send' : `${n} of ${c.need.length} ready`}</span>
          <span>Read by a person, not a bot</span>
        </div>
      </div>

      <form noValidate onSubmit={submit}>
        <div className="two">
          <div className="field">
            <label htmlFor="c-name">Your name</label>
            <input className="input" autoComplete="name" required {...bind('name')} />
            {err('name')}
          </div>
          <div className="field">
            <label htmlFor="c-email">{c.email}</label>
            <input className="input" type="email" autoComplete="email" required {...bind('email')} />
            {err('email')}
          </div>
        </div>

        <div className={'two ' + show('sales')} data-for="sales">
          <div className="field">
            <label htmlFor="c-company">Company</label>
            <input className="input" autoComplete="organization" {...bind('company')} />
            {err('company')}
          </div>
          <div className="field">
            <label htmlFor="c-size">Engineering team size</label>
            <select className="input" {...bind('size')}>
              <option value="">Choose a size</option>
              {SIZES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {err('size')}
          </div>
        </div>

        <div className={'two ' + show('support')} data-for="support">
          <div className="field">
            <label htmlFor="c-topic">Topic</label>
            <select className="input" {...bind('topic')}>
              <option value="">Choose a topic</option>
              {TOPICS.map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
            {err('topic')}
          </div>
          <div className="field">
            <label htmlFor="c-task">
              Task link or ID{' '}
              <span className="muted" style={{ fontWeight: 400 }}>
                (optional)
              </span>
            </label>
            <input className="input" placeholder="T-48213 or a link" autoComplete="off" {...bind('task')} />
            {err('task')}
          </div>
        </div>
        <fieldset data-for="support" className={show('support')}>
          <legend>How much is this affecting you?</legend>
          <div className="seg">
            {URGENCY.map(([val, label, note]) => (
              <label key={val}>
                <input type="radio" name="urgency" value={val} checked={v.urgency === val} onChange={() => set('urgency', val)} />
                <span>
                  {label}
                  <small>{note}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className={'note ' + show('support')} data-for="support" hidden={v.topic !== 'security'}>
          Reporting a vulnerability? Please read our{' '}
          <Link to="/security" hash="disclosure">
            disclosure policy
          </Link>{' '}
          first, and leave out any customer data. Security reports reach our security team directly.
        </p>

        <div className={'two ' + show('press')} data-for="press">
          <div className="field">
            <label htmlFor="c-pub">Publication</label>
            <input className="input" {...bind('pub')} />
            {err('pub')}
          </div>
          <div className="field">
            <label htmlFor="c-deadline">Your deadline</label>
            <input className="input" type="date" {...bind('deadline')} />
            {err('deadline')}
          </div>
        </div>

        <div className="field">
          <label htmlFor="c-msg">{c.msg}</label>
          <textarea className="input" maxLength={2000} required {...bind('msg')} />
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
            {err('msg')}
            <span className="cnt">{t('msg').length} / 2000</span>
          </div>
        </div>

        <div className="foot">
          <p>
            We'll use your details only to answer this message. See our <Link to="/privacy">privacy policy</Link>.
          </p>
          <Trap />
          <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
            {c.btn}
          </button>
        </div>
      </form>

      <div className="receipt" role="status" aria-live="polite" tabIndex={-1} ref={receiptRef}>
        <div className="ref">
          <span className="eyebrow">Your reference</span>
          <b>{receipt?.ref}</b>
        </div>
        <h2>{receipt?.title}</h2>
        <ol className="tl">
          <li className="done">
            <span>
              <b>Received</b>
              <span>Your message is in the queue for the right team.</span>
            </span>
            <small>{receipt?.time}</small>
          </li>
          <li>
            <span>
              <b>Read by a person</b>
              <span>{receipt?.read}</span>
            </span>
            <small>{receipt?.eta}</small>
          </li>
          <li>
            <span>
              <b>
                Reply to <span style={{ color: 'var(--ink)' }}>{receipt?.email}</span>
              </b>
              <span>Keep your reference handy if you write again.</span>
            </span>
            <small>by email</small>
          </li>
        </ol>
        <p className="eyebrow" style={{ marginTop: 4 }}>
          Your message
        </p>
        <div className="copy">{receipt?.msg}</div>
        <button
          className="btn ghost sm"
          type="button"
          style={{ marginTop: 20 }}
          onClick={() => {
            reset()
            requestAnimationFrame(() => refs.current.name?.focus())
          }}
        >
          Write another message
        </button>
      </div>
    </div>
  )
}
