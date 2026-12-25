// The board's two views of the same tasks: four columns of cards, or one
// table grouped by column. Both open a task in the side panel.
import type { KeyboardEvent, RefObject } from 'react'
import { Check } from './team-base'
import { Av, ColIcon, Diff, Team } from './bits'
import { AG, COLS, PEOPLE, ago, first, n, type Task } from './board.data'

const openOnEnter = (open: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter') open()
}

function Card({ t, picked, onOpen }: { t: Task; picked: boolean; onOpen: (id: number) => void }) {
  const step = t.steps?.[t.si ?? 0]
  return (
    <article
      className={'kc' + (picked ? ' picked' : '')}
      data-id={t.id}
      tabIndex={0}
      role="button"
      aria-label={t.t}
      onClick={() => onOpen(t.id)}
      onKeyDown={openOnEnter(() => onOpen(t.id))}
    >
      <div className="tt">{t.t}</div>
      <div className="rp">
        <span>{t.repo}</span>
        <span>{t.br}</span>
        <span className="tm">{ago(t.min)}</span>
      </div>
      {t.s === 'run' && step && (
        <div className="step">
          <span className="spin" />
          {/* keyed by the step, so each new step slides in */}
          <span className="swap" key={t.si ?? 0}>
            {step}
          </span>
        </div>
      )}
      {t.s === 'need' && t.q && (
        <div className="q">
          <span className={`ag ${AG[t.q[0]].tone}`}>{t.q[0]}</span>
          <span>{t.q[1]}</span>
        </div>
      )}
      {t.s === 'rev' && (
        <div className="okl">
          <Check />
          <span>
            {t.ok} <span style={{ color: 'var(--faint)' }}>· #{t.pr}</span>
          </span>
        </div>
      )}
      <div className="ft">
        <span className="own">
          <Av k={t.own} />
          {first(t.own)}
        </span>
        {t.s !== 'done' && <Team t={t} />}
        <span className="sp" />
        <span className="df">{t.s === 'done' ? '#' + t.pr : <Diff t={t} />}</span>
      </div>
    </article>
  )
}

export function Columns({
  tasks,
  selId,
  onOpen,
  colsRef,
  onScroll,
}: {
  tasks: Task[]
  selId: number | null
  onOpen: (id: number) => void
  colsRef: RefObject<HTMLDivElement | null>
  onScroll: () => void
}) {
  return (
    <div className="cols" ref={colsRef} onScroll={onScroll}>
      {COLS.map(({ k, label, desc }) => {
        const ts = tasks.filter((t) => t.s === k)
        return (
          <section key={k} className="col" data-s={k} id={`col-${k}`} aria-label={label}>
            <div className="ch">
              <div className="r1">
                <ColIcon k={k} />
                {label}
                <span className="cnt">{ts.length}</span>
              </div>
              <small>{desc}</small>
            </div>
            <div className="cbody">
              {ts.map((t) => (
                <Card key={t.id} t={t} picked={t.id === selId} onOpen={onOpen} />
              ))}
              {!ts.length && <div className="cempty">{k === 'need' ? 'Nobody is blocking an agent right now' : 'Nothing here'}</div>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/** The loading board: three or two grey cards a column. */
export function SkeletonColumns() {
  return (
    <div className="cols">
      {COLS.map(({ k, label, desc }, i) => (
        <section key={k} className="col">
          <div className="ch">
            <div className="r1">
              <ColIcon k={k} />
              {label}
            </div>
            <small>{desc}</small>
          </div>
          <div className="cbody">
            {[80, 64, 72].slice(0, 3 - (i % 2)).map((w, j) => (
              <div key={j} className="kc skel-card">
                <div className="skel" style={{ height: 13, width: `${w}%` }} />
                <div className="skel" style={{ height: 10, width: '55%' }} />
                <div className="skel" style={{ height: 30 }} />
                <div style={{ display: 'flex', gap: 8 }}>
                  <div className="skel" style={{ height: 18, width: 18, borderRadius: '50%' }} />
                  <div className="skel" style={{ height: 10, width: '40%', marginTop: 4 }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Now({ t }: { t: Task }) {
  if (t.s === 'run')
    return (
      <>
        <span className="spin" />
        {t.steps?.[t.si ?? 0]}
      </>
    )
  if (t.s === 'need' && t.q)
    return (
      <>
        <span className="sdot need" />
        {AG[t.q[0]].name} asked a question
      </>
    )
  if (t.s === 'rev') return <>{`PR #${t.pr} · ${t.ok}`}</>
  return <>{`Merged · #${t.pr}`}</>
}

export function ListView({ tasks, selId, onOpen }: { tasks: Task[]; selId: number | null; onOpen: (id: number) => void }) {
  return (
    <div className="list">
      <table className="btbl">
        <thead>
          <tr>
            <th>Task</th>
            <th>Owner</th>
            <th className="hm">Group</th>
            <th className="hm">Now</th>
            <th className="hm">Agents</th>
            <th className="num">Changes</th>
            <th className="num">Updated</th>
          </tr>
        </thead>
        <tbody>
          {COLS.map(({ k, label }) => {
            const ts = tasks.filter((t) => t.s === k)
            if (!ts.length) return null
            return [
              <tr key={k} className="gh" data-col={k}>
                <td colSpan={7}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <ColIcon k={k} />
                    {label}
                    <span className="cnt">{ts.length}</span>
                  </span>
                </td>
              </tr>,
              ...ts.map((t) => (
                <tr key={t.id} className={'rw' + (t.id === selId ? ' picked' : '')} tabIndex={0} onClick={() => onOpen(t.id)} onKeyDown={openOnEnter(() => onOpen(t.id))}>
                  <td className="tk">
                    <b>{t.t}</b>
                    <small>
                      {t.repo} · {t.br}
                    </small>
                  </td>
                  <td>
                    <span className="own">
                      <Av k={t.own} size="sm" />
                      <span className="hm">{PEOPLE[t.own]!.name}</span>
                    </span>
                  </td>
                  <td className="hm">{t.g}</td>
                  <td className="hm">
                    <span className="st">
                      <Now t={t} />
                    </span>
                  </td>
                  <td className="hm">
                    <Team t={t} />
                  </td>
                  <td className="num">
                    {t.s === 'done' ? (
                      <>
                        <span className="a">+{n(t.add)}</span> <span className="d">−{n(t.del)}</span>
                      </>
                    ) : (
                      <Diff t={t} />
                    )}
                  </td>
                  <td className="num" style={{ color: 'var(--faint)' }}>
                    {ago(t.min)}
                  </td>
                </tr>
              )),
            ]
          })}
        </tbody>
      </table>
    </div>
  )
}
