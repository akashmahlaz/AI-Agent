// Unsaved changes: the bar that rises from the bottom, and the review dialog
// with every change as before → after, its impact, and a reason for the
// audit log.
import { useState } from 'react'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { reducedMotion } from '@/app/ui-kit/cx'
import { GSIZE, ME, R, REPOS, type Policy, type Rich, type RuleId, type Val } from './policies.data'
import { cappedBy, valLabel } from './policies.logic'
import { RichText } from './bits'

export function SaveBar({ count, onDiscard, onReview }: { count: number; onDiscard: () => void; onReview: () => void }) {
  return (
    <div className={cx('savebar', count > 0 && 'on')} role="region" aria-label="Unsaved changes">
      <span className="d" />
      <span className="cnt">
        {count}
        {count === 1 ? ' unsaved change' : ' unsaved changes'}
      </span>
      <small>Already shown on the right</small>
      <button type="button" className="btn sm ghost" onClick={onDiscard}>
        Discard
      </button>
      <button type="button" className="btn sm pri" onClick={onReview}>
        Review and save
      </button>
    </div>
  )
}

interface Diff {
  key: string
  sc: string
  a: string
  b: string
  impact: Rich
}

const getv = (snap: Policy, sc: string, id: RuleId): Val | Record<string, string> | undefined =>
  sc === 'Workspace' ? (id === 'review' ? snap.RV : snap.WS[id]) : snap.GP[sc]?.[id]

/** Every unsaved change, before and after, with what it does. */
export function diffs(saved: Policy, pol: Policy, dirty: string[]): Diff[] {
  return dirty.flatMap((k): Diff[] => {
    const [sc = '', rid] = k.split('.') as [string, RuleId]
    const r = R[rid]
    const wsS = sc === 'Workspace'
    if (rid === 'review' && wsS)
      return REPOS.filter((rp) => saved.RV[rp] !== pol.RV[rp]).map((rp) => ({
        key: k + rp,
        sc: `Whole workspace · Review in ${rp}`,
        a: r.labels![saved.RV[rp]!]!,
        b: r.labels![pol.RV[rp]!]!,
        impact: pol.RV[rp] === 'none' ? ['Pull requests here will open with no person signing off.'] : ['Tasks in ', { mono: rp }, ' wait for that approval before the pull request opens.'],
      }))
    let a = getv(saved, sc, rid) as Val | undefined
    let b = getv(pol, sc, rid) as Val | undefined
    if (!wsS && rid !== 'review') {
      if (a === undefined) a = rid === 'protected' ? [] : saved.WS[rid]
      if (b === undefined) b = rid === 'protected' ? [] : pol.WS[rid]
    }
    if (rid === 'protected' && !wsS) {
      a = [...(pol.WS.protected as string[]), ...(a as string[])]
      b = [...(pol.WS.protected as string[]), ...(b as string[])]
    }
    let impact: Rich | null = null
    if (wsS && r.type === 'num') {
      const capped = cappedBy(pol, rid, b as number)
      if (capped.length) impact = [`${capped.join(' and ')} ${capped.length > 1 ? 'are' : 'is'} above the new ceiling and will be capped at ${b}.`]
    }
    if (rid === 'protected') {
      const added = (b as string[]).filter((x) => !(a as string[]).includes(x))
      if (added.length) impact = ['Agents already working toward ', { mono: added[0]! }, ' finish their task, but the pull request has to target another branch.']
    }
    if (rid === 'providers') {
      const gone = (a as string[]).filter((x) => !(b as string[]).includes(x))
      if (gone.length && (b as string[]).length) impact = [`Tasks that were using ${gone.join(', ')} switch to ${(b as string[])[0]} on their next step.`]
    }
    if (!impact) impact = [`Affects ${wsS ? `all ${ME.members} members` : GSIZE[sc] + ' members of ' + sc} from their next task.`]
    return [{ key: k, sc: `${wsS ? 'Whole workspace' : sc} · ${r.name}`, a: valLabel(r, a), b: valLabel(r, b), impact }]
  })
}

interface DialogProps {
  open: boolean
  items: Diff[]
  /** In the Error preview the first save meets a conflict, so that message can be reviewed. */
  conflict: boolean
  onClose: () => void
  onSaved: () => void
  /** The live workspace: saves for real; a clash rejects with the server's words. */
  save?: (reason: string) => Promise<void>
}

export function SaveDialog({ open, items, conflict, onClose, onSaved, save }: DialogProps) {
  const [errText, setErrText] = useState('Wei Chen saved a change to Platform a moment ago. Nothing of yours was lost. Save again to apply both.')
  const [why, setWhy] = useState('')
  const [bad, setBad] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(false)
  const [tries, setTries] = useState(0)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setWhy('')
      setBad(false)
      setSaving(false)
      setErr(false)
    }
  }
  const submit = (value: string) => {
    if (value !== 'save') return
    if (why.trim().length < 3) {
      setBad(true)
      document.getElementById('why')?.focus()
      return false
    }
    setSaving(true)
    if (save) {
      save(why.trim()).then(onSaved, (e: unknown) => {
        setErrText(e instanceof Error ? e.message : 'Something went wrong. Save again.')
        setErr(true)
        setSaving(false)
      })
      return false
    }
    setTimeout(
      () => {
        if (conflict && tries === 0) {
          setTries(1)
          setErr(true)
          setSaving(false)
          return
        }
        onSaved()
      },
      reducedMotion() ? 0 : 900,
    )
    return false
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      onSubmit={submit}
      noValidate
      title="Review policy changes"
      sub="They apply to new tasks as soon as you save. Running tasks finish under the old rules."
      left={`Saved as ${ME.name} · ${ME.role}`}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Back to editing
          </button>
          <button className="btn pri" value="save" disabled={saving}>
            {saving ? (
              <>
                <span className="spin" />
                Saving
              </>
            ) : err ? (
              'Save again'
            ) : (
              'Save changes'
            )}
          </button>
        </>
      }
    >
      <div className="diffs">
        {items.map((d) => (
          <div className="dfx" key={d.key}>
            <div className="sc">{d.sc}</div>
            <div className="ba">
              <span className="b4">{d.a}</span>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ color: 'var(--faint)' }} aria-hidden>
                <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />
              </svg>
              <span className="af">{d.b}</span>
            </div>
            <div className="impact">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ marginTop: 2 }} aria-hidden>
                <circle cx="8" cy="8" r="6" />
                <path d="M8 5v3.5M8 10.8v.1" />
              </svg>
              <span>
                <RichText r={d.impact} />
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="fld">
        <label htmlFor="why">Why are you making this change?</label>
        <textarea
          className={cx('inp', bad && 'bad')}
          id="why"
          rows={3}
          placeholder="For example: tighten Payments before the UPI launch"
          autoFocus
          value={why}
          onChange={(e) => {
            setWhy(e.target.value)
            if (e.target.value.trim().length >= 3) setBad(false)
          }}
        />
        {bad ? <span className="err">Add a short reason. Your team will see it in the audit log.</span> : <span className="hint">Saved with the change in the audit log, next to the before and after values.</span>}
      </div>
      {err && (
        <div className="errbox">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </svg>
          <span className="sp">{errText}</span>
        </div>
      )}
    </Dialog>
  )
}
