import { Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { useReveal } from '@/site/use-reveal'
import { PATTERNS } from './customers.data'
import { Stories } from './stories'
import { Tuesday } from './tuesday'
import './customers.css'

/** Example team stories: one Tuesday on a timeline, then how four kinds of team set things up. */
export function CustomersPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  return (
    <main className="pg-cust" ref={root}>
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="pill">
            <b />
            Example stories
          </span>
          <h1 className="h1" style={{ margin: '24px auto 0', maxWidth: '14ch' }}>
            What teams hand off, and what they get back
          </h1>
          <p className="lead">
            Four kinds of teams, four ways of working with agents. Follow each one through an ordinary Tuesday, then read how they set things up.
          </p>
          <div className="honest">
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="8" cy="8" r="6.2" />
              <path d="M8 7.2v4M8 4.9v.2" />
            </svg>
            <span>
              These are illustrative examples, not customer testimonials. The teams, names and numbers are made up to show realistic patterns. We'll publish real
              stories only with each team's written permission.
            </span>
          </div>
        </div>
        <div className="fade" />
      </section>
      <section className="wrap" id="tuesday">
        <div className="sec-head reveal">
          <span className="eyebrow">One Tuesday</span>
          <h2 className="h2">A day, seen from two lanes</h2>
          <p className="lead">
            The top lane is what the people did. The bottom lane is what they handed to the agents. Pick a team and watch the day play out, then select any task
            to see what came back.
          </p>
        </div>
        <Tuesday />
      </section>
      <Stories />
      <section className="sec wrap" id="patterns">
        <div className="sec-head reveal">
          <span className="eyebrow">Patterns</span>
          <h2 className="h2">What the teams that get the most out of it do</h2>
        </div>
        <ol className="patterns reveal">
          {PATTERNS.map(([b, p]) => (
            <li key={b}>
              <b>{b}</b>
              <p>{p}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="sec wrap">
        <div className="paint p4 yours reveal">
          <div>
            <h2 className="h3">Using it on your team?</h2>
            <p>
              We'd like to hear what you hand off and what comes back, good and bad. If you're happy for us to share it, we'll write your story with you and
              publish it only with your written approval.
            </p>
          </div>
          <Link className="btn" to="/contact">
            Tell us your story
          </Link>
        </div>
      </section>
      <section className="atmos close">
        <div className="wrap">
          <h2 className="h2">Write your own Tuesday</h2>
          <p className="lead" style={{ marginTop: 16 }}>
            Hand the team one small task today and see how your day changes.
          </p>
          <div className="ctas">
            <Link className="btn" to="/signup">
              Start building
            </Link>
            <Link className="btn ghost" to="/product">
              See how it works
            </Link>
          </div>
        </div>
        <div className="fade" />
      </section>
    </main>
  )
}
