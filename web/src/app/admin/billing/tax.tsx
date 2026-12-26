// Billing contacts and tax details: who gets invoices, the legal name,
// address and tax number (its format follows the country). Checked in the
// page and saved as sample data.
import { useEffect, useRef, useState } from 'react'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { COUNTRIES, OWNER_EMAIL, TAX, TAX0, type Country, type TaxForm } from './billing.data'

type Field = 'legal' | 'addr' | 'taxid'

export function TaxDetails({ resetKey, toast, save }: { resetKey: string; toast: (m: string) => void; save?: (f: TaxForm) => Promise<void> }) {
  const [f, setF] = useState<TaxForm>(TAX0)
  const [saved, setSaved] = useState<TaxForm>(TAX0)
  const [bad, setBad] = useState<Partial<Record<Field, boolean>>>({})
  const [newC, setNewC] = useState('')
  const [cErr, setCErr] = useState('')
  const [saving, setSaving] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const refs = { legal: useRef<HTMLInputElement>(null), addr: useRef<HTMLInputElement>(null), taxid: useRef<HTMLInputElement>(null) }
  useEffect(() => () => clearTimeout(timer.current), [])
  // A preview state starts from the saved sample.
  useEffect(() => {
    setF(TAX0)
    setSaved(TAX0)
    setBad({})
    setCErr('')
    setNewC('')
  }, [resetKey])

  const dirty = JSON.stringify(f) !== JSON.stringify(saved)
  const t = TAX[f.country]
  const edit = (k: keyof TaxForm, v: string) => {
    setF((o) => ({ ...o, [k]: v }))
    if (k === 'legal' || k === 'addr' || k === 'taxid') setBad((b) => ({ ...b, [k]: false }))
  }
  const addContact = () => {
    const v = newC.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(v)) return setCErr('Enter an email address like name@kirana.example.')
    if (f.contacts.includes(v)) return setCErr('Already on the list.')
    if (f.contacts.length >= 6) return setCErr('Up to 6 contacts. Use a shared address like finance@ for more people.')
    setF((o) => ({ ...o, contacts: [...o.contacts, v] }))
    setNewC('')
    setCErr('')
  }

  return (
    <div className="blk mt">
      <h2>Billing contacts and tax details</h2>
      <form
        className="card"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const tv = f.taxid.trim().toUpperCase()
          const b = { legal: f.legal.trim().length <= 2, addr: f.addr.trim().length <= 8, taxid: !t[2].test(tv) }
          setF((o) => ({ ...o, taxid: tv }))
          setBad(b)
          const first = (['legal', 'addr', 'taxid'] as Field[]).find((k) => b[k])
          if (first) return refs[first].current?.focus()
          setSaving(true)
          if (save) {
            const next = { ...f, taxid: tv }
            save(next).then(
              () => {
                setSaving(false)
                setSaved(next)
                toast('Billing details saved. They appear on the next invoice.')
              },
              (e: unknown) => {
                setSaving(false)
                toast(e instanceof Error ? e.message : 'The details didn’t save. Try again.')
              },
            )
            return
          }
          timer.current = setTimeout(
            () => {
              setSaving(false)
              setSaved({ ...f, taxid: tv })
              toast('Billing details saved. They appear on the January 1 invoice.')
            },
            reducedMotion() ? 0 : 800,
          )
        }}
      >
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="rl">
            <b>Who gets invoices and budget alerts</b>
            <small>Invoices, receipts and payment problems go to everyone here. They don’t need a seat.</small>
          </div>
          <div className="rc" style={{ flexDirection: 'column', alignItems: 'stretch', width: 'min(380px,100%)' }}>
            <div className="contacts">
              {f.contacts.map((c) => (
                <div key={c} className="ct">
                  <span className="mono">{c}</span>
                  {c === OWNER_EMAIL && <span className="tag">Owner</span>}
                  <button
                    type="button"
                    className="iconbtn"
                    aria-label={`Remove ${c}`}
                    disabled={f.contacts.length === 1}
                    style={f.contacts.length === 1 ? { opacity: 0.3 } : undefined}
                    onClick={() => f.contacts.length > 1 && setF((o) => ({ ...o, contacts: o.contacts.filter((x) => x !== c) }))}
                  >
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                      <path d="M4 4l8 8M12 4l-8 8" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
            <div className="addc">
              <input
                className={cx('inp mono', cErr && 'bad')}
                type="email"
                placeholder="name@kirana.example"
                aria-label="Add a billing contact"
                style={{ height: 34, fontSize: 13 }}
                value={newC}
                onChange={(e) => setNewC(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addContact()
                  }
                }}
              />
              <button type="button" className="btn sm" onClick={addContact}>
                Add
              </button>
            </div>
            {cErr && (
              <span className="err" style={{ fontSize: 12.5, color: 'var(--del)' }}>
                {cErr}
              </span>
            )}
          </div>
        </div>
        <div className="row" style={{ display: 'block' }}>
          <div className="form2">
            <div className="fld">
              <label htmlFor="bil-legal">Legal name</label>
              <input ref={refs.legal} className={cx('inp', bad.legal && 'bad')} id="bil-legal" value={f.legal} onChange={(e) => edit('legal', e.target.value)} />
              {bad.legal && <span className="err">Enter the name on your company registration.</span>}
            </div>
            <div className="fld">
              <label htmlFor="bil-country">Country</label>
              <select
                className="sel"
                id="bil-country"
                value={f.country}
                onChange={(e) => {
                  setF((o) => ({ ...o, country: e.target.value as Country, taxid: '' }))
                }}
              >
                {COUNTRIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="fld full">
              <label htmlFor="bil-addr">Billing address</label>
              <input ref={refs.addr} className={cx('inp', bad.addr && 'bad')} id="bil-addr" value={f.addr} onChange={(e) => edit('addr', e.target.value)} />
              {bad.addr && <span className="err">Enter the address that should appear on invoices.</span>}
            </div>
            <div className="fld">
              <label htmlFor="bil-taxid">{t[0]}</label>
              <input ref={refs.taxid} className={cx('inp mono', bad.taxid && 'bad')} id="bil-taxid" maxLength={20} value={f.taxid} onChange={(e) => edit('taxid', e.target.value)} />
              <span className="hint">{t[1]}</span>
              {bad.taxid && <span className="err">{t[3]}</span>}
            </div>
            <div className="fld">
              <label htmlFor="bil-po">Purchase order number</label>
              <input className="inp mono" id="bil-po" placeholder="Optional" value={f.po} onChange={(e) => edit('po', e.target.value)} />
              <span className="hint">Printed on invoices from the next one.</span>
            </div>
          </div>
        </div>
        <div className="savefoot">
          <small>{dirty ? 'Unsaved changes.' : 'Changes apply to the next invoice. Past invoices keep their details.'}</small>
          <button
            type="button"
            className="btn sm ghost"
            disabled={!dirty}
            onClick={() => {
              setF(saved)
              setBad({})
            }}
          >
            Undo changes
          </button>
          <button className="btn sm pri" disabled={!dirty || saving}>
            {saving ? (
              <>
                <span className="spin" />
                Saving
              </>
            ) : (
              'Save'
            )}
          </button>
        </div>
      </form>
    </div>
  )
}
