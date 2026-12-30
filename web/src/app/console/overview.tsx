import { Link } from '@tanstack/react-router'
import type { Overview as Data } from './api'
import { cost, usd } from './api'
import { Failed, Head, Skeleton, useRead } from './bits'

const n = (v: number) => v.toLocaleString('en-US')
const short = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** One measure over the last 30 days, a column a day. */
function Days({ title, days }: { title: string; days: [string, number][] }) {
  const top = Math.max(1, ...days.map((d) => d[1]))
  const total = days.reduce((a, d) => a + d[1], 0)
  return (
    <section className="card plot">
      <h2>
        {title}
        <small>
          {n(total)} in 30 days · most in a day {n(Math.max(...days.map((d) => d[1])))}
        </small>
      </h2>
      <div className="cols" role="img" aria-label={`${title}, last 30 days: ${days.map(([d, v]) => `${short(d)} ${v}`).join(', ')}`}>
        {days.map(([d, v]) => (
          <i key={d} title={`${short(d)}: ${n(v)}`} style={{ '--h': v ? `max(3px, ${(v / top) * 100}%)` : '0px' } as never} />
        ))}
      </div>
      <div className="ax" aria-hidden="true">
        <span>{short(days[0]![0])}</span>
        <span>Today</span>
      </div>
    </section>
  )
}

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
              <small>lovecode models cost {cost(d.modelCostMicros)}</small>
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
