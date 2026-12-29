// Exceptions: one rule loosened for one person, until a date. The table, the
// "End now?" confirm, and the dialog that adds one (checked against the
// person's groups and the workspace ceiling).
import { useState } from 'react'
import { Avatar } from '@/app/ui-kit/avatar'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { ME, P, PEOPLE, R, TODAY, type Exception, type Policy } from './policies.data'

/** The dialog's first person: the design's, or the live workspace's first who can have one. */
const firstPerson = () => PEOPLE.find((q) => q.name === 'Lucía Fernández')?.id ?? PEOPLE.find((q) => q.role !== 'Owner' && q.role !== 'Viewer')?.id ?? ME.id
import { fmtDate, groupVal } from './policies.logic'
import { ICON, Skel } from './bits'

export function ExceptionsBlock({ X, loading, onAdd, onEnd }: { X: Exception[]; loading: boolean; onAdd: () => void; onEnd: (x: Exception) => void }) {
  const [revoking, setRevoking] = useState<number | string | null>(null)
  return (
    <div className="blk">
      <h2>
        Exceptions <small>{X.length ? X.length + ' active' : ''}</small>
        <span className="sp" />
        <button type="button" className="btn sm" onClick={onAdd}>
          {ICON.plus}
          Add an exception
        </button>
      </h2>
      <div className="card">
        {loading ? (
          <div className="ruleskel">
            <Skel h={14} w="60%" />
          </div>
        ) : !X.length ? (
          <div className="empty">
            <b>No exceptions</b>Everyone follows their groups' rules. Add one when someone needs more room for a while.
          </div>
        ) : (
          <table className="tbl xr">
            <thead>
              <tr>
                <th>Person and rule</th>
                <th className="hide-s">Reason</th>
                <th>Until</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {X.map((x) => {
                const p = P[x.person]!
                const r = R[x.rule]
                return (
                  <tr key={x.id}>
                    <td>
                      <div className="who">
                        <Avatar name={p.name} size="sm" />
                        <span>
                          {p.first} · {r.name.toLowerCase()} <b style={{ fontWeight: 500 }}>
                            {x.value} {r.unit}
                          </b>
                          <small>Granted by {x.by}</small>
                        </span>
                      </div>
                    </td>
                    <td className="hide-s" style={{ color: 'var(--soft)' }}>
                      {x.why}
                    </td>
                    <td>
                      <span className="until">{fmtDate(x.until)}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {revoking === x.id ? (
                        <span className="confirm">
                          End now?
                          <button
                            type="button"
                            className="btn sm red"
                            onClick={() => {
                              setRevoking(null)
                              onEnd(x)
                            }}
                          >
                            End
                          </button>
                          <button type="button" className="btn sm ghost" onClick={() => setRevoking(null)}>
                            Keep
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="btn sm ghost" onClick={() => setRevoking(x.id)}>
                          End
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
type Errs = Partial<Record<'xv' | 'xu' | 'xw', string>>

/** The "Add an exception" dialog. Opens on Lucía Fernández and Tasks at once, as designed. */
export function ExceptionDialog({ open, pol, groupsOf, onClose, onAdd }: { open: boolean; pol: Policy; groupsOf: (id: string) => string[]; onClose: () => void; onAdd: (x: Exception) => void }) {
  const [picked, setPerson] = useState(firstPerson)
  const [rule, setRule] = useState<Exception['rule']>('personTasks')
  const [val, setVal] = useState('')
  const [until, setUntil] = useState('')
  const [why, setWhy] = useState('')
  const [errs, setErrs] = useState<Errs>({})
  const [wasOpen, setWasOpen] = useState(false)
  // A fresh form every time it opens.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPerson(firstPerson())
      setRule('personTasks')
      setVal('')
      setUntil('')
      setWhy('')
      setErrs({})
    }
  }
  const r = R[rule]
  // The list of people changes when the live workspace loads, also while this is closed.
  const person = P[picked] ? picked : firstPerson()
  const p = P[person] ?? ME
  const groups = groupsOf(person)
  const grp = groupVal(pol, groups, rule)
  const ws = pol.WS[rule] as number

  const submit = (value: string) => {
    if (value !== 'ok') return
    const v = +val
    const e: Errs = {}
    if (!val || !Number.isFinite(v)) e.xv = `Enter a number of ${r.unit}.`
    else if (v > ws) e.xv = `Exceptions loosen a group rule, never the workspace. The workspace allows up to ${ws}.`
    else if (v <= grp) e.xv = `${p.first} already has ${grp}. An exception has to give more room.`
    else if (r.step && v % r.step) e.xv = 'Use steps of 15 minutes.'
    const days = until ? (new Date(until + 'T00:00:00').getTime() - TODAY.getTime()) / 864e5 : NaN
    if (!until) e.xu = 'Pick an end date.'
    else if (days < 1) e.xu = 'Pick a date after today.'
    else if (days > 90) e.xu = 'Exceptions last 90 days at most.'
    if (!why.trim()) e.xw = 'Add a reason. It shows in the audit log and to the person.'
    setErrs(e)
    if (Object.keys(e).length) return false
    onAdd({ id: Date.now(), person, rule, value: v, until, by: ME.name, why: why.trim() })
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onSubmit={submit}
      noValidate
      title="Add an exception"
      sub="Loosen one rule for one person, for a while. It can never go past the workspace."
      left={groups[0] ? `${p.first} and the ${groups[0]} lead are told when it ends.` : `${p.first} is told when it ends.`}
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="ok">
            Add exception
          </button>
        </>
      }
    >
      <div className="form2">
        <div className="fld">
          <label htmlFor="xp">Person</label>
          <select className="sel" id="xp" value={person} onChange={(e) => setPerson(e.target.value)}>
            {PEOPLE.filter((q) => q.role !== 'Owner' && q.role !== 'Viewer').map((q) => (
              <option value={q.id} key={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </div>
        <div className="fld">
          <label htmlFor="xr">Rule</label>
          <select className="sel" id="xr" value={rule} onChange={(e) => setRule(e.target.value as Exception['rule'])}>
            <option value="personTasks">Tasks at once</option>
            <option value="taskTime">Task length</option>
          </select>
        </div>
        <div className="fld">
          <label htmlFor="xv">
            {r.name} ({r.unit})
          </label>
          <input className={cx('inp mono', errs.xv && 'bad')} id="xv" type="number" min={1} step={r.step || 1} inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} />
          <span className="hint">
            {p.first}'s groups allow {grp}. The workspace allows up to {ws}.
          </span>
          {errs.xv && <span className="err">{errs.xv}</span>}
        </div>
        <div className="fld">
          <label htmlFor="xu">Until</label>
          <input
            className={cx('inp', errs.xu && 'bad')}
            id="xu"
            type="date"
            value={until}
            min={iso(new Date(TODAY.getTime() + 864e5))}
            max={iso(new Date(TODAY.getTime() + 90 * 864e5))}
            onChange={(e) => setUntil(e.target.value)}
          />
          <span className="hint">At most 90 days. It ends on its own.</span>
          {errs.xu && <span className="err">{errs.xu}</span>}
        </div>
        <div className="fld full">
          <label htmlFor="xw">Reason</label>
          <input className={cx('inp', errs.xw && 'bad')} id="xw" placeholder="For example: database migration rehearsal" value={why} onChange={(e) => setWhy(e.target.value)} />
          {errs.xw && <span className="err">{errs.xw}</span>}
        </div>
      </div>
    </Dialog>
  )
}
