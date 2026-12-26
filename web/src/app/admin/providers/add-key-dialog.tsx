// "Add a company key": pick the provider, paste the key once, choose who may
// use it and its budget. Saving plays the sealing moment: the key turns into
// dots from the left until only its last four characters show. Nothing is
// sent anywhere; the check is simulated in the page.
import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { GROUPS, type GroupId } from '@/app/org/data'
import { CHECK, Glyph, LOCK } from './glyph'
import { ALLG, BUDGET_ACTIONS, PROVS, type BudgetAction, type CompanyKey, type ProvId } from './providers.data'

export type NewKey = Omit<CompanyKey, 'id'> & { secret?: string; url?: string; /** Dollars per million tokens, in and out, so spend can be counted. */ priceIn?: number; priceOut?: number }

export function AddKeyDialog({
  open,
  onClose,
  onAdd,
  check: checkLive,
  save: saveLive,
}: {
  open: boolean
  onClose: () => void
  onAdd: (k: NewKey) => void
  /** The live workspace: one tiny request through the server. */
  check?: (p: ProvId, key: string, url?: string) => Promise<{ ok: boolean }>
  /** The live workspace: checks and seals it on the server first; rejects with the reason. */
  save?: (k: NewKey) => Promise<void>
}) {
  const [saveErr, setSaveErr] = useState('')
  const [pick, setPick] = useState<ProvId>('an')
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [all, setAll] = useState(true)
  const [groups, setGroups] = useState<GroupId[]>([])
  const [bud, setBud] = useState('')
  const [at, setAt] = useState<BudgetAction>(BUDGET_ACTIONS[0])
  const [priceIn, setPriceIn] = useState('')
  const [priceOut, setPriceOut] = useState('')
  const [bad, setBad] = useState({ label: false, key: false, url: false })
  const [checking, setChecking] = useState(false)
  const [check, setCheck] = useState<'ok' | 'no' | null>(null)
  // The sealing moment: what the key box shows, and its lock label.
  const [seal, setSeal] = useState<{ shown: string; done: boolean } | null>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const labelRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) setTimeout(() => labelRef.current?.focus(), 30)
    return () => timers.current.forEach((t) => clearTimeout(t))
  }, [open])

  const valid = () => {
    const b = { label: !label.trim(), key: key.trim().length < 20, url: pick === 'kh' && !/^https:\/\/[^\s/]+\.[^\s]+/.test(url.trim()) }
    setBad(b)
    return !b.label && !b.key && !b.url
  }

  const runCheck = () => {
    if (key.trim().length < 20) return void valid()
    setChecking(true)
    if (checkLive) {
      checkLive(pick, key.trim(), pick === 'kh' ? url.trim() : undefined).then(
        (r) => {
          setChecking(false)
          setCheck(r.ok ? 'ok' : 'no')
        },
        () => {
          setChecking(false)
          setCheck('no')
        },
      )
      return
    }
    timers.current.push(
      setTimeout(
        () => {
          setChecking(false)
          setCheck(/bad|test|wrong/i.test(key) ? 'no' : 'ok')
        },
        reducedMotion() ? 10 : 1100,
      ),
    )
  }

  const save = () => {
    if (seal || !valid()) return
    if (saveLive && !sealedOk.current) {
      setSaveErr('')
      saveLive({ ...draft(key.trim().slice(-4)), secret: key.trim(), url: pick === 'kh' ? url.trim() : undefined }).then(
        () => {
          sealedOk.current = true
          save()
        },
        (e: unknown) => setSaveErr(e instanceof Error ? e.message : 'The key could not be saved.'),
      )
      return
    }
    const raw = key.trim()
    const tail = raw.slice(-4)
    const total = raw.length
    const step = Math.max(1, Math.ceil(total / 14))
    const fast = reducedMotion()
    let i = 0
    setSeal({ shown: raw, done: false })
    const tick = () => {
      i += step
      if (i >= total - 4) {
        setSeal({ shown: '••••••••••••' + tail, done: true })
        timers.current.push(setTimeout(() => finish(tail), fast ? 0 : 650))
        return
      }
      setSeal({ shown: '•'.repeat(i) + raw.slice(i), done: false })
      timers.current.push(setTimeout(tick, fast ? 0 : 45))
    }
    timers.current.push(setTimeout(tick, fast ? 0 : 45))
  }

  const sealedOk = useRef(false)
  const draft = (tail: string): NewKey => {
    const gs = all ? ALLG.slice() : groups
    return {
      p: pick,
      label: pick === 'kh' ? url.replace(/^https:\/\//, '').split('/')[0]! : label.trim(),
      tail,
      by: 'You',
      on: 'Today',
      groups: gs.length ? gs : ALLG.slice(),
      spend: 0,
      bud: +bud.replace(/[^\d]/g, '') || 0,
      priceIn: priceIn ? +priceIn : undefined,
      priceOut: priceOut ? +priceOut : undefined,
      req: 0,
      at,
      lat: 0,
      up: '—',
    }
  }
  const finish = (tail: string) => onAdd(draft(tail))

  const toggleGroup = (g: GroupId, on: boolean) => {
    const next = on ? [...groups, g] : groups.filter((x) => x !== g)
    setGroups(next)
    setAll(!next.length)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      noValidate
      title="Add a company key"
      sub="Paste it once. We seal it as soon as you save, and only the last four characters stay visible."
      onSubmit={() => {
        save()
        return false
      }}
      actions={
        <>
          <button className="btn" type="button" style={{ marginRight: 'auto' }} disabled={checking} onClick={runCheck}>
            {checking ? (
              <>
                <span className="spin" />
                Checking
              </>
            ) : (
              'Check the key'
            )}
          </button>
          <button className="btn" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn pri" type="submit" value="save" disabled={!!seal}>
            Save and seal
          </button>
        </>
      }
    >
      <div className="fld">
        <span className="lb">Provider</span>
        <div className="provs" role="radiogroup" aria-label="Provider">
          {(Object.keys(PROVS) as ProvId[]).map((p) => (
            <button
              key={p}
              type="button"
              className="prov"
              role="radio"
              aria-checked={p === pick}
              onClick={() => {
                setPick(p)
                setCheck(null)
              }}
            >
              <Glyph p={p} sm />
              <span>
                {PROVS[p].n}
                <small>{p === 'kh' ? 'Any server that speaks the OpenAI-style API' : PROVS[p].d}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="f2">
        <div className="fld">
          <label htmlFor="aLabel">Label</label>
          <input ref={labelRef} className={cx('inp', bad.label && 'bad')} id="aLabel" placeholder="e.g. production" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
          {bad.label && <span className="err">Give it a label people will recognise.</span>}
        </div>
        {pick === 'kh' && (
          <div className="fld">
            <label htmlFor="aUrl">Endpoint address</label>
            <input
              className={cx('inp mono', bad.url && 'bad')}
              id="aUrl"
              placeholder="https://inference.kirana.example/v1"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            {bad.url && <span className="err">Use an https address.</span>}
          </div>
        )}
      </div>
      <div className="fld">
        <label htmlFor="aKey">Key</label>
        <div className="seal">
          <input
            className={cx('inp mono', bad.key && 'bad')}
            id="aKey"
            type={seal ? 'text' : 'password'}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the key"
            disabled={!!seal}
            value={seal ? seal.shown : key}
            onChange={(e) => setKey(e.target.value)}
          />
          <span className="lock">
            {seal ? (
              seal.done ? (
                <>
                  {CHECK}sealed
                </>
              ) : (
                'sealing'
              )
            ) : (
              <>
                {LOCK}write-only
              </>
            )}
          </span>
        </div>
        {bad.key && <span className="err">That doesn't look like a full key.</span>}
        {/* the check's answer (an empty box until then, as designed) */}
        <div>
        {saveErr && (
          <div className="errbox" role="alert">
            <span className="sp">{saveErr}</span>
          </div>
        )}
        {check === 'no' && (
          <div className="errbox" style={{ marginTop: 8, padding: '10px 12px', fontSize: 13 }}>
            {PROVS[pick].n} rejected this key: invalid or revoked. Nothing was saved.
          </div>
        )}
        {check === 'ok' && (
          <div className="okbox" style={{ marginTop: 8 }}>
            {CHECK}
            <span>{PROVS[pick].n} accepted it. It can serve the Deep, Balanced and Fast routes. We sent one tiny request and kept nothing.</span>
          </div>
        )}
        </div>
      </div>
      <div className="fld">
        <span className="lb">Who may use it</span>
        <div className="gchk">
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                setAll(e.target.checked)
                if (e.target.checked) setGroups([])
              }}
            />
            All groups
          </label>
          {GROUPS.map((g) => (
            <label key={g.id}>
              <input type="checkbox" checked={groups.includes(g.id)} onChange={(e) => toggleGroup(g.id, e.target.checked)} />
              {g.n}
            </label>
          ))}
        </div>
      </div>
      <div className="f2">
        <div className="fld">
          <label htmlFor="aBud">Monthly budget</label>
          <input
            className="inp mono"
            id="aBud"
            inputMode="numeric"
            placeholder="$2,000"
            value={bud}
            onChange={(e) => {
              const n = e.target.value.replace(/[^\d]/g, '')
              setBud(n ? '$' + (+n).toLocaleString('en-US') : '')
            }}
          />
          <span className="hint">Leave empty for no limit.</span>
        </div>
        <div className="fld">
          <label htmlFor="aAt">At the budget</label>
          <select className="sel" id="aAt" value={at} onChange={(e) => setAt(e.target.value as BudgetAction)}>
            {BUDGET_ACTIONS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="f2">
        <div className="fld">
          <label htmlFor="aPin">Price in, per million tokens</label>
          <input className="inp mono" id="aPin" inputMode="decimal" placeholder="$3.00" value={priceIn} onChange={(e) => setPriceIn(e.target.value.replace(/[^\d.]/g, ''))} />
          <span className="hint">What the provider charges you, so spend counts against the budget.</span>
        </div>
        <div className="fld">
          <label htmlFor="aPout">Price out, per million tokens</label>
          <input className="inp mono" id="aPout" inputMode="decimal" placeholder="$15.00" value={priceOut} onChange={(e) => setPriceOut(e.target.value.replace(/[^\d.]/g, ''))} />
        </div>
      </div>
    </Dialog>
  )
}
