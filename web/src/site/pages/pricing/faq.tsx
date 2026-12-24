import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { FAQ } from './pricing.data'

const MORE: { q: string; a: ReactNode }[] = [
  {
    q: 'Do you train on our code?',
    a: (
      <>
        No. Your code is used only to do the task you asked for. Requests to your model provider are covered by your own agreement with them. See the{' '}
        <Link to="/privacy">privacy policy</Link> and <Link to="/security">security overview</Link> for details.
      </>
    ),
  },
  {
    q: 'Do you offer discounts?',
    a: (
      <>
        Maintainers of active open source projects, students and registered nonprofits can apply for Pro at no cost. Write to us from the{' '}
        <Link to="/contact">contact page</Link> with a link to your project or proof of enrolment.
      </>
    ),
  },
  {
    q: 'How can we pay?',
    a: "All major cards on every plan. Team plans billed yearly and Enterprise can also pay by invoice. Prices are in US dollars and don't include sales tax or VAT, which is added at checkout where it applies.",
  },
]

export function Faq() {
  return (
    <section className="sec wrap" id="faq">
      <div className="faq">
        <div className="reveal">
          <span className="eyebrow">Questions</span>
          <h2 className="h2" style={{ marginTop: 14 }}>
            Good to know
          </h2>
          <p className="lead" style={{ marginTop: 18 }}>
            Something else?{' '}
            <Link to="/contact" style={{ textDecoration: 'underline' }}>
              Ask us
            </Link>{' '}
            and a person will reply.
          </p>
        </div>
        <div className="reveal">
          {[...FAQ, ...MORE].map((f, i) => (
            <details key={f.q} open={i === 0}>
              <summary>
                {f.q}
                <i aria-hidden="true">+</i>
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
