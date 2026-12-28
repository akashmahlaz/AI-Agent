// The picture on the right of the invite: the workspace window, the four
// agents, every repository with whether your group reaches it, and for the
// one you point at, exactly what agents can and can't do there.
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { STEPS } from '../steps'
import { CAN, CANT, SAMPLE_VIEW, type InviteView } from './invite.data'
import { Info, Lock, No, Yes } from './icons'

export type MapState = 'reach' | 'joining' | 'in'

export function AccessMap({ state, lit, view = SAMPLE_VIEW.access }: { state: MapState; lit: CSSProperties[]; view?: InviteView['access'] }) {
  const REPO_ACCESS = view.repos
  const [sel, setSel] = useState(0)
  const items = useRef<(HTMLLIElement | null)[]>([])
  const r = REPO_ACCESS[sel] ?? { n: '', on: false, d: '' }

  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = items.current.findIndex((el) => el === document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const n = (i + (e.key === 'ArrowDown' ? 1 : -1) + REPO_ACCESS.length) % REPO_ACCESS.length
      items.current[n]?.focus()
      setSel(n)
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (i >= 0) setSel(i)
    }
  }

  return (
    <div className="stage">
      <div className="cap">
        {state === 'joining' ? (
          <>
            <span className="spin dk" />
            Adding you to {view.group}
          </>
        ) : state === 'in' ? (
          <>
            <Yes color="#178a4c" />
            You{'\u2019'}re in
          </>
        ) : (
          'What your agents will be able to reach'
        )}
      </div>
      <div className="win">
        <div className="wt">
          <span className="mark" aria-hidden="true" />
          <b>{view.workspace}</b>
          <span className="tag">{view.tag}</span>
        </div>
        <div className={state === 'in' ? 'crew on' : 'crew'}>
          {STEPS.map((a, i) => (
            <span key={a.name} className="ag" style={lit[i]}>
              {i + 1}
            </span>
          ))}
          <small>{state === 'in' ? 'Read, write, test, check: ready' : 'Read, write, test, check, once you join'}</small>
        </div>
        <div className="lab">
          <span>Repositories in {view.workspace}</span>
          <span>{`${REPO_ACCESS.filter((x) => x.on).length} of ${REPO_ACCESS.length} through ${view.group}`}</span>
        </div>
        <ul className="repos" role="listbox" aria-label="Repositories" onKeyDown={keys}>
          {REPO_ACCESS.map((x, i) => (
            <li
              key={x.n}
              ref={(el) => {
                items.current[i] = el
              }}
              className={['repo', x.on ? '' : 'off', i === sel ? 'sel' : ''].join(' ')}
              role="option"
              tabIndex={0}
              aria-selected={i === sel}
              onClick={() => setSel(i)}
              onMouseOver={() => i !== sel && setSel(i)}
            >
              <span className="ic">{x.on ? <Yes /> : <Lock />}</span>
              <code>{x.n}</code>
              <small>{x.on ? x.d : 'only ' + x.d}</small>
            </li>
          ))}
        </ul>
        <div className="detail" aria-live="polite" key={sel}>
          {r.on ? (
            <>
              <div className="col">
                <h4>On {r.n}, agents can</h4>
                {CAN.map((c, k) => (
                  <div key={c} className="it y" style={{ animationDelay: `${k * 60}ms` }}>
                    <Yes />
                    <span>{c}</span>
                  </div>
                ))}
              </div>
              <div className="col">
                <h4>They can't</h4>
                {CANT.map((c, k) => (
                  <div key={c} className="it n" style={{ animationDelay: `${k * 60 + 120}ms` }}>
                    <No />
                    <span>{c.replace('Payments', view.group)}</span>
                  </div>
                ))}
              </div>
              <div className="full">
                <Info />
                <span>When you start a task here, it uses the {view.group} pool of hours. A person, usually you, opens the pull request.</span>
              </div>
            </>
          ) : (
            <div className="col" style={{ gridColumn: '1/-1' }}>
              <h4>
                {r.n} belongs to {r.d}
              </h4>
              <div className="it n">
                <Lock />
                <span>Your agents can't open it, read it or mention it. Ask an admin to add you to {r.d.split(' and ')[0]} if you need it.</span>
              </div>
              <div className="it y" style={{ animationDelay: '80ms' }}>
                <Yes />
                <span>You can still read tasks and reviews that teammates share with you.</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="promise">
        <div>
          <Yes />
          Every task runs in its own private sandbox with no network.
        </div>
        <div>
          <Yes />
          Nothing reaches a repository until you open the pull request.
        </div>
        <div>
          <Yes />
          Admins can change your groups; you'll see it here first.
        </div>
      </div>
    </div>
  )
}
