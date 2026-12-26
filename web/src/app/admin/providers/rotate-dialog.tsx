// "Rotate a key" in three steps: paste the new key, watch the hand-over (the
// old key drains its running tasks while the new one takes all new work),
// done. Its own <dialog> because the step line sits above the title, which
// the kit dialog's head doesn't have room for; it behaves the same way.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { SealedValue } from '@/app/ui-kit/chips'
import { LOCK } from './glyph'
import { PROVS, keyName, type CompanyKey } from './providers.data'

export function RotateDialog({
  target,
  running,
  onClose,
  onRotated,
  rotate,
}: {
  /** The key being rotated; null when closed. */
  target: CompanyKey | null
  /** Tasks on it right now (at least 3 drain, as designed). */
  running: number
  onClose: () => void
  onRotated: (id: string, tail: string) => void
  /** The live workspace: the new key is checked and takes new work on the server first. */
  rotate?: (id: string, key: string) => Promise<void>
}) {
  const [err, setErr] = useState('')
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const open = target != null
  // The key as it was when the dialog opened (its tail changes when it's done).
  const [k, setK] = useState<CompanyKey | null>(null)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [val, setVal] = useState('')
  const [bad, setBad] = useState(false)
  const [nt, setNt] = useState('')
  const [drain, setDrain] = useState({ total: 3, n: 3, m: 0 })
  const input = useRef<HTMLInputElement>(null)
  const rotating = useRef(false)
  const timer = useRef<ReturnType<typeof setInterval>>(undefined)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      setK(target)
      setStep(1)
      setVal('')
      setBad(false)
      d.showModal()
      setTimeout(() => input.current?.focus(), 30)
    }
    if (!open && d.open) d.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => () => clearInterval(timer.current), [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!k) return
    if (step === 3) return onClose()
    if (step === 2) return
    const v = val.trim()
    if (v.length < 20) return setBad(true)
    if (rotate && !rotating.current) {
      rotating.current = true
      setErr('')
      rotate(k.id, v).then(
        () => submit(e),
        (x: unknown) => {
          rotating.current = false
          setErr(x instanceof Error ? x.message : 'The new key could not be checked.')
        },
      )
      return
    }
    rotating.current = false
    const total = Math.max(running, 3)
    const tail = v.slice(-4)
    setNt(tail)
    setStep(2)
    let n = total
    let m = 0
    setDrain({ total, n, m })
    timer.current = setInterval(
      () => {
        if (n > 0) n--
        m++
        setDrain({ total, n, m })
        if (n === 0 && m >= total + 3) {
          clearInterval(timer.current)
          setStep(3)
          onRotated(k.id, tail)
        }
      },
      reducedMotion() ? 20 : Math.max(90, Math.round(4200 / (total + 3))),
    )
  }

  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose}>
      {k && (
        <form method="dialog" onSubmit={submit} noValidate>
          <div className="dh">
            <div className="steps3">
              {['1 New key', '2 Hand over', '3 Done'].map((s, i) => (
                <span key={s} className={cx(i === step - 1 && 'on')}>
                  {s}
                </span>
              ))}
            </div>
            <h3 id={id} style={{ marginTop: 10 }}>
              Rotate {keyName(k)}
            </h3>
            <p>Both keys work side by side for a moment: new tasks use the new key, running tasks finish on the old one. Then the old one is retired here.</p>
          </div>
          <div className="db">
            {step === 1 ? (
              <>
                <div className="fld">
                  <label htmlFor="rKey">New key from {PROVS[k.p].n}</label>
                  <div className="seal">
                    <input
                      ref={input}
                      className={cx('inp mono', bad && 'bad')}
                      id="rKey"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="Paste the new key"
                      value={val}
                      onChange={(e) => setVal(e.target.value)}
                    />
                    <span className="lock">{LOCK}write-only</span>
                  </div>
                  {bad && <span className="err">That doesn't look like a full key.</span>}
                  {err && <span className="err">{err}</span>}
                </div>
                <div className="kv" style={{ fontSize: 13, color: 'var(--soft)' }}>
                  Replaces <SealedValue tail={k.tail} />, added by {k.by} on {k.on}. Budget, groups and place in the relay stay the same.
                </div>
              </>
            ) : (
              <div className="drain">
                <div className="dk old">
                  <span>
                    <b>Old key</b> <SealedValue tail={k.tail} />
                  </span>
                  <span className="cnt">{drain.n}</span>
                  <div className="bar">
                    <i style={{ width: `${(drain.n / drain.total) * 100}%` }} />
                  </div>
                  <small>
                    {step === 3 ? (
                      <>
                        Retired here. <b style={{ color: 'var(--ink)', fontWeight: 500 }}>Revoke it in your {PROVS[k.p].n} account too</b>; we can’t do that for you.
                      </>
                    ) : (
                      `${drain.total} running tasks finishing their current step. No new work.`
                    )}
                  </small>
                </div>
                <div className="dk nw">
                  <span>
                    <b>New key</b> <SealedValue tail={nt} />
                  </span>
                  <span className="cnt">{drain.m}</span>
                  <div className="bar">
                    <i style={{ width: `${Math.min(100, (drain.m / (drain.total + 3)) * 100)}%` }} />
                  </div>
                  <small>{step === 3 ? 'All work is on the new key. Nothing restarted.' : 'Every new task and every next step goes here.'}</small>
                </div>
              </div>
            )}
          </div>
          <div className="df">
            <span className="lft">{step === 1 ? 'Running tasks are never cut off.' : step === 2 ? 'You can close this. It keeps going.' : 'Logged in the audit log.'}</span>
            {step === 1 && (
              <button className="btn" type="button" onClick={onClose}>
                Cancel
              </button>
            )}
            <button className="btn pri" type="submit" disabled={step === 2}>
              {step === 1 ? 'Start hand-over' : step === 2 ? 'Handing over…' : 'Done'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
