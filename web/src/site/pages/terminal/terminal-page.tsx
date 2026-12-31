import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { NAME } from '@/lib/brand'
import { Install } from '@/site/love/install'
import { LoveScreen } from '@/site/love/love-screen'
import { CHECKED, FITS, ROWS, TOOLS, WORRIES } from './compare.data'
import { KEYS, MODES, SESSION } from './terminal.data'
import './terminal.css'

/** The page of love, the terminal agent. The command is the headline, and
    under it one recorded session plays, a line at a time. */
export function TerminalPage() {
  return (
    <main className="pg-term">
      <section className="atmos open">
        <div className="wrap">
          <h1 aria-label={`love: ${NAME} in your terminal`}>
            <svg viewBox="0 0 10 20" aria-hidden="true">
              <path d="M1.5 3 8 10l-6.5 7" />
            </svg>
            <span aria-hidden="true">love</span>
            <i aria-hidden="true" />
          </h1>
          <div className="say">
            <p className="lead">
              That’s the whole command. Type it in any project, say what you want in plain words, and watch {NAME} read, change and test your code until it’s
              done.
            </p>
            <div>
              <Install />
              <p className="needs">
                For macOS and Linux, and Windows inside WSL. You sign in with your {NAME} account; <Link to="/signup">a free one</Link> is enough.
              </p>
            </div>
          </div>
        </div>
        <div className="fade" />
      </section>
      <Session />
      <Worries />
      <Modes />
      <section className="wrap two">
        <div>
          <h2 className="h2">Put it in a script</h2>
          <p className="lead">
            With <code>-p</code> there is no window: it does the work, prints the answer and leaves. The exit code says how it went, so a script or your CI can
            take it from there.
          </p>
          <p className="lead">
            Set <code>LOVECODE_TOKEN</code> to an API key from your settings, and it needs no sign-in on that machine.
          </p>
        </div>
        <pre className="shell" tabIndex={0} aria-label="Examples of love in a script">
          <b>$</b> love -p "Why does the build fail? Fix it"{'\n\n'}
          <s># the task from a pipe, the answer to a file</s>
          {'\n'}
          <b>$</b> cat ticket.md | love -p - &gt; answer.md{'\n\n'}
          <s># go on with the last chat of this folder</s>
          {'\n'}
          <b>$</b> love -p -c "Now update the changelog"
        </pre>
      </section>
      <section className="wrap two">
        <h2 className="h2">Seven keys, and you know it</h2>
        <dl className="keys">
          {KEYS.map(([k, what]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Compare />
      <section className="wrap last">
        <h2 className="h2">Open a project and type love</h2>
        <Install />
        <p>
          It keeps itself up to date. Rather work in the browser? <Link to="/product">See how {NAME} works there</Link>.
        </p>
      </section>
    </main>
  )
}

/** The recorded session: what was typed on one side, what love did on the
    other. It plays through once; a click plays that line and stays there. */
function Session() {
  const [{ i, take, alone }, setNow] = useState({ i: 0, take: 0, alone: false })
  const now = SESSION[i]!
  return (
    <section className="wrap session" aria-label="A session with love">
      <ol>
        {SESSION.map((s, n) => (
          <li key={s.scene}>
            <button type="button" aria-current={n === i} onClick={() => setNow((w) => ({ i: n, take: w.take + 1, alone: true }))}>
              <b>{s.title}</b>
              <code>{s.type}</code>
              <span>{s.text}</span>
            </button>
          </li>
        ))}
      </ol>
      <div>
        <LoveScreen scene={now.scene} take={take} about={now.about} onEnd={() => !alone && i < SESSION.length - 1 && setNow({ i: i + 1, take, alone })} />
        <p className="note">Recorded from love 0.7.0 on a small sample shop. The program, files, tests and commands are real; the model’s replies were written for this demo.</p>
      </div>
    </section>
  )
}

/** What people ask themselves before they let an agent in, asked and answered
    the way love shows a chat. */
function Worries() {
  return (
    <section className="wrap worries">
      <h2 className="h2">Go on, ask what you’re worried about</h2>
      <dl>
        {WORRIES.map((w) => (
          <div key={w.q}>
            <dt>{w.q}</dt>
            <dd>
              {w.a}
              <small>{w.how}</small>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** love next to the others, also where it is behind. */
function Compare() {
  return (
    <section className="wrap compare">
      <h2 className="h2">Next to the others, honestly</h2>
      <p className="lead">They’re good tools, and in some rows they’re ahead of us. No scores here: we’ll publish those once anyone can run them again.</p>
      <div className="table" tabIndex={0} role="region" aria-label="love, Claude Code, Codex CLI and opencode compared">
        <table>
          <thead>
            <tr>
              <td />
              {TOOLS.map((t) => (
                <th scope="col" key={t.name}>
                  {t.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.ask}>
                <th scope="row">{r.ask}</th>
                {r.is.map((x, i) => (
                  <td key={TOOLS[i]!.name}>{x}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note">
        From each maker’s own documentation, read on {CHECKED}:{' '}
        {TOOLS.filter((t) => t.docs).map((t, i) => (
          <span key={t.name}>
            {i > 0 && ', '}
            <a href={t.docs} target="_blank" rel="noreferrer">
              {t.name}
            </a>
          </span>
        ))}
        . Names belong to their owners. Something out of date? <Link to="/contact">Tell us</Link>.
      </p>
      <h3>Which one is for you?</h3>
      <dl className="fits">
        {FITS.map(([when, pick]) => (
          <div key={when}>
            <dt>{when}</dt>
            <dd>{pick}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Three ways to work, and the key that goes round them, as in love. */
function Modes() {
  const [at, setAt] = useState(0)
  return (
    <section className="wrap two">
      <div>
        <h2 className="h2">You decide how far it goes</h2>
        <p className="lead">One key goes round three ways to work, any time, even in the middle of a task.</p>
        <button type="button" className="key" onClick={() => setAt((at + 1) % MODES.length)}>
          shift + tab
        </button>
      </div>
      <ul className="modes">
        {MODES.map((m, i) => (
          <li key={m.row} data-on={i === at || undefined}>
            <button type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
              <code style={{ color: m.color }}>{m.row}</code>
              <span>{m.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
