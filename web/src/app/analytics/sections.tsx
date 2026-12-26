// The analytics page's sections: the headline with hours saved, where the
// time goes (the idea of the page), the pull request chart, the review pass
// rate, tasks per group, top repositories, and the people view.
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { route } from '@/app/org/routes'
import { reducedMotion } from '@/app/ui-kit/cx'
import { ME, PEOPLE } from '@/app/board/board.data'
import { AGC, G, LIVE, PEOPLE_STATS, REPO_STATS, RF, RNAME, dlabel, fmtM, fmtN, series, type Range, type Totals } from './analytics.data'
import { PRChart, Sparkline, TipRow, useTipOn } from './charts'

export type View = { grp: string; r: Range }

const OkIc = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3.5 8.5l3 3 6-7" />
  </svg>
)
const MergedIc = () => (
  <svg className="merged" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="4" cy="3.5" r="1.6" />
    <circle cx="4" cy="12.5" r="1.6" />
    <circle cx="12" cy="8" r="1.6" />
    <path d="M4 5v6M4 5.5c0 2.5 2 2.5 6.4 2.5" />
  </svg>
)

/** Counts up to `to` over 0.9 s each time `run` changes (not with reduced motion). */
function useCountUp(to: number, run: number) {
  const [v, setV] = useState(to)
  const toRef = useRef(to)
  toRef.current = to
  useEffect(() => {
    if (reducedMotion()) return setV(toRef.current)
    let raf = 0
    const t0 = performance.now()
    const f = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - t0) / 900))
      setV(toRef.current * (1 - Math.pow(1 - k, 3)))
      if (k < 1) raf = requestAnimationFrame(f)
    }
    raf = requestAnimationFrame(f)
    return () => cancelAnimationFrame(raf)
  }, [run])
  useEffect(() => setV(to), [to])
  return v
}

// ---------- headline ----------

function Tile({ l, v, d, c, unit = '%' }: { l: string; v: string; d: number; c: string; unit?: '%' | 'pts' }) {
  const good = d > 0 || l === 'Task to merged'
  return (
    <div className="card tile">
      <span className="l">{l}</span>
      <span className="v">{v}</span>
      <span className="c">
        {d !== 0 && (
          <span className={'delta ' + (good ? 'up' : 'dn')} title="Compared with the period before">
            {d > 0 ? '+' : '−'}
            {Math.abs(d)}
            {unit === 'pts' ? ' pts' : '%'}
          </span>
        )}
        {c}
      </span>
    </div>
  )
}

