import { Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { NAME } from '@/lib/brand'
import { useReveal } from '@/site/use-reveal'
import { DeskScene } from './desk-scene'
import { REQUIREMENTS } from './download.data'
import { DeviceIcon } from './icons'
import { MacSection, PhoneSection, TerminalSection } from './surfaces'
import { Waitlist } from './waitlist'
import './download.css'

const FACT_ICONS = [
  <>
    <path d="M2 4.5h12v8H2z" />
    <path d="M2 5l6 4.5L14 5" />
  </>,
  <>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.5V8l2.5 1.5" />
  </>,
  <path d="M3.5 8.5l3 3 6-7" />,
]
const FACTS = ['One email at launch. No newsletter, no sequence.', "We don't have a date yet, so we won't make one up.", 'The apps come with Pro, Team and Enterprise plans.']

/** The download page: the apps are coming, the browser works today, and a waitlist. */
export function DownloadPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  return (
    <main className="pg-dl" ref={root}>
      <section className="atmos pagehead" style={{ paddingBottom: 40 }}>
        <div className="wrap">
          <span className="pill">
            <b />
            Mac and phone apps · coming soon
          </span>
          <h1 className="h1" style={{ margin: '24px auto 0', maxWidth: '13ch' }}>
            Start at your desk. Finish from anywhere.
          </h1>
          <p className="lead">
            Everything works in your browser and in your terminal today. The Mac app and the phone apps aren't out yet: join the waitlist and we'll email you
            once, the day they're ready.
          </p>
          <div className="ctas">
            <a className="btn" href="#terminal">
              Get it for your terminal
            </a>
            <Link className="btn ghost" to="/chat">
              Open in the browser
            </Link>
          </div>
        </div>
        <DeskScene />
        <div className="fade" />
      </section>
      <TerminalSection />
      <MacSection />
      <PhoneSection />
      <section className="sec wrap">
        <div className="paint p3 today reveal">
          <div>
            <span className="eyebrow">Available today</span>
            <h2 className="h3" style={{ marginTop: 8 }}>
              No app needed to get started
            </h2>
            <p>
              The browser app does everything the native apps will: start tasks, follow the team, review and open pull requests. Add it to your home screen on a
              phone for quick access in the meantime.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Link className="btn" to="/chat">
              Open in the browser
            </Link>
            <Link className="btn ghost" to="/signup">
              Create an account
            </Link>
          </div>
        </div>
      </section>
      <section className="sec wrap" id="waitlist">
        <div className="wl">
          <div className="reveal">
            <span className="eyebrow">Waitlist</span>
            <h2 className="h2" style={{ marginTop: 14 }}>
              Be first to know
            </h2>
            <p className="lead" style={{ marginTop: 18 }}>
              Tell us which apps you want. We'll send one email when they're ready, and invite a small group to try them early.
            </p>
            <div className="facts">
              {FACTS.map((f, i) => (
                <div key={f}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    {FACT_ICONS[i]}
                  </svg>
                  <span>{f}</span>
                </div>
              ))}
            </div>
          </div>
          <Waitlist />
        </div>
      </section>
      <section className="sec wrap" id="requirements">
        <div className="sec-head reveal">
          <span className="eyebrow">Planned requirements</span>
          <h2 className="h2">What you'll need</h2>
          <p className="lead">These may change before launch. The apps are light: your code and the heavy work stay in the cloud workspace.</p>
        </div>
        <div className="req reveal">
          {REQUIREMENTS.map(([p, items]) => (
            <div key={p}>
              <b>
                <DeviceIcon p={p} size={20} />
                {p}
              </b>
              <ul>
                {items.map((it) => (
                  <li key={it}>{it}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="faq reveal">
          <div>
            <h3>When will the apps be ready?</h3>
            <p>We're building them now and don't have a date to share. Join the waitlist and you'll hear the same day they are.</p>
          </div>
          <div>
            <h3>Do I need an app to use {NAME}?</h3>
            <p>
              No. The <Link to="/chat">browser app</Link> does everything. The native apps add the menu bar, a global shortcut and notifications.
            </p>
          </div>
          <div>
            <h3>Will my code be stored on my devices?</h3>
            <p>
              No. The apps show summaries, test results and diffs. Your code stays in the task's private cloud workspace, and nothing reaches your repository until
              you open the pull request.
            </p>
          </div>
          <div>
            <h3>Will the apps cost extra?</h3>
            <p>
              No. They're included with Pro, Team and Enterprise. See <Link to="/pricing">pricing</Link> for what each plan includes.
            </p>
          </div>
        </div>
      </section>
      <section className="atmos close">
        <div className="wrap">
          <h2 className="h2">Close the laptop. The work goes on.</h2>
          <p className="lead" style={{ marginTop: 16 }}>
            Start in the browser today. The apps will meet you where you are.
          </p>
          <div className="ctas">
            <Link className="btn" to="/signup">
              Start building
            </Link>
            <a className="btn ghost" href="#waitlist">
              Join the waitlist
            </a>
          </div>
        </div>
        <div className="fade" />
      </section>
    </main>
  )
}

