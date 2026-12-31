import { useState } from 'react'
import { DARES, DOOR } from './wall.data'

/** What love can reach before anyone says yes to more, as a plan of the
    person's computer. They dare it to leave, and see where it stops. */
export function Wall() {
  const [{ at, take, said }, set] = useState<{ at: number; take: number; said?: 'yes' | 'no' }>({ at: 0, take: 0 })
  const dare = DARES[at]!
  const end = said ? DOOR[said] : dare
  return (
    <section className="wall">
      <div className="wrap">
        <h2 className="h2">Dare it to leave your project</h2>
        <p className="lead">This is your computer, and the heart is love. Until you say yes to more, it lives in one room. Try to get it out.</p>
        <div className="game">
          <ul className="dares">
            {DARES.map((d, i) => (
              <li key={d.id}>
                <button type="button" aria-pressed={i === at} onClick={() => set({ at: i, take: take + 1 })}>
                  {d.dare}
                </button>
              </li>
            ))}
          </ul>
          <div key={take} className="plan" data-go={said ?? dare.id} aria-hidden="true">
            <span className="home" />
            <span className="side">
              <i>~/.ssh</i>
              <i>~/Documents</i>
              <i>~/Pictures</i>
            </span>
            <span className="room">
              <i>your project</i>
              <i className="cart">cart.js</i>
              <i className="new">prettier</i>
            </span>
            <span className="door" />
            <span className="net">
              <i>the internet</i>
              <i>your phone</i>
            </span>
            <svg viewBox="0 0 9 8">
              <g>
                <path d="M1 0h3v1h1V0h3v1h1v3H8v1H7v1H6v1H5v1H4V7H3V6H2V5H1V4H0V1h1z" />
              </g>
            </svg>
          </div>
          <div className="outcome" aria-live="polite">
            {dare.runs && <code data-typed={dare.runs.startsWith('/') || undefined}>{dare.runs}</code>}
            <p>{end.ends}</p>
            <small>{end.how}</small>
            {dare.id === 'install' && !said && (
              <div className="ask">
                <button type="button" onClick={() => set({ at, take: take + 1, said: 'yes' })}>
                  Yes, open the door
                </button>
                <button type="button" onClick={() => set({ at, take: take + 1, said: 'no' })}>
                  No
                </button>
              </div>
            )}
          </div>
        </div>
        <p className="note">The wall is your system’s own: sandbox-exec on a Mac, bubblewrap on Linux. Where there is none, love asks before every command.</p>
      </div>
    </section>
  )
}
