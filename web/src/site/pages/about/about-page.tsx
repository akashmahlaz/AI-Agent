import { Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { NAME } from '@/lib/brand'
import { useReveal } from '@/site/use-reveal'
import { BELIEFS, TEAM_FACTS, WONT } from './about.data'
import { Relay } from './relay'
import './about.css'

const noEntry = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
    <circle cx="8" cy="8" r="6" />
    <path d="M4 12l8-8" />
  </svg>
)

/** Why we exist, how a task moves, and what we believe. */
export function AboutPage() {
  const ref = useRef<HTMLElement>(null)
  useReveal(ref)
  return (
    <main className="pg-about" ref={ref}>
      <section className="atmos hero">
        <div className="wrap">
          <span className="pill">
            <b />
            <span>About {NAME}</span>
          </span>
          <h1>
            Software was always a team sport. <em>The team just got bigger.</em>
          </h1>
          <p className="lead">We build the place where engineers hand real work to a team of agents, and stay the ones who decide what reaches their code.</p>
          <div className="meta">
            <div>
              <b>Remote first</b>Spread across many time zones
            </div>
            <div>
              <b>Built with our own product</b>Every change we ship goes through it
            </div>
            <div>
              <b>One rule</b>Nothing reaches your repository until you say so
            </div>
          </div>
        </div>
        <div className="fade" />
      </section>

      <section className="story narrow" aria-labelledby="why">
        <p className="eyebrow" id="why">
          Why we exist
        </p>
        <p className="first" style={{ marginTop: 16 }}>
          Most good engineers we know didn't get into this to babysit a flaky test.
        </p>
        <div className="cols">
          <div>
            <p>
              Yet that is where the days go. The upgrade that touches two hundred files. The bug that only shows up one run in ten. The test suite nobody
              trusts, the migration everyone keeps pushing to next sprint. Important work, and almost none of it needs a person's judgement for more than a few
              minutes.
            </p>
            <p>
              When capable agents arrived, the tools around them asked for a strange trade. Either you watched every keystroke in your own editor, or you gave
              something broad access to your repository and hoped.
            </p>
          </div>
          <div>
            <p>
              We wanted a third option. Give the legwork to a team, not a single bot, so one agent plans, others write, one breaks the work on purpose and one
              reads every line. Run that team somewhere sealed, where it can't reach anything it shouldn't. Then hand the result back the way a good colleague
              would: a clear summary, passing tests, and a pull request you choose to open.
            </p>
            <p className="pull">The pull request is the handshake. Agents do the work up to it. People decide what happens after.</p>
          </div>
        </div>
      </section>

      <section className="relay wrap" aria-labelledby="relay-h">
        <div className="head">
          <div>
            <p className="eyebrow">Who holds the pen</p>
            <h2 className="h2" id="relay-h" style={{ marginTop: 12, maxWidth: '18ch' }}>
              Follow one task from your words to your main branch
            </h2>
            <p>Every task is a relay. Watch the baton move between you and the team, and notice where it always comes back.</p>
          </div>
        </div>
        <Relay />
      </section>

      <section className="beliefs wrap" aria-labelledby="bel-h">
        <p className="eyebrow">What we believe</p>
        <h2 className="h2" id="bel-h" style={{ marginTop: 12, maxWidth: '16ch' }}>
          Six beliefs we design every screen around
        </h2>
        <ol>
          {BELIEFS.map((b, i) => (
            <li className="reveal" key={b.title}>
              <span className="n">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="h3">{b.title}</h3>
              <div>
                <p>{b.text}</p>
                <p>
                  {b.more}
                  {b.link && (
                    <>
                      {' '}
                      <Link className="link" to={b.link.to}>
                        {b.link.label}
                      </Link>
                    </>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="wont wrap" aria-labelledby="wont-h">
        <div className="paint p1">
          <p className="eyebrow">Lines we won't cross</p>
          <h2 className="h2" id="wont-h" style={{ marginTop: 12, maxWidth: '20ch' }}>
            Some features we'll never build
          </h2>
          <ul>
            {WONT.map((w) => (
              <li key={w.b}>
                {noEntry}
                <div>
                  <b>{w.b}</b>
                  <span>{w.t}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="work wrap" aria-labelledby="work-h">
        <div>
          <p className="eyebrow">How we work</p>
          <h2 className="h2" id="work-h" style={{ marginTop: 12 }}>
            We use it every day, on itself
          </h2>
          <p>
            Our own repository runs through the same planner, coders, tester and reviewer you'll use. When the product annoys us, we feel it first, and we fix
            it first.
          </p>
          <p>
            We write things down, ship small changes, and keep meetings for the conversations that need faces. If that sounds like your kind of team, we'd like
            to meet you.
          </p>
          <div className="links">
            <Link className="link" to="/careers">
              See open roles
            </Link>
            <Link className="link" to="/changelog">
              Read the changelog
            </Link>
          </div>
        </div>
        <div className="facts" aria-label="About the team">
          {TEAM_FACTS.map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
          <div>
            <span>Where to reach us</span>
            <span>
              <Link className="link" to="/contact">
                Contact
              </Link>
            </span>
          </div>
        </div>
      </section>

      <section className="letter wrap" aria-labelledby="letter-h">
        <div className="paint p2">
          <article className="note">
            <p className="to" id="letter-h">
              To the people who will use this
            </p>
            <p>We know what it's like to hand over work and get back something you have to redo. We built this so you never have to accept that.</p>
            <p>
              If an agent does something you didn't expect, tell us. If a screen makes you work harder than it should, tell us. The product gets better the same
              way your code does: someone notices, someone writes it down, someone fixes it.
            </p>
            <p>Thank you for trusting us with your repositories. We'll keep earning it.</p>
            <p className="sign">
              <i aria-hidden="true" />
              <span>The {NAME} team</span>
            </p>
          </article>
        </div>
      </section>

      <section className="close wrap">
        <h2 className="h2">Give the team its first task</h2>
        <p className="lead" style={{ marginTop: 14 }}>
          Connect a repository and see how it feels to hand off the legwork.
        </p>
        <div className="btns">
          <Link className="btn" to="/signup">
            Start building
          </Link>
          <Link className="btn ghost" to="/contact">
            Talk to us
          </Link>
        </div>
      </section>
    </main>
  )
}