export function Head({ t, view, anim }: { t: Totals; view: View; anim: number }) {
  const [how, setHow] = useState(false)
  const hero = useCountUp(t.h, anim)
  const rate = t.o ? Math.round((t.m / t.o) * 100) : 0
  const agentMin = t.flow.slice(0, 4).reduce((a, b) => a + b, 0)
  const total = agentMin + t.flow[4]!
  const who = view.grp === 'all' ? 'your team' : view.grp
  return (
    <section className="head">
      <div className="card story">
        <span className="k">
          Hours saved in {RNAME[view.r]}{' '}
          {!t.live && (
            <span className="tag warn" style={{ height: 20 }}>
              Sample
            </span>
          )}
        </span>
        <div className="hero">
          {fmtN(hero)}
          <small>hours</small>
        </div>
        <p>
          {t.m ? (
            <>
              Agents opened <b>{fmtN(t.o)} pull requests</b> for {who}, and people merged <b>{fmtN(t.m)}</b>. A typical task went from request to merged in <b>{fmtM(total)}</b>, and the agents’ part of
              that was <b>{fmtM(agentMin)}</b>.
            </>
          ) : (
            <>
              Agents opened <b>{t.o === 1 ? '1 pull request' : fmtN(t.o) + ' pull requests'}</b> for {who}. {t.o === 1 ? 'It’s' : 'They’re'} waiting on a review, so nothing has merged yet and no
              hours are counted.
            </>
          )}
        </p>
        <button type="button" className="how" aria-expanded={how} onClick={() => setHow((h) => !h)}>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
            <path d="M8 7.2v4M8 5h.01" />
          </svg>
          How hours saved is worked out
        </button>
        <p className={'howtxt' + (how ? '' : ' hidden')}>
          For each merged pull request we estimate how long a change of that size and kind took your team by hand, from your own history, then subtract the time people spent reviewing and steering
          it. It’s an estimate, so it’s shown in whole tens.
          {t.live &&
            (t.est
              ? ' Each message someone sends the agents counts as 5 minutes of their time, and each review as 15.'
              : ' Your team hasn’t merged pull requests by hand in these repositories yet, so for now this shows the agents’ own working hours.')}
        </p>
      </div>
      <div className="tiles">
        <Tile l="Pull requests opened" v={fmtN(t.o)} d={t.d ? t.d.o : t.m ? 18 : 0} c="by the agents" />
        <Tile l="Merged" v={fmtN(t.m)} d={t.d ? t.d.m : t.m ? 22 : 0} c={`${rate}% of opened`} />
        {t.m ? <Tile l="Review pass rate" v={Math.round(t.pass[0]!) + '%'} d={t.d ? t.d.pass : 3} c="merged with no changes asked" unit="pts" /> : <Tile l="Review pass rate" v="—" d={0} c="nothing reviewed yet" />}
        {t.m ? <Tile l="Task to merged" v={fmtM(total)} d={t.d ? t.d.ttm : -14} c="median, start to merge" /> : <Tile l="Task to merged" v="—" d={0} c="nothing merged yet" />}
      </div>
    </section>
  )
}

// ---------- where the time goes ----------

function Seg({ cls, grow, tip, children }: { cls: string; grow: number; tip: () => ReactNode; children?: ReactNode }) {
  return (
    <div className={'fseg ' + cls} style={{ flexGrow: grow }} {...useTipOn(tip)}>
      {children}
    </div>
  )
}

export function Flow({ t, view, whatIf, onWhatIf }: { t: Totals; view: View; whatIf: boolean; onWhatIf: (v: boolean) => void }) {
  // While the bar animates to the other answer, only the waiting part moves;
  // the words change when it lands, as in the design.
  const [grow, setGrow] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => setGrow(null), [whatIf])
  const f = t.flow
  const wait = whatIf ? 30 : f[4]!
  const agentMin = f.slice(0, 4).reduce((a, b) => a + b, 0)
  const all = agentMin + wait
  const toggle = () => {
    if (reducedMotion()) return onWhatIf(!whatIf)
    setGrow(whatIf ? f[4]! : 30)
    timer.current = setTimeout(() => onWhatIf(!whatIf), 950)
  }
  return (
    <section className="card flow">
      <div className="ch">
        <div>
          <h3>Where the time goes</h3>
          <p>Median time for a task in {RNAME[view.r]}, from the request to the merged pull request</p>
        </div>
      </div>
      <div className="cb">
        <div className="fbar" role="img" aria-label={`Agents take ${fmtM(agentMin)}, then the pull request waits ${fmtM(wait)} for a person`}>
          {AGC.map((a, i) => (
            <Seg
              key={a[0]}
              cls={a[2]}
              grow={f[i]!}
              tip={() => (
                <>
                  <b>{a[0]}</b>
                  <TipRow l={a[1]} v={fmtM(f[i]!)} />
                </>
              )}
            >
              {f[i]! / all > 0.045 ? a[3] : ''}
            </Seg>
          ))}
          <Seg
            cls="wait"
            grow={grow ?? wait}
            tip={() => (
              <>
                <b>Waiting for a person</b>
                <TipRow l="Open pull request, not yet reviewed" v={fmtM(wait)} />
              </>
            )}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="8" cy="8" r="6" />
              <path d="M8 4.5V8l2.5 1.5" />
            </svg>
            <span className="wl">Waiting for a person to review</span>
            {'\u00a0'}
            {fmtM(wait)}
          </Seg>
        </div>
        <div className="fscale">
          <span>Request</span>
          <span>
            {whatIf ? 'Merged, if reviews took 30 minutes' : 'Merged'} · {fmtM(all)}
          </span>
        </div>
        <div className="fkeys">
          {AGC.map((a, i) => (
            <span key={a[0]} className="fk">
              <span className={'ag ' + a[2]}>{a[3]}</span>
              {a[0]} <b>{fmtM(f[i]!)}</b>
            </span>
          ))}
          <span className="fk">
            <span className="fsw" />
            Waiting for a person <b>{fmtM(wait)}</b>
          </span>
        </div>
        <div className="fcall">
          <p>
            {whatIf ? (
              <>
                If every review were picked up within 30 minutes, tasks would merge in <b>{fmtM(all)}</b> instead of <b>{fmtM(agentMin + f[4]!)}</b>. The agents wouldn’t need to be any faster.
              </>
            ) : (
              <>
                The agents finish in <b>{fmtM(agentMin)}</b>. Most of a task’s life is the pull request <b>waiting for a person</b>. Answering reviews sooner is the biggest lever you have.
              </>
            )}
          </p>
          <button type="button" className={'btn sm' + (whatIf ? '' : ' pri')} disabled={grow != null} onClick={toggle}>
            {whatIf ? 'Show what happens today' : 'What if reviews took 30 minutes?'}
          </button>
          {whatIf && (
            <Link className="btn sm" to={route('/inbox')}>
              Open your inbox
            </Link>
          )}
        </div>
      </div>
    </section>
  )
}

