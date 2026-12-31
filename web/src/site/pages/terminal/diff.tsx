import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { CHECKED, ROWS, STAYS, TOOLS } from './compare.data'

/** love next to another tool, the way a developer compares two of anything:
    what goes and what comes, also where what comes is less. */
export function Diff() {
  const [at, setAt] = useState(1)
  const from = TOOLS[at]!
  return (
    <section className="wrap differ">
      <h2 className="h2">Read the difference as a diff</h2>
      <p className="lead">
        Red is what you’d leave, green is what you’d get. Not every green line is the better one, and we left those in. No scores yet: we’ll publish them once
        anyone can run them again.
      </p>
      <div className="from" role="group" aria-label="The tool you use now">
        <span>From</span>
        {TOOLS.slice(1).map((t, i) => (
          <button key={t.name} type="button" aria-pressed={at === i + 1} onClick={() => setAt(i + 1)}>
            {t.name}
          </button>
        ))}
        <span>to love</span>
      </div>
      <div className="diff" key={at}>
        {ROWS.map((r, n) => (
          <div key={r.ask}>
            <h3>{r.ask}</h3>
            <p className="out" style={{ '--n': n * 2 } as React.CSSProperties}>
              <span className="sr-only">{from.name}: </span>
              {r.is[at]}
            </p>
            <p className="in" style={{ '--n': n * 2 + 1 } as React.CSSProperties}>
              <span className="sr-only">love: </span>
              {r.is[0]}
            </p>
          </div>
        ))}
      </div>
      <dl className="stay">
        <div>
          <dt>Stay with {from.name} if</dt>
          <dd>{STAYS[at]}</dd>
        </div>
        <div>
          <dt>Come to love if</dt>
          <dd>{STAYS[0]}</dd>
        </div>
      </dl>
      <p className="note">
        From{' '}
        <a href={from.docs} target="_blank" rel="noreferrer">
          {from.name}’s own documentation
        </a>
        , read on {CHECKED}. Names belong to their owners. Something out of date? <Link to="/contact">Tell us</Link>.
      </p>
    </section>
  )
}
