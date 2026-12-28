// Step 1: the verified domains, the TXT record to add, and the live check
// that asks 8 resolvers around the world for it (the design's special moment).
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { errText } from '@/app/org/api'
import { ssoApi, useLiveSso } from './sso.api'
import { CHALLENGE, OLD_TOKEN, RESOLVERS, tokenFor, type Domain } from './sso.data'
import { CopyField, useTimers } from './parts'
import { Clock, Ok, Plus } from './icons'

type Rv = '' | 'ask' | 'ok' | 'miss' | 'bad'
const HINT = 'Just the domain, without https:// or www.'

export function Domains({
  doms,
  setDoms,
  loading,
  toast,
}: {
  doms: Domain[]
  setDoms: (fn: (d: Domain[]) => Domain[]) => void
  loading: boolean
  toast: (msg: string, undo?: () => void) => void
}) {
  const [adding, setAdding] = useState(false)
  const [value, setValue] = useState('')
  const [hint, setHint] = useState<{ err: boolean; text: string }>({ err: false, text: HINT })
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const inRef = useRef<HTMLInputElement>(null)
  const live = useLiveSso()

  const update = (n: string, patch: Partial<Domain>) => setDoms((ds) => ds.map((d) => (d.n === n ? { ...d, ...patch } : d)))

  const open = () => {
    setAdding(true)
    setTimeout(() => inRef.current?.focus(), 0)
  }
  const cancel = () => {
    setAdding(false)
    setValue('')
    setHint({ err: false, text: HINT })
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const v = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
    const bad = (text: string) => {
      setHint({ err: true, text })
      inRef.current?.focus()
    }
    if (!v) return bad('Enter a domain.')
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) return bad('That doesn\u2019t look like a domain. Try something like kirana.example.')
    if (doms.some((d) => d.n === v)) return bad(v + ' is already on the list.')
    if (/^(gmail|outlook|yahoo|hotmail|icloud)\./.test(v)) return bad('Personal email domains can\u2019t be verified. Use your company\u2019s domain.')
    const done = (extra?: Partial<Domain>) => {
      setDoms((ds) => [...ds, { n: v, ok: false, when: 'just now', ...extra }])
      setJustAdded(v)
      cancel()
      toast('Add the TXT record at your DNS host, then press Check now')
    }
    if (!live) return done()
    ssoApi.addDomain(live.ws, v).then(
      (r) => done({ id: r.id, token: r.token }),
      (err) => bad(errText(err)),
    )
  }
  const remove = (i: number) => {
    const d = doms[i]!
    if (d.ok && d.people) return toast(d.people + ' people sign in with ' + d.n + '. Move them to another domain first.')
    setDoms((ds) => ds.filter((x) => x.n !== d.n))
    // Live: the removal is sent once its Undo has gone, so Undo keeps the same record.
    let t: ReturnType<typeof setTimeout> | undefined
    if (live && d.id) {
      const id = d.id
      t = setTimeout(() => ssoApi.removeDomain(live.ws, id).catch((e) => toast(errText(e))), 5000)
    }
    toast('Removed ' + d.n, () => {
      clearTimeout(t)
      setDoms((ds) => [...ds.slice(0, i), d, ...ds.slice(i)])
    })
  }

  return (
    <section className="sec" id="domains" aria-labelledby="hDom">
      <div className="shead">
        <div className="tx">
          <h2 id="hDom">
            <span className="k">1</span>Domains
          </h2>
          <p>Add a TXT record to your DNS to prove the domain is yours. People with a verified address can only join through your sign-in, and nobody else can claim it.</p>
        </div>
        <button type="button" className="btn" onClick={open}>
          <Plus />
          Add domain
        </button>
      </div>
      <div className="card">
        {loading ? (
          [0, 1].map((i) => (
            <div className="dom" key={i}>
              <span className="gi sk" />
              <span style={{ display: 'grid', gap: 6 }}>
                <span className="sk" style={{ height: 14, width: 160 }} />
                <span className="sk" style={{ height: 10, width: 240 }} />
              </span>
              <span />
            </div>
          ))
        ) : doms.length ? (
          doms.map((d, i) =>
            d.ok ? (
              <div className="dom" key={d.n}>
                <span className="gi ok">
                  <Ok s={15} />
                </span>
                <span>
                  <b>{d.n}</b>
                  <small>
                    Verified {d.when} · {d.people} people use this address
                  </small>
                </span>
                <span className="rc">
                  <span className="tag ok">
                    <i />
                    Verified
                  </span>
                  <button type="button" className="btn sm ghost" aria-label={'Remove ' + d.n} onClick={() => remove(i)}>
                    Remove
                  </button>
                </span>
              </div>
            ) : (
              <Pending
                key={d.n}
                d={d}
                scroll={justAdded === d.n}
                onRemove={() => remove(i)}
                onTry={(tries) => update(d.n, { tries, err: false })}
                onVerified={() => {
                  update(d.n, { ok: true, when: 'just now', people: 0 })
                  toast(d.n + ' is verified. New sign-ups with this address join the workspace through your sign-in.')
                }}
              />
            ),
          )
        ) : (
          <div className="empty">No domains yet. Add the one in your work email addresses.</div>
        )}
      </div>
      <form className={cx('card', !adding && 'hidden')} noValidate style={{ padding: '16px 18px', display: 'grid', gap: 12 }} onSubmit={submit}>
        <div className="fld">
          <label htmlFor="domIn">Domain</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              ref={inRef}
              className={cx('inp mono', hint.err && 'bad')}
              id="domIn"
              placeholder="kirana-labs.example"
              autoComplete="off"
              style={{ flex: '1 1 240px' }}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <button className="btn pri" type="submit">
              Get the record
            </button>
            <button className="btn ghost" type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
          <span className={hint.err ? 'err' : 'hint'}>{hint.text}</span>
        </div>
      </form>
    </section>
  )
}

