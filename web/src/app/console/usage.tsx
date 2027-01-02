// Who consumes what: cost, credits, models and what keeps failing. A press on
// a person shows only theirs.
import { useEffect, useRef, useState } from 'react'
import { Seg, Tag } from '@/app/ui-kit'
import { cost, PLAN, usd, when, type Consumer, type Consumption, type Sums } from './api'
import { Days, Failed, Head, Skeleton, useRead } from './bits'

const SPAN = [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days']] as const

const n = (v: number) => v.toLocaleString('en-US')
const few = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const part = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(a && a / b < 0.1 ? 1 : 0)}%` : '0%')

/** "12% more than the 7 days before", when there is something to compare. */
function Than({ now, before, days }: { now: number; before: number; days: number }) {
  if (!before) return null
  const by = Math.round(((now - before) / before) * 100)
  const then = days === 1 ? 'yesterday' : `the ${days} days before`
  return <>{by === 0 ? `Same as ${then}` : `${n(Math.abs(by))}% ${by > 0 ? 'more' : 'less'} than ${then}`}</>
}

export function UsagePage() {
  const [span, setSpan] = useState<(typeof SPAN)[number][0]>('30')
  const [who, setWho] = useState<Consumer | null>(null)
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => top.current?.scrollIntoView({ block: 'nearest' }), [who])
  const q = useRead<Consumption>(`/platform/usage?days=${span}${who ? `&user=${who.id}` : ''}`)
  const d = q.data
  const s = d?.now
  return (
    <>
      <div ref={top}>
        <Head title="Usage" acts={<Seg label="Time" options={SPAN} value={span} onChange={setSpan} />}>
          What people consume, what it costs you and what keeps failing. Their messages and code are never shown here.
        </Head>
      </div>
      {who && (
        <div className="only">
          <span>
            Only <b>{who.name || who.email}</b> <small>{who.email}</small>
          </span>
          <button type="button" className="btn sm" onClick={() => setWho(null)}>
            Show everyone
          </button>
        </div>
      )}
      {q.isError && !d ? <Failed q={q} /> : !d || !s ? <Skeleton /> : (
        <div className={q.isPlaceholderData ? 'cs-stack old' : 'cs-stack'} aria-busy={q.isPlaceholderData}>
          <Tiles s={s} d={d} />
          {d.days > 1 && (
            <div className="two">
              <Days title="Cost of lovecode models" days={d.byDay.map((x) => [x.day, x.costMicros])} say={cost} />
              {who ? <Days title="Requests to models" days={d.byDay.map((x) => [x.day, x.requests])} /> : (
                // Most come back, so the days don't add up to the total.
                <Days title="People using it" days={d.byDay.map((x) => [x.day, x.people])} total={s.people} />
              )}
            </div>
          )}
          {s.unpriced > 0 && (
            <div className="errbox" role="status">
              <span className="sp">{n(s.unpriced)} requests went to models without a price, so they cost you money that isn’t counted here or taken from anyone’s credits. Set their prices under lovecode models.</span>
            </div>
          )}
          {!who && <PeopleTable d={d} onPick={setWho} />}
          <ModelsTable d={d} />
          <Errors d={d} />
        </div>
      )}
    </>
  )
}

function Tiles({ s, d }: { s: Sums; d: Consumption }) {
  const all = s.requests + s.ownRequests
  return (
    <div className="card tiles">
      <div>
        <span>lovecode models cost</span>
        <b>{cost(s.costMicros)}</b>
        <small>
          <Than now={s.costMicros} before={d.before.costMicros} days={d.days} />
        </small>
      </div>
      {d.paidCents === null ? (
        <div>
          <span>Requests to models</span>
          <b>{n(all)}</b>
          <small>{n(s.ownRequests)} with their own key</small>
        </div>
      ) : (
        <div>
          <span>Received</span>
          <b>{usd(d.paidCents)}</b>
          <small>{d.paidCents * 10_000 >= s.costMicros ? `${usd(d.paidCents - Math.round(s.costMicros / 10_000))} more than the models cost` : `${usd(Math.round(s.costMicros / 10_000) - d.paidCents)} less than the models cost`}</small>
        </div>
      )}
      <div>
        <span>Tasks</span>
        <b>{n(s.tasks)}</b>
        <small>
          {n(s.failedTasks)} failed, {n(s.stoppedTasks)} stopped by people
        </small>
      </div>
      <div>
        <span>Tokens</span>
        <b>{few.format(s.tokensIn + s.tokensOut)}</b>
        <small>
          {part(s.tokensCached, s.tokensIn)} of what was read came from cache · {part(s.failedRequests, all)} of requests failed
        </small>
      </div>
    </div>
  )
}

function PeopleTable({ d, onPick }: { d: Consumption; onPick: (c: Consumer) => void }) {
  const all = Math.max(1, d.now.costMicros)
  return (
    <section className="blk">
      <h2>People</h2>
      <div className="card">
        {!d.people.length ? <div className="empty">Nobody used a model in this time.</div> : (
          <div className="scrollx">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="num">Cost</th>
                  <th>Credits used</th>
                  <th className="num less">Tasks</th>
                  <th className="num less">Tokens</th>
                  <th className="less">Mostly with</th>
                  <th className="num">Failed</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {d.people.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.name || u.email.split('@')[0]} <Tag>{PLAN[u.plan ?? 'free'] ?? u.plan}</Tag>
                      <small>{u.email}</small>
                    </td>
                    <td className="num">
                      {cost(u.costMicros)}
                      <small>{u.costMicros ? `${part(u.costMicros, all)} of all` : u.ownRequests ? 'Own key' : ''}</small>
                    </td>
                    <td>
                      {u.creditsUsed === null ? '–' : (
                        <span className="lvl" title={`${u.creditsUsed}% of the credits of the personal workspace are used`}>
                          <i style={{ width: `${u.creditsUsed}%` }} />
                          <em>{u.creditsUsed}%{u.creditsUsed >= 100 ? ', out' : ''}</em>
                        </span>
                      )}
                    </td>
                    <td className="num less">{n(u.tasks)}</td>
                    <td className="num less">{few.format(u.tokens)}</td>
                    <td className="less">{u.model ?? '–'}</td>
                    <td className="num">{part(u.failed, u.requests + u.ownRequests)}</td>
                    <td className="end">
                      <button type="button" className="btn sm" onClick={() => onPick(u)}>
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d.peopleTotal > d.people.length && (
          <div className="cfoot">
            <small>
              The {n(d.people.length)} who used most, of {n(d.peopleTotal)}
            </small>
          </div>
        )}
      </div>
    </section>
  )
}

function ModelsTable({ d }: { d: Consumption }) {
  if (!d.models.length) return null
  return (
    <section className="blk">
      <h2>Models</h2>
      <div className="card scrollx">
        <table className="tbl">
          <thead>
            <tr>
              <th>Model</th>
              <th className="num">Cost</th>
              <th className="num">Requests</th>
              <th className="num less">Tokens</th>
              <th className="num less">People</th>
              <th className="num">First word</th>
              <th className="num">Failed</th>
            </tr>
          </thead>
          <tbody>
            {d.models.map((m) => (
              <tr key={`${m.ours}${m.via}${m.model}`}>
                <td className="model">
                  {m.model}
                  <small>{m.ours ? (m.via ?? 'A provider that was removed') : 'People’s own keys'}</small>
                </td>
                <td className="num">{m.ours ? cost(m.costMicros) : 'Theirs'}</td>
                <td className="num">{n(m.requests)}</td>
                <td className="num less">{few.format(m.tokens)}</td>
                <td className="num less">{n(m.people)}</td>
                <td className="num">{m.firstMs === null ? '–' : `${(m.firstMs / 1000).toFixed(1)} s`}</td>
                <td className="num">{part(m.failed, m.requests)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function Errors({ d }: { d: Consumption }) {
  return (
    <section className="blk">
      <h2>What failed with lovecode models</h2>
      <div className="card">
        {!d.errors.length ? <div className="empty">Nothing failed in this time.</div> : d.errors.map((e) => (
          <div key={`${e.model}${e.via}${e.status}${e.error}`} className="row">
            <div className="rl">
              <b>
                {e.model}
                {e.via && ` through ${e.via}`} {e.status ? `answered ${e.status}` : 'didn’t answer'}
              </b>
              <small>{e.error || 'It gave no reason.'}</small>
            </div>
            <small>
              {n(e.times)} {e.times === 1 ? 'time' : 'times'}, {n(e.people)} {e.people === 1 ? 'person' : 'people'}, last {when(e.lastAt)}
            </small>
          </div>
        ))}
      </div>
    </section>
  )
}
