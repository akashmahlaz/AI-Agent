import { useState } from 'react'
import { Logo } from '@/components/logo'
import { NAME } from '@/lib/brand'
import { cx } from '@/app/ui-kit/cx'
import { EFF, KIND, LIMITS, ROUTES, routeNote, whenTxt, type Custom, type Effort, type MainAgent, type Route } from './agents.data'

// The main agent's limits, and the panel that changes one of the
// workspace's own agents.

const KEYS = ['plan', 'files', 'tests'] as const

/** The one agent that works every task: what it may do without asking. Re-mounted (keyed) when the saved settings change. */
export function Main({ a, canEdit, onSave }: { a: MainAgent; canEdit: boolean; onSave: (v: { guards: MainAgent['guards']; rule: string }) => void }) {
  const [guards, setGuards] = useState(a.guards)
  const [rule, setRule] = useState(a.rule)
  const [bad, setBad] = useState<string | null>(null)
  const dirty = rule !== a.rule || KEYS.some((k) => guards[k].on !== a.guards[k].on || (guards[k].on && guards[k].num !== a.guards[k].num))
  const set = (k: (typeof KEYS)[number], v: Partial<MainAgent['guards']['plan']>) => {
    setGuards((g) => ({ ...g, [k]: { ...g[k], ...v } }))
    setBad(null)
  }
  const save = () => {
    const wrong = KEYS.find((k) => k !== 'tests' && guards[k].on && !((guards[k].num ?? 0) >= 1))
    if (wrong) return setBad(wrong)
    onSave({ guards, rule: rule.trim() })
  }
  return (
    <div className="cfg">
      <div className="ch">
        <Logo size={34} />
        <div>
          <b>{NAME}</b>
          <small>
            Reads, plans, writes, tests and commits. {a.tasks} {a.tasks === 1 ? 'task' : 'tasks'} this month.
          </small>
        </div>
      </div>
      {KEYS.map((k) => (
        <div className="row" key={k}>
          <div className="rl">
            <b>{LIMITS[k][0]}</b>
            <small>{LIMITS[k][1]}</small>
          </div>
          <div className="rc">
            {k !== 'tests' && guards[k].on && (
              <>
                <input
                  className={cx('inp mono', bad === k && 'bad')}
                  type="number"
                  min={1}
                  style={{ width: 84, textAlign: 'center' }}
                  value={guards[k].num ?? ''}
                  disabled={!canEdit}
                  aria-label={`${LIMITS[k][0]}: ${LIMITS[k][2]}`}
                  onChange={(e) => set(k, { num: e.target.value ? +e.target.value : null })}
                />
                <span className="muted" style={{ fontSize: 13 }}>
                  {LIMITS[k][2]}
                </span>
              </>
            )}
            <input type="checkbox" className="sw" checked={guards[k].on} disabled={!canEdit} aria-label={LIMITS[k][0]} onChange={(e) => set(k, { on: e.target.checked })} />
          </div>
        </div>
      ))}
      <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
        <div className="rl">
          <b>Instructions for every repository</b>
          <small>Added to every task in this workspace. A repository’s own rules, below, still apply.</small>
        </div>
        <textarea
          className="inp"
          rows={3}
          maxLength={2000}
          aria-label="Instructions for every repository"
          placeholder="For example: explain each decision in one sentence in the reply."
          value={rule}
          disabled={!canEdit}
          onChange={(e) => setRule(e.target.value)}
        />
      </div>
      <div className="cfoot">
        <small>With every limit off it finishes what you asked without stopping. Changes apply to new messages.</small>
        <button
          type="button"
          className="btn"
          disabled={!dirty}
          onClick={() => {
            setGuards(a.guards)
            setRule(a.rule)
            setBad(null)
          }}
        >
          Discard
        </button>
        <button type="button" className="btn pri" disabled={!dirty || !canEdit} onClick={save}>
          Save
        </button>
      </div>
    </div>
  )
}

export interface CfgSave {
  route: Route
  eff: Effort
  extra: string
}

/** The panel for one agent. Re-mounted (keyed) for each agent and after Discard. */
export function Config({
  a: c,
  onSave,
  onDiscard,
  onClose,
  onToggle,
  onRemove,
}: {
  a: Custom
  onSave: (v: CfgSave) => void
  onDiscard: () => void
  onClose: () => void
  onToggle: (on: boolean) => void
  onRemove: () => void
}) {
  const [route, setRoute] = useState<Route>(c.route)
  const [eff, setEff] = useState<Effort>(c.eff)
  const [extra, setExtra] = useState(c.extra)
  const [extraErr, setExtraErr] = useState(false)
  const dirty = route !== c.route || eff !== c.eff || extra !== c.extra
  const save = () => {
    if (extra.trim().length < 20) return setExtraErr(true)
    onSave({ route, eff, extra })
  }
  return (
    <div className="cfg" style={{ marginTop: 12 }}>
      <div className="ch">
        <span className={'big ' + c.c}>{c.k}</span>
        <div>
          <b>{c.n}</b>
          <small>
            {KIND[c.kind]} · added by {c.by} · {c.tasks} tasks this month
          </small>
        </div>
        <span className="sp" />
        <label className="lock" style={{ gap: 8, fontSize: 13, color: 'var(--soft)' }}>
          <input type="checkbox" className="sw" checked={c.on} onChange={(e) => onToggle(e.target.checked)} />
          {c.on ? 'On' : 'Paused'}
        </label>
        <button type="button" className="btn sm red" onClick={onRemove}>
          Remove
        </button>
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <div className="row">
        <div className="rl">
          <b>Route</b>
          <small>{routeNote(route)}</small>
        </div>
        <div className="rc">
          <select className="sel" style={{ width: 210 }} aria-label="Route" value={route} onChange={(e) => setRoute(e.target.value as Route)}>
            {ROUTES.map(([r]) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="row">
        <div className="rl">
          <b>Effort</b>
          <small className="efnote">{EFF[eff][1]}</small>
        </div>
        <div className="rc">
          <span className="meter">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <i key={i} className={i <= EFF[eff][0] ? 'on' : undefined} style={{ height: 5 + i * 1.8 }} />
            ))}
          </span>
          <div className="seg" role="group" aria-label="Effort">
            {(Object.keys(EFF) as Effort[]).map((e) => (
              <button key={e} type="button" aria-pressed={e === eff} onClick={() => setEff(e)}>
                {e}
              </button>
            ))}
          </div>
        </div>
      </div>
      {
        <div className="row">
          <div className="rl">
            <b>{whenTxt(c)}</b>
            <small>
              In{' '}
              {c.repos.map((r, i) => (
                <span key={r}>
                  {i > 0 && ', '}
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    {r}
                  </span>
                </span>
              ))}
            </small>
          </div>
          <div className="rc">
            <span className="tag">{KIND[c.kind]}</span>
          </div>
        </div>
      }
      <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
        <div className="rl">
          <b>Instructions</b>
          <small>What it looks for and how it reports.</small>
        </div>
        <textarea
          className={cx('inp', extraErr && 'bad')}
          rows={3}
          placeholder="For example: explain each decision in one sentence in the task log."
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
        />
        {extraErr && <span className="err">It needs instructions (20 characters or more).</span>}
      </div>
      <div className="cfoot">
        <small>Changes apply to the next task it joins.</small>
        <button type="button" className="btn" disabled={!dirty} onClick={onDiscard}>
          Discard
        </button>
        <button type="button" className="btn pri" disabled={!dirty} onClick={save}>
          Save
        </button>
      </div>
    </div>
  )
}