/** A domain still waiting for its record: the row, the record to add and the live check. */
function Pending({ d, scroll, onRemove, onTry, onVerified }: { d: Domain; scroll: boolean; onRemove: () => void; onTry: (tries: number) => void; onVerified: () => void }) {
  const [rv, setRv] = useState<Rv[]>(() => RESOLVERS.map(() => ''))
  const [pr, setPr] = useState<{ red?: boolean; node: ReactNode }>({ node: 'Not checked yet. Add the record at your DNS host, then check.' })
  const [checking, setChecking] = useState(false)
  const live = useLiveSso()
  const [tried, setTried] = useState(false)
  const { wait } = useTimers()
  const box = useRef<HTMLDivElement>(null)

  // A domain just added scrolls its record into view.
  useEffect(() => {
    if (!scroll) return
    const t = setTimeout(() => box.current?.scrollIntoView({ block: 'center' }), 60)
    return () => clearTimeout(t)
  }, [scroll])

  const check = async () => {
    setChecking(true)
    setPr({ node: `Asking each resolver for ${CHALLENGE}.${d.n}\u2026` })
    const tries = (d.tries ?? 0) + 1
    onTry(tries)
    // Live: the server asks the eight resolvers; the row then reveals each answer.
    let answers: Rv[] | null = null
    let verified = false
    if (live && d.id) {
      try {
        const r = await ssoApi.check(live.ws, d.id)
        answers = RESOLVERS.map((_, k) => r.resolvers[k]?.state ?? 'miss')
        verified = r.verified
      } catch (e) {
        setChecking(false)
        setPr({ red: true, node: errText(e) })
        return
      }
    }
    const sample = tries === 1 ? [0, 1, 4] : [0, 1, 2, 3, 4, 5, 6, 7]
    const result: Rv[] = answers ?? RESOLVERS.map((_, k) => (sample.includes(k) ? 'ok' : 'miss'))
    const seen = result.map((x, k) => (x === 'ok' ? k : -1)).filter((k) => k >= 0)
    let cur: Rv[] = RESOLVERS.map(() => '')
    setRv(cur)
    for (let k = 0; k < cur.length; k++) {
      cur = cur.map((c, j) => (j === k ? 'ask' : c))
      setRv(cur)
      await wait(240)
      cur = cur.map((c, j) => (j === k ? result[k]! : c))
      setRv(cur)
    }
    setChecking(false)
    setTried(true)
    if (answers && answers.includes('bad') && !verified) {
      setPr({
        red: true,
        node: (
          <>
            <b>An old value is there.</b> Replace it with the value above; there should be only one record with this name.
          </>
        ),
      })
      return
    }
    if (answers && !verified) {
      setPr({
        node: (
          <>
            <b>
              Seen in {seen.length} of {RESOLVERS.length} places.
            </b>{' '}
            Your record is on its way; most DNS hosts finish within the hour. We keep checking every 5 minutes and email you when it{'\u2019'}s done.
          </>
        ),
      })
      return
    }
    if (!answers && seen.length < 8) {
      setPr({
        node: (
          <>
            <b>Seen in {seen.length} of 8 places.</b> Your record is on its way; most DNS hosts finish within the hour. We keep checking every 5 minutes and email you when it{'\u2019'}s done.
          </>
        ),
      })
      return
    }
    setPr({
      node: (
        <>
          {seen.length < RESOLVERS.length ? <b>Seen in {seen.length} of {RESOLVERS.length} places, enough to be sure.</b> : <b>Seen everywhere.</b>} {d.n} is yours.
        </>
      ),
    })
    await wait(900)
    onVerified()
  }

  // The "Something failed" state: every resolver returns an old value.
  const shownRv = d.err ? RESOLVERS.map((): Rv => 'bad') : rv
  const shownPr = d.err
    ? {
        red: true,
        node: (
          <>
            Every resolver returns <code>{OLD_TOKEN}</code>, an old value. Replace it with the value above; there should be only one record with this name.
          </>
        ),
      }
    : pr

  return (
    <>
      <div className="dom">
        <span className="gi wait">
          <Clock />
        </span>
        <span>
          <b>{d.n}</b>
          <small>{d.err ? <span style={{ color: 'var(--del)' }}>We found a TXT record, but not ours</span> : 'Waiting for the TXT record · added ' + d.when}</small>
        </span>
        <span className="rc">
          <span className="tag warn">
            <i />
            Not verified
          </span>
          <button type="button" className="btn sm ghost" aria-label={'Remove ' + d.n} onClick={onRemove}>
            Remove
          </button>
        </span>
      </div>
      <div className="dnsbox" ref={box}>
        <div className="dnsrec">
          <span>Type</span>
          <code>TXT</code>
          <span>Name</span>
          <CopyField value={`${CHALLENGE}.${d.n}`} />
          <span>Value</span>
          <CopyField value={d.token ?? tokenFor(d.n)} />
        </div>
        <div className="probe">
          <div className="ph">
            <b>Live check</b>
            <small className="pmeta">We ask 8 public DNS resolvers around the world. Changes reach them at different speeds.</small>
            <span className="sp" />
            <button type="button" className="btn sm" disabled={checking} onClick={check}>
              {checking ? (
                <>
                  <span className="spin" />
                  Checking
                </>
              ) : tried ? (
                'Check again'
              ) : (
                'Check now'
              )}
            </button>
          </div>
          <div className="resolvers">
            {RESOLVERS.map(([city, ip], k) => (
              <div key={city} className={cx('rv', shownRv[k])}>
                <i />
                {city}
                <small>{ip}</small>
              </div>
            ))}
          </div>
          <div className={cx('pr', shownPr.red && 'r')}>{shownPr.node}</div>
        </div>
      </div>
    </>
  )
}
