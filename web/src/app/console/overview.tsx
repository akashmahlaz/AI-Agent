import { Link } from '@tanstack/react-router'
import type { Overview as Data } from './api'
import { cost, usd } from './api'
import { Days, Failed, Head, Skeleton, useRead } from './bits'

const n = (v: number) => v.toLocaleString('en-US')

export function OverviewPage() {
  const q = useRead<Data>('/platform/overview')
  const d = q.data
  return (
    <>
      <Head title="Overview">How lovecode is doing, and what still needs setting up.</Head>
      {q.isError && !d ? <Failed q={q} /> : !d ? <Skeleton /> : (
        <>
          <div className="card tiles">
            <div>
              <span>People</span>
              <b>{n(d.users)}</b>
              <small>
                {n(d.newUsers)} new and {n(d.activeUsers)} active in 7 days
              </small>
            </div>
            <div>
              <span>Paid plans</span>
              <b>{n(d.paying)}</b>
              <small>{usd(d.mrrCents)} a month</small>
            </div>
            <div>
              <span>Received this month</span>
              <b>{usd(d.takenCents)}</b>
              <small>
                lovecode models cost {cost(d.modelCostMicros)} · <Link to="/console/usage">who used it</Link>
              </small>
            </div>
            <div>
              <span>Tasks today</span>
              <b>{n(d.tasksToday)}</b>
              <small>
                {n(d.running)} running, {n(d.failedToday)} failed
              </small>
            </div>
          </div>
          <div className="two">
            <Days title="New people" days={d.days.map((x) => [x.day, x.users])} />
            <Days title="Tasks" days={d.days.map((x) => [x.day, x.tasks])} />
          </div>
          <section className="blk">
            <h2>Setup</h2>
            <div className="card checks">
              {d.checks.map((c) => (
                <div key={c.name} className="row">
                  <span className={c.ok ? 'tag ok' : 'tag warn'}>{c.ok ? 'Ready' : 'To do'}</span>
                  <div className="rl">
                    <b>{c.name}</b>
                    {(!c.ok || c.name === 'PayPal') && <small>{c.say}</small>}
                  </div>
                </div>
              ))}
              {d.openTickets > 0 && (
                <div className="cfoot">
                  <small>
                    {n(d.openTickets)} open support {d.openTickets === 1 ? 'ticket' : 'tickets'}
                  </small>
                  <Link className="btn sm" to="/support/staff">
                    Open the queue
                  </Link>
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </>
  )
}
