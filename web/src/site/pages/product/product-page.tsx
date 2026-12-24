import { Link } from '@tanstack/react-router'
import { useRef } from 'react'
import { NAME } from '@/lib/brand'
import { useReveal } from '@/site/use-reveal'
import { Journey } from './journey'
import { PhoneSection } from './phone'
import { ReviewSection } from './review'
import { Setup } from './setup'
import { Team } from './team'
import { Workspace } from './workspace'
import './product.css'

const RIBBON = ['You ask', 'Planner splits', 'Coders write', 'Tester breaks', 'Reviewer reads', 'You open the PR']

/** The product page: one task followed from a sentence to a reviewed pull request. */
export function ProductPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  return (
    <main className="pg-product" ref={root}>
      <section className="atmos pagehead">
        <div className="wrap">
          <span className="pill">
            <b />
            <span>How {NAME} works</span>
          </span>
          <h1 className="h1" style={{ margin: '24px auto 0', maxWidth: '14ch' }}>
            From one sentence to a reviewed pull request
          </h1>
          <p className="lead">
            You describe the work the way you'd brief a colleague. A team of agents plans it, writes it, tries to break it and reads every line, inside a
            private workspace. Then it waits for you.
          </p>
          <div className="ctas">
            <Link className="btn" to="/signup">
              Start building
            </Link>
            <Link className="btn ghost" to="/chat">
              Open the app
            </Link>
          </div>
          <div className="ribbon" aria-label="The six steps of a task">
            {RIBBON.map((r, i) => (
              <RibbonStep key={r} label={r} last={i === RIBBON.length - 1} />
            ))}
          </div>
        </div>
        <div className="fade" />
      </section>
      <Journey />
      <Team />
      <Workspace />
      <PhoneSection />
      <ReviewSection />
      <Setup />
      <section className="atmos close">
        <div className="wrap">
          <h2 className="h2">Give the team its first task</h2>
          <p className="lead" style={{ marginTop: 16 }}>
            Start with the bug that's been sitting in the backlog. See what comes back.
          </p>
          <div className="ctas">
            <Link className="btn" to="/signup">
              Start building
            </Link>
            <Link className="btn ghost" to="/pricing">
              See pricing
            </Link>
          </div>
        </div>
        <div className="fade" />
      </section>
    </main>
  )
}

function RibbonStep({ label, last }: { label: string; last: boolean }) {
  return (
    <>
      <span>{label}</span>
      {!last && <i>→</i>}
    </>
  )
}
