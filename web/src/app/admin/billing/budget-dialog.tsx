// Edit one group's budget: credits a month, alerts and what happens at the budget.
import { useState } from 'react'
import { credits } from '@/lib/usage'
import { Dialog } from '@/app/ui-kit/dialog'
import { cx } from '@/app/ui-kit/cx'
import { G2, PLAN, RULES, type BGroup, type Budget, type Budgets, type Rule } from './billing.data'

export function BudgetDialog({ g, B, onClose, onSave }: { g: BGroup; B: Budgets; onClose: () => void; onSave: (b: Budget) => void }) {
  const [text, setText] = useState(String(B[g.id].budget))
  const [alerts, setAlerts] = useState<number[]>(B[g.id].alerts)
  const [rule, setRule] = useState<Rule>(B[g.id].rule)
  const [err, setErr] = useState('')
  const v = +text
  const others = G2.filter((x) => x.id !== g.id).reduce((a, x) => a + B[x.id].budget, 0)
  const sum = others + (v || 0)
  return (
    <Dialog
      open
      onClose={onClose}
      noValidate
      title={`${g.n} budget`}
      sub={`${g.n} has used ${credits(g.used)} credits this month. ${g.lead} leads it.`}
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
        if (text === '' || !Number.isFinite(v) || v < 100) {
          setErr('Set at least 100 credits. To stop a group\u2019s tasks entirely, use Policies.')
          return false
        }
        if (v > Math.max(PLAN, 100) * 10) {
          setErr(`That\u2019s more than ten times what the plan brings. Use ${credits(Math.max(PLAN, 100) * 10)} credits or fewer.`)
          return false
        }
        onSave({ budget: v, alerts: [50, 80, 100].filter((a) => alerts.includes(a)), rule })
      }}
    >
      <div className="fld">
        <label htmlFor="bil-bH">Monthly budget</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input className={cx('inp mono', err && 'bad')} id="bil-bH" type="number" min="0" step="100" style={{ width: 140 }} value={text} onChange={(e) => setText(e.target.value)} />
          <span style={{ color: 'var(--soft)' }}>credits</span>
          <span className="muted" style={{ fontSize: 12.5 }}>
            {v && PLAN ? `${Math.round((v / PLAN) * 100)}% of the plan’s` : ''}
          </span>
        </div>
        <span className="hint">
          {!v ? (
            ''
          ) : v < g.used ? (
            <span style={{ color: 'var(--warn)' }}>Below the {credits(g.used)} credits already used. The rule below applies right away.</span>
          ) : sum > PLAN ? (
            `The budgets add up to ${credits(sum)} credits, more than the ${credits(PLAN)} the plan brings. That’s allowed: add credits if they run out.`
          ) : (
            `All budgets add up to ${credits(sum)} of ${credits(PLAN)} credits. ${credits(PLAN - sum)} stay shared.`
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
        <span className="hint">Alerts go to the group lead and the admins.</span>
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
