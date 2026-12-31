import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { jobsQuery } from '@/lib/queries'
import { useReveal } from '@/site/use-reveal'
import { ApplyForm } from './apply-form'
import { APPLY_STEPS, PERKS } from './careers.data'
import { Roles } from './roles'
import { Week } from './week'
import './careers.css'

/** Careers: how we work, benefits, open roles and the application form. */
export function CareersPage() {
  const ref = useRef<HTMLElement>(null)
  const applyRef = useRef<HTMLElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [role, setRole] = useState('')
  useReveal(ref)
  const jobs = useQuery(jobsQuery)
  const roles = jobs.data

  const apply = (id: string) => {
    setRole(id)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    applyRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })
    window.setTimeout(() => nameRef.current?.focus({ preventScroll: true }), 500)
  }

  return (
    <main className="pg-careers" ref={ref}>
      <section className="atmos hero">
        <div className="wrap">
          <div className="top">
            <div>
              <span className="pill">
                <b />
                <span>Careers{roles && roles.length > 0 ? ` · ${roles.length} open role${roles.length === 1 ? '' : 's'}` : ''}</span>
              </span>
              <h1 className="h1">Do the work only people can do.</h1>
              <p className="lead">
                We're a small remote team building the place where engineers and agents ship software together. We hand our own legwork to agents too, so our
                days go to judgement, taste and care.
              </p>
              <div className="cta">
                <a className="btn" href="#roles">
                  See open roles
                </a>
                <a className="btn ghost" href="#apply">
                  How hiring works
                </a>
              </div>
            </div>
            <aside aria-label="At a glance">
              <div>
                <b>Remote</b>Work from where you do your best work, with a few hours of overlap.
              </div>
              <div>
                <b>4 steps</b>From first call to decision, usually within two weeks.
              </div>
              <div>
                <b>Paid</b>Every work sample we ask for is paid.
              </div>
            </aside>
          </div>
          <Week />
        </div>
        <div className="fade" />
      </section>

      <section className="how wrap" aria-labelledby="how-h">
        <div className="intro">
          <div>
            <p className="eyebrow">How we work</p>
            <h2 className="h2" id="how-h" style={{ marginTop: 12, maxWidth: '14ch' }}>
              Small team, clear writing, real ownership
            </h2>
          </div>
          <p>No ceremony for its own sake. These four habits do most of the work of keeping us fast and kind to each other.</p>
        </div>
        <div className="ways">
          <article className="way reveal">
            <h3>We write it down</h3>
            <p>Decisions start as a short document anyone can comment on. Writing makes thinking visible, and lets people in every time zone take part.</p>
            <div className="art">
              <div className="doc">
                <div className="t">Proposal: resumable workspaces</div>
                <div className="l" style={{ width: '92%' }} />
                <div className="l" style={{ width: '78%' }} />
                <div className="l" style={{ width: '60%' }} />
                <div className="c">
                  <i />4 comments · decided Thursday
                </div>
              </div>
            </div>
          </article>
          <article className="way reveal">
            <h3>We ship small, every day</h3>
            <p>Pull requests you can review over a coffee. Feature flags instead of long branches. Shipping is a habit, not an event.</p>
            <div className="art">
              <div className="prs">
                {(
                  [
                    ['Retry model calls on 429', 38, 6],
                    ['Faster task list on phone', 72, 41],
                    ['Fix branch picker focus', 9, 3],
                  ] as const
                ).map(([t, a, d]) => (
                  <div key={t}>
                    <span>{t}</span>
                    <span>
                      <span className="a">+{a}</span> <span className="d">−{d}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </article>
          <article className="way reveal">
            <h3>Everyone works with agents</h3>
            <p>Engineers, designers and the people who talk to customers all hand work to agents. Our own product is how we build our own product.</p>
            <div className="art">
              <div className="crew">
                <span className="you">Y</span>+<span className="agent a-plan">P</span>
                <span className="agent a-code">C</span>
                <span className="agent a-test">T</span>
                <span className="agent a-review">R</span>
                <span style={{ marginLeft: 6 }}>on every pull request we merge</span>
              </div>
            </div>
          </article>
          <article className="way reveal">
            <h3>You own it, end to end</h3>
            <p>
              You'll take ideas from first sketch to production and keep caring after launch. We trust people with real problems, and we give them the time to
              solve them well.
            </p>
            <div className="art">
              <div className="pager">
                <span className="dot" />
                Shipped to everyone. Error rate unchanged.<small>you · today</small>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="perks wrap" aria-labelledby="perks-h">
        <div className="sticky">
          <p className="eyebrow">Benefits</p>
          <h2 className="h2" id="perks-h" style={{ marginTop: 12 }}>
            Looked after, wherever you live
          </h2>
          <p>Benefits adapt to your country so they're equally good everywhere. These are the same for every level and every team.</p>
        </div>
        <div>
          {PERKS.map((g) => (
            <div className="pgroup reveal" key={g.title}>
              <h3>
                <i style={{ background: g.color }} />
                {g.title}
              </h3>
              <ul>
                {g.items.map(([b, t]) => (
                  <li key={b}>
                    <b>{b}</b>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="roles wrap" id="roles" aria-labelledby="roles-h">
        <p className="eyebrow">Open roles</p>
        <h2 className="h2" id="roles-h" style={{ marginTop: 12 }}>
          Find your part of the team
        </h2>
        {roles?.length ? (
          <Roles roles={roles} onApply={apply} />
        ) : roles ? (
          <p className="norole">Nothing is open right now. If you think you belong here anyway, write to us.</p>
        ) : jobs.isError ? (
          <p className="norole" role="alert">
            The roles didn’t load.{' '}
            <button type="button" onClick={() => void jobs.refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <div className="list wait" aria-busy="true" aria-label="Loading roles">
            {[46, 38, 52, 41].map((w) => (
              <i key={w} style={{ width: `${w}%` }} />
            ))}
          </div>
        )}
        <p className="muted" style={{ marginTop: 22, fontSize: 15 }}>
          Don't see your role? Send a general application below. We read every one.
        </p>
      </section>

      <section className="apply wrap" id="apply" aria-labelledby="apply-h" ref={applyRef}>
        <div className="paint p4">
          <div>
            <p className="eyebrow">How to apply</p>
            <h2 className="h2" id="apply-h" style={{ marginTop: 12 }}>
              Four steps, no puzzles
            </h2>
            <ol className="steps">
              {APPLY_STEPS.map(([b, t]) => (
                <li key={b}>
                  <div>
                    <b>{b}</b>
                    <span>{t}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <ApplyForm ref={nameRef} roles={roles ?? []} role={role} onRole={setRole} />
        </div>
      </section>
    </main>
  )
}
