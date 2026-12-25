import { NAME } from '@/lib/brand'
import { cx } from '@/app/ui-kit/cx'
import { KIND, whenTxt, type Custom, type Skill } from './agents.data'
import { Ags, type Mark } from './marks'

// Custom agents and skills: the two lists under the rules.

export function Customs({ customs, onNew, onEdit }: { customs: Custom[]; onNew: () => void; onEdit: (k: string) => void }) {
  if (!customs.length)
    return (
      <div className="card">
        <div className="emptybox">
          <b>No custom agents</b>
          <p>Add a specialist for something your team always checks by hand, like security, accessibility or database changes.</p>
          <div className="btns">
            <button type="button" className="btn pri" onClick={onNew}>
              New agent
            </button>
          </div>
        </div>
      </div>
    )
  return (
    <div className="card">
      {customs.map((a) => (
        <div key={a.k} className="cag">
          <span className={'big ' + a.c}>{a.k}</span>
          <div>
            <b>
              {a.n}
              {a.on ? (
                <span className="tag ok">
                  <i />
                  On
                </span>
              ) : (
                <span className="tag">Paused</span>
              )}
            </b>
            <p>{a.extra}</p>
            <div className="am">
              <span className="tag">{KIND[a.kind]}</span>
              <span className="tag">{whenTxt(a)}</span>
              {a.repos.map((r) => (
                <span key={r} className="tag mono">
                  {r}
                </span>
              ))}
              <span className="tag">
                {a.route} · {a.eff}
              </span>
            </div>
          </div>
          <div className="rc">
            <span className="muted" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
              {a.tasks} tasks this month
            </span>
            <button type="button" className="btn sm" onClick={() => onEdit(a.k)}>
              Edit
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

export function Skills({
  skills,
  flash,
  of,
  onToggle,
}: {
  skills: Skill[]
  flash: { i: number; n: number } | null
  of: (k: string) => Mark | undefined
  onToggle: (i: number, on: boolean) => void
}) {
  return (
    <div className="card">
      <table className="tbl">
        <thead>
          <tr>
            <th>Skill</th>
            <th className="hide-s">Used by</th>
            <th className="hide-s">From</th>
            <th className="num hide-s">This month</th>
            <th style={{ width: 60 }}>
              <span className="hidden">On</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {skills.map((s, i) => (
            <tr key={flash?.i === i ? `${s.n}${flash.n}` : s.n} className={cx(!s.on && 'off', flash?.i === i && 'flash')}>
              <td>
                <div className="sk-n">
                  <b>{s.n}</b>
                  <small>{s.d}</small>
                </div>
              </td>
              <td className="hide-s">
                <Ags keys={s.who.split('').filter((k) => of(k))} of={of} />
              </td>
              <td className="hide-s">
                <span className="sk-src">{s.src.replace('{N}', NAME)}</span>
              </td>
              <td className="num hide-s">{s.uses}</td>
              <td>
                <input type="checkbox" className="sw" checked={s.on} aria-label={`Use ${s.n}`} onChange={(e) => onToggle(i, e.target.checked)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