// ---------- chart and table cards ----------

function TableBtn({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" className="tview" aria-pressed={on} onClick={onClick}>
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
        <path d="M2.5 6.5h11M2.5 9.8h11M6.5 3v10" />
      </svg>
      {on ? 'Chart' : 'Table'}
    </button>
  )
}

function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <table className="dtable">
      <thead>
        <tr>
          {head.map((x, i) => (
            <th key={x} className={i ? 'n' : ''}>
              {x}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, k) => (
          <tr key={k}>
            {r.map((c, i) => (
              <td key={i} className={i ? 'n' : ''}>
                {c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

type CardProps = { t: Totals; view: View; table: boolean; onTable: () => void }

function Card({ h, p, table, onTable, children }: { h: string; p: string; table?: boolean; onTable?: () => void; children: ReactNode }) {
  return (
    <section className="card">
      <div className="ch">
        <div>
          <h3>{h}</h3>
          <p>{p}</p>
        </div>
        {onTable && (
          <>
            <span className="sp" />
            <TableBtn on={!!table} onClick={onTable} />
          </>
        )}
      </div>
      {children}
    </section>
  )
}

export function PRCard({ t, view, table, onTable }: CardProps) {
  const sr = series(t, view.grp, view.r)
  return (
    <Card h="Pull requests, opened and merged" p={`${view.r === 90 ? 'Per week' : 'Per day'}, ${RNAME[view.r]}`} table={table} onTable={onTable}>
      <div className="cb">
        {table ? (
          <DataTable head={['Date', 'Opened', 'Merged']} rows={sr.o.map((x, i) => [dlabel(x.d), x.v, sr.m[i]!.v])} />
        ) : (
          <>
            <div className="legend" style={{ marginBottom: 8 }}>
              <span>
                <i className="ln" style={{ background: 'var(--s1)' }} />
                Opened
              </span>
              <span>
                <i className="ln" style={{ background: 'var(--s2)' }} />
                Merged
              </span>
            </div>
            <PRChart o={sr.o} m={sr.m} r={view.r} />
          </>
        )}
      </div>
    </Card>
  )
}

const PASS_C = ['var(--s1)', 'var(--s2)', 'var(--s3)']
const PASS_L = ['Merged with no changes asked', 'Merged after a change was asked', 'Closed without merging']

function PassSeg({ v, i }: { v: number; i: number }) {
  const on = useTipOn(() => (
    <>
      <b>{PASS_L[i]}</b>
      <TipRow l="Share" v={`${v}%`} />
    </>
  ))
  return <i style={{ flexGrow: v, background: PASS_C[i] }} {...on} />
}

export function PassCard({ t, table, onTable }: CardProps) {
  const p = t.pass.map(Math.round)
  return (
    <Card h="Review pass rate" p="How merged and closed pull requests went" table={table} onTable={onTable}>
      <div className="cb">
        {table ? (
          <DataTable head={['Outcome', 'Share']} rows={PASS_L.map((l, i) => [l, p[i] + '%'])} />
        ) : (
          <div className="pass">
            <div className="big">
              {p[0]}%<small>first time</small>
            </div>
            <div className="pbar" role="img" aria-label={PASS_L.map((l, i) => l + ' ' + p[i] + '%').join(', ')}>
              {p.map((v, i) => (
                <PassSeg key={i} v={v} i={i} />
              ))}
            </div>
            <div className="plist">
              {PASS_L.map((l, i) => (
                <div key={l}>
                  <span>
                    <i style={{ background: PASS_C[i] }} />
                    {l}
                  </span>
                  <em>{p[i]}%</em>
                </div>
              ))}
            </div>
            <p className="note">Reviewer notes are resolved by the agents before a person sees the pull request, so these are the people’s reviews.</p>
          </div>
        )}
      </div>
    </Card>
  )
}

function GroupBar({ row, max, dim }: { row: [string, number, number]; max: number; dim: boolean }) {
  const [k, merged, open] = row
  const on = useTipOn(() => (
    <>
      <b>{k}</b>
      <TipRow c="var(--s1)" l="Merged" v={merged} />
      <TipRow c="var(--s3)" l="Still open" v={open} />
    </>
  ))
  return (
    <div className={'gb' + (dim ? ' dim' : '')}>
      <span>{k}</span>
      <span className="bar" {...on}>
        {merged > 0 && <i style={{ width: (merged / max) * 100 + '%', background: 'var(--s1)' }} />}
        {open > 0 && <i style={{ width: (open / max) * 100 + '%', background: 'var(--s3)' }} />}
      </span>
      <span className="n">{merged + open}</span>
    </div>
  )
}

export function GroupsCard({ view, table, onTable }: CardProps) {
  const f = RF[view.r]
  const rows: [string, number, number][] = Object.entries(G).map(([k, g]) => [k, Math.round(g.m * f), Math.round((g.o - g.m) * f)])
  if (!LIVE.totals && view.grp === 'Security' && view.r === 7) {
    const s = rows.find((r) => r[0] === 'Security')!
    s[1] = 0
    s[2] = 1
  }
  const max = Math.max(1, ...rows.map((r) => r[1] + r[2]))
  return (
    <Card h="Tasks per group" p={`Merged, and still open, ${RNAME[view.r]}`} table={table} onTable={onTable}>
      <div className="cb">
        {table ? (
          <DataTable head={['Group', 'Merged', 'Still open']} rows={rows} />
        ) : (
          <>
            <div className="legend" style={{ marginBottom: 12 }}>
              <span>
                <i style={{ background: 'var(--s1)' }} />
                Merged
              </span>
              <span>
                <i style={{ background: 'var(--s3)' }} />
                Still open
              </span>
            </div>
            <p className="note" style={{ margin: '-4px 0 12px' }}>
              Still open counts tasks that are running, waiting on a person or ready for review.
            </p>
            <div className="gbars">
              {rows.map((r) => (
                <GroupBar key={r[0]} row={r} max={max} dim={view.grp !== 'all' && view.grp !== r[0]} />
              ))}
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

export function ReposCard({ view }: { view: View }) {
  const f = RF[view.r]
  // The real numbers are already for the group shown.
  const list = LIVE.totals ? REPO_STATS : REPO_STATS.filter((r) => view.grp === 'all' || G[view.grp]!.repos.includes(r[0]))
  return (
    <Card h="Top repositories" p="Where the agents’ work was merged">
      <div className="cb" style={{ paddingTop: 6 }}>
        <table className="dtable repos">
          <thead>
            <tr>
              <th>Repository</th>
              <th className="n">Merged</th>
              <th className="n">Pass rate</th>
              <th className="n">To merged</th>
              <th className="n" style={{ width: 90 }}>
                Trend
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r[0]}>
                <td>{r[0]}</td>
                <td className="n">{LIVE.totals ? r[1] : Math.round(r[1] * f * (view.grp === 'all' ? 1 : 0.55))}</td>
                <td className="n">{r[2]}%</td>
                <td className="n">{fmtM(r[3])}</td>
                <td className="n">
                  <span style={{ display: 'inline-block' }}>
                    {!LIVE.totals && <Sparkline name={r[0]} r={view.r} />}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// ---------- people ----------

export function People({ view, q, onQ }: { view: View; q: string; onQ: (q: string) => void }) {
  const f = RF[view.r]
  const list = PEOPLE_STATS.filter((p) => (view.grp === 'all' || p.group === view.grp) && (PEOPLE[p.who]?.name ?? '').toLowerCase().includes(q.toLowerCase())).sort((a, b) =>
    LIVE.totals ? (PEOPLE[a.who]?.name ?? '').localeCompare(PEOPLE[b.who]?.name ?? '') : 0,
  )
  return (
    <>
      <section className="card ethic">
        <span className="ic">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M8 1.8l5 2v4c0 3-2.2 5.2-5 6.4-2.8-1.2-5-3.4-5-6.4v-4z" />
            <path d="M5.8 8l1.6 1.6 3-3.2" />
          </svg>
        </span>
        <div>
          <b>About the work, not the person</b>
          <p>This view shows what each person shipped with the agents and the reviews they gave teammates. It’s there to see where help is needed and to give credit.</p>
          <ul>
            {['No rankings or leaderboards', 'No time at the keyboard, no activity tracking', 'Everyone sees their own card', 'Leads see their group, admins see all'].map((x) => (
              <li key={x}>
                <OkIc />
                {x}
              </li>
            ))}
          </ul>
        </div>
      </section>
      <div className="ptools">
        <input className="inp" placeholder="Find a person" aria-label="Find a person" value={q} onChange={(e) => onQ(e.target.value)} />
        <span className="sp" />
        <small>
          {list.length} {list.length === 1 ? 'person' : 'people'} · sorted by name · {RNAME[view.r]}
        </small>
      </div>
      {list.length ? (
        <div className="pgrid">
          {list.map((s) => {
            const p = PEOPLE[s.who]!
            const mine = s.who === ME
            return (
              <article key={s.who} className={'card pc' + (mine ? ' mine' : '')}>
                <div className="ph">
                  <span className={'av ' + p.tone}>{p.initial}</span>
                  <div>
                    <b style={{ fontWeight: 500 }}>
                      {p.name}
                      {mine && (
                        <>
                          {' '}
                          <span className="tag" style={{ height: 19, fontSize: 11 }}>
                            You
                          </span>
                        </>
                      )}
                    </b>
                    <small>{s.group}</small>
                  </div>
                </div>
                <div className="nums">
                  <div>
                    <b>{Math.max(0, Math.round(s.merged * f))}</b>
                    <small>merged</small>
                  </div>
                  <div>
                    <b>{fmtN(Math.round((s.hours * f) / 10) * 10)}</b>
                    <small>hours saved</small>
                  </div>
                  <div>
                    <b>{Math.round(s.reviews * f)}</b>
                    <small>reviews given</small>
                  </div>
                </div>
                <div>
                  <div className="lab" style={{ marginBottom: 6 }}>
                    Shipped with the agents
                  </div>
                  <ul>
                    {s.shipped.map((x) => (
                      <li key={x}>
                        <MergedIc />
                        <span>{x}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="statebox">
          <h2>No one by that name</h2>
          <p>Try another name, or clear the group filter.</p>
        </div>
      )}
    </>
  )
}
