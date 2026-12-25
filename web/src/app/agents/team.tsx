import { useState } from 'react'
import { cx } from '@/app/ui-kit/cx'
import { EFF, KIND, ROUTES, routeNote, whenTxt, type BuiltIn, type Custom, type Effort, type Route } from './agents.data'

// The team: the four built-in agents in the order they hand work along, the
// custom agents that join when needed, and the panel that changes one.

type Hover = { onEnter: (k: string) => void; onLeave: () => void }

export function Relay({
  team,
  customs,
  sel,
  lit,
  onSelect,
  hover,
}: {
  team: BuiltIn[]
  customs: Custom[]
  sel: string | null
  lit: string[] | null
  onSelect: (k: string) => void
  hover: Hover
}) {
  const state = (k: string) => (lit ? (lit.includes(k) ? 'lit' : 'dim') : undefined)
  const handlers = (k: string) => ({
    onMouseEnter: () => hover.onEnter(k),
    onMouseLeave: hover.onLeave,
    onFocus: () => hover.onEnter(k),
    onBlur: hover.onLeave,
    onClick: () => onSelect(k),
  })
  return (
    <>
      <div className="relay" role="group" aria-label="Agents">
        {team.map((a) => (
          <button key={a.k} type="button" className={cx('ac', state(a.k))} aria-pressed={sel === a.k} {...handlers(a.k)}>
            <span className={'big ' + a.c}>{a.k}</span>
            <span className="nm">{a.n}</span>
            <span className="rd">{a.role}</span>
            <span className="rt">
              <b>{a.route}</b>
              <span className="dot" />
              {a.eff} effort
            </span>
          </button>
        ))}
      </div>
      {customs.length > 0 && (
        <div className="joins">
          <span className="jl">Join when needed</span>
          {customs.map((a) => (
            <button
              key={a.k}
              type="button"
              className={cx('join', state(a.k))}
              aria-pressed={sel === a.k}
              style={a.on ? undefined : { opacity: 0.55 }}
              {...handlers(a.k)}
            >
              <span className={'big ' + a.c}>{a.k}</span>
              <span>
                <b>
                  {a.n}
                  {a.on ? '' : ' · paused'}
                </b>
                <small>{whenTxt(a)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export interface CfgSave {
  route: Route
  eff: Effort
  extra: string
  num?: number
  on?: boolean
}

/** The panel for one agent. Re-mounted (keyed) for each agent and after Discard. */
export function Config({
  a,
  custom,
  onSave,
  onDiscard,
  onClose,
  onToggle,
  onRemove,
}: {
  a: BuiltIn | Custom
  custom: boolean
  onSave: (v: CfgSave) => void
  onDiscard: () => void
  onClose: () => void
  onToggle: (on: boolean) => void
  onRemove: () => void
}) {
  const b = custom ? null : (a as BuiltIn)
  const c = custom ? (a as Custom) : null
  const [route, setRoute] = useState<Route>(a.route)
  const [eff, setEff] = useState<Effort>(a.eff)
  const [extra, setExtra] = useState(a.extra)
  const [num, setNum] = useState(b?.opt.num != null ? String(b.opt.num) : '')
  const [optOn, setOptOn] = useState(b?.opt.on ?? false)
  const [extraErr, setExtraErr] = useState(false)
  const [numErr, setNumErr] = useState(false)
  const dirty =
    route !== a.route || eff !== a.eff || extra !== a.extra || (!!b && (b.opt.num != null ? +num !== b.opt.num : optOn !== b.opt.on))
  const save = () => {
    if (custom && extra.trim().length < 20) return setExtraErr(true)
    if (b?.opt.num != null && !(+num >= 1)) return setNumErr(true)
    onSave({ route, eff, extra, num: b?.opt.num != null ? +num : undefined, on: b ? optOn : undefined })
  }
  return (
    <div className="cfg" style={{ marginTop: 12 }}>
      <div className="ch">
        <span className={'big ' + a.c}>{a.k}</span>
        <div>
          <b>{a.n}</b>
          <small>
            {c ? `${KIND[c.kind]} · added by ${c.by} · ${c.tasks} tasks this month` : `Built in · ${a.tasks} tasks this month · ${b!.hand}`}
          </small>
        </div>
        <span className="sp" />
        {c && (
          <>
            <label className="lock" style={{ gap: 8, fontSize: 13, color: 'var(--soft)' }}>
              <input type="checkbox" className="sw" checked={c.on} onChange={(e) => onToggle(e.target.checked)} />
              {c.on ? 'On' : 'Paused'}
            </label>
            <button type="button" className="btn sm red" onClick={onRemove}>
              Remove
            </button>
          </>
        )}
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
      {b && (
        <div className="row">
          <div className="rl">
            <b>
              {b.opt.t}
              {b.opt.num != null ? '…' : ''}
            </b>
            <small>{b.optNote}</small>
          </div>
          <div className="rc">
            {b.opt.num != null ? (
              <>
                <input
                  className={cx('inp mono', numErr && 'bad')}
                  type="number"
                  min={1}
                  style={{ width: 84, textAlign: 'center' }}
                  value={num}
                  aria-label={b.opt.unit}
                  onChange={(e) => {
                    setNum(e.target.value)
                    setNumErr(false)
                  }}
                />
                <span className="muted" style={{ fontSize: 13 }}>
                  {b.opt.unit}
                </span>
              </>
            ) : (
              <input type="checkbox" className="sw" checked={optOn} aria-label={b.opt.t} onChange={(e) => setOptOn(e.target.checked)} />
            )}
          </div>
        </div>
      )}
      {c && (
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
      )}
      <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
        <div className="rl">
          <b>{custom ? 'Instructions' : 'Extra instructions for every repository'}</b>
          <small>{custom ? 'What it looks for and how it reports.' : 'Added to its own instructions in every task. Repository rules below still apply.'}</small>
        </div>
        <textarea
          className={cx('inp', extraErr && 'bad')}
          rows={3}
          placeholder="For example: explain each decision in one sentence in the task log."
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
        />
        {extraErr && <span className="err">A custom agent needs instructions (20 characters or more).</span>}
      </div>
      <div className="cfoot">
        <small>{custom ? 'Changes apply to the next task it joins.' : 'Changes apply to new tasks. Running tasks keep their settings.'}</small>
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
