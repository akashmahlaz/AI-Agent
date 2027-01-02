import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { useReveal } from '@/site/use-reveal'
import { Compare } from './compare'
import { Estimator } from './estimator'
import { Faq } from './faq'
import { BillingToggle, Plans } from './plans'
import './pricing.css'

/** The pricing page: plans, an estimator for a team's week, the full comparison and questions. */
export function PricingPage() {
  const root = useRef<HTMLElement>(null)
  useReveal(root)
  const [yearly, setYearly] = useState(false)
  return (
    <main className="pg-price" ref={root}>
      <section className="atmos pagehead" style={{ paddingBottom: 0 }}>
        <div className="wrap">
          <span className="pill">
            <b />
            Pricing
          </span>
          <h1 className="h1" style={{ margin: '24px auto 0', maxWidth: '14ch' }}>
            Start at $5. Never a surprise bill.
          </h1>
          <p className="lead">
            A plan brings credits for our models, and each task takes exactly what it cost. When credits run out your work is kept, and nothing is charged
            later.
          </p>
          <BillingToggle yearly={yearly} onChange={setYearly} />
        </div>
        <Plans yearly={yearly} />
        <div style={{ height: 40 }} />
      </section>
      <Estimator yearly={yearly} />
      <Compare yearly={yearly} />
      <Faq />
      <section className="atmos close">
        <div className="wrap">
          <h2 className="h2">Start free. Upgrade when the team earns it.</h2>
          <p className="lead" style={{ marginTop: 16 }}>
            Connect a repository and hand over your first task in a few minutes.
          </p>
          <div className="ctas">
            <Link className="btn" to="/signup">
              Start building
            </Link>
            <Link className="btn ghost" to="/enterprise">
              Enterprise
            </Link>
          </div>
        </div>
        <div className="fade" />
      </section>
    </main>
  )
}
