// Edit one group's budget: monthly hours, alerts and what happens at the budget.
import { useState } from 'react'
import { fmt } from '@/app/org/data'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { G2, POOLH, RULES, type BGroup, type Budget, type Budgets, type Rule } from './billing.data'

export function BudgetDialog({ g, B, onClose, onSave }: { g: BGroup; B: Budgets; onClose: () => void; onSave: (b: Budget) => void }) {
  const [hours, setHours] = useState(String(B[g.id].budget))
  const [alerts, setAlerts] = useState<number[]>(B[g.id].alerts)
  const [rule, setRule] = useState<Rule>(B[g.id].rule)
  const [err, setErr] = useState('')
  const v = +hours
  const others = G2.filter((x) => x.id !== g.id).reduce((a, x) => a + B[x.id].budget, 0)
  const sum = others + (v || 0)
  return (
    <Dialog
      open
      onClose={onClose}
      noValidate
      title={`${g.n} budget`}
      sub={`${g.n} has used ${fmt(g.used)} hours this month. ${g.lead} leads it.`}
      left="Saved in the audit log."
      actions={
        <>
          <button className="btn" value="cancel" formNoValidate>
            Cancel
          </button>
          <button className="btn pri" value="ok">
            Save budget
          </button>
        </>
      }
      onSubmit={(value) => {
        if (value !== 'ok') return
        if (hours === '' || !Number.isFinite(v) || v < 50) {
          setErr('Set at least 50 hours. To stop a group\u2019s tasks entirely, use Policies.')
          return false
        }
        if (v > POOLH * 2) {
          setErr(`That\u2019s more than twice the whole pool. Use ${fmt(POOLH * 2)} hours or less.`)
          return false
        }
        onSave({ budget: v, alerts: [50, 80, 100].filter((a) => alerts.includes(a)), rule })
      }}
    >
      <div className="fld">
        <label htmlFor="bil-bH">Monthly budget</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input className={cx('inp mono', err && 'bad')} id="bil-bH" type="number" min="0" step="50" style={{ width: 140 }} value={hours} onChange={(e) => setHours(e.target.value)} />
          <span style={{ color: 'var(--soft)' }}>hours</span>
          <span className="muted" style={{ fontSize: 12.5 }}>
            {v ? `${Math.round((v / POOLH) * 100)}% of the pool` : ''}
          </span>
        </div>
        <span className="hint">
          {!v ? (
            ''
          ) : v < g.used ? (
            <span style={{ color: 'var(--warn)' }}>Below the {fmt(g.used)} hours already used. The rule below applies right away.</span>
          ) : sum > POOLH ? (
            `Budgets now add up to ${fmt(sum)} hours, more than the ${fmt(POOLH)} pooled. That’s allowed. Hours past the pool bill at $0.25.`
          ) : (
            `All budgets add up to ${fmt(sum)} of ${fmt(POOLH)} hours. ${fmt(POOLH - sum)} stay shared.`
          )}
        </span>
        {err && <span className="err">{err}</span>}
      </div>
      <div className="fld">
        <span className="lb">Send an alert at</span>
        <div className="bal" style={{ display: 'flex', gap: 16, fontSize: 13.5 }}>
          {[50, 80, 100].map((a) => (
            <label key={a}>
              <input
                type="checkbox"
                value={a}
                style={{ accentColor: 'var(--ink)' }}
                checked={alerts.includes(a)}
                onChange={(e) => setAlerts((o) => (e.target.checked ? [...o, a] : o.filter((x) => x !== a)))}
              />{' '}
              {a}%
            </label>
          ))}
        </div>
        <span className="hint">Alerts go to the group lead, admins and #eng-budget in Slack.</span>
      </div>
      <div className="fld">
        <span className="lb">When the group reaches its budget</span>
        <div className="radios">
          {RULES.map((r) => (
            <label key={r.id} className="radio">
              <input type="radio" name="rule" value={r.id} checked={rule === r.id} onChange={() => setRule(r.id)} />
              <span>
                <b>{r.n}</b>
                <small>{r.d}</small>
              </span>
            </label>
          ))}
        </div>
      </div>
    </Dialog>
  )
}
