// The models in the composer's list: what answers soonest for the least money
// first, then the rest. Every row says how soon the first word comes and
// what a million tokens cost.
import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import * as Ic from '@/components/icons'
import { baseModel, type OurModel, type ProvidersResponse } from '@/lib/queries'

const Mark = lazy(() => import('@/components/settings/provider-icon'))

/** How many of one group show when there are hundreds. */
const MANY = 40
/** How many lead the list. */
const LEAD = 5
// From the least money to the most, as the lead does.
const SHELVES = [
  ['fast', 'Fast'],
  ['best', 'Everyday'],
  ['frontier', 'Most capable'],
] as const

type Way = NonNullable<OurModel['providers']>[number]
/** One line of the list: a lovecode model (one of the ways to it), or one that
 * came with the person's own key or their workspace's. */
interface Row {
  id: string
  /** The model, whatever the way. */
  model: string
  name: string
  w?: Way
  tier: 'frontier' | 'best' | 'fast'
  known: boolean
  /** Whose key it comes with; lovecode's own say nothing. */
  from?: string
  title?: string
  plan?: string
}

const usd = (n: number) => `$${+(n / 1e6).toFixed(n < 100_000 ? 3 : 2)}`
/** "$2 / $10": for a million tokens in, and out. */
const price = (w?: Way) => (w?.priceIn == null || w.priceOut == null ? '' : w.priceIn + w.priceOut === 0 ? 'Free' : `${w.about ? '~' : ''}${usd(w.priceIn)} / ${usd(w.priceOut)}`)
const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`
/** What an agent would pay: it reads far more than it writes. */
const weight = (w?: Way) => (w?.priceIn == null || w.priceOut == null ? Infinity : w.priceIn * 4 + w.priceOut)
const middle = (n: number[]) => n.sort((a, b) => a - b)[n.length >> 1]

/** Lower is better: money times waiting, so neither alone makes a model lead. */
function ranked(rows: Row[]): { lead: Row[]; rest: Row[] } {
  const waits = rows.flatMap((r) => r.w?.firstMs ?? [])
  // What nobody timed yet counts as slow, and what has no price as dear.
  const slow = (middle(waits) ?? 1500) * 2
  const dear = (middle(rows.map((r) => weight(r.w)).filter(Number.isFinite)) ?? 1e6) * 2
  const cost = (r: Row) => (Number.isFinite(weight(r.w)) ? weight(r.w) : dear)
  const score = (r: Row) => (r.plan ? Infinity : (cost(r) + 10_000) * (r.w?.firstMs ?? slow))
  const by = [...rows].sort((a, b) => (score(a) === score(b) ? 0 : score(a) - score(b)))
  const lead: Row[] = []
  for (const r of by) {
    if (lead.length === LEAD || rows.length <= LEAD + 2) break
    if (r.known && !r.plan && (waits.length ? r.w?.firstMs != null : price(r.w)) && !lead.some((l) => l.model === r.model)) lead.push(r)
  }
  return { lead: lead.length > 1 ? lead : [], rest: lead.length > 1 ? by.filter((r) => !lead.includes(r)) : by }
}

export function ModelList({ offer, models, model, chosen, short, onModel }: {
  offer?: ProvidersResponse
  models: string[]
  /** What they picked; '' is their default. */
  model: string
  /** What a task starts on now. */
  chosen: string
  short: (m: string) => string
  onModel: (m: string) => void
}) {
  const [find, setFind] = useState('')
  const [everything, setEverything] = useState(false)
  const searching = !!find.trim()
  const words = find.trim().toLowerCase().split(/\s+/)
  // There may be several ways to one model: `lovecode/x@code` is one of them.
  const plain = baseModel(model)
  const team = offer?.workspace ?? []
  // A model stands once for every way there is to it. People choose by price
  // and speed; the way that is asked first carries the model's own id.
  const all: Row[] = (offer?.lovecode?.models ?? []).flatMap((m): Row[] => {
    const row = { model: m.id, name: m.name, tier: m.tier ?? 'best', known: m.known !== false, title: m.description, plan: m.locked ? (m.minPlan === 'team' ? 'Team plan' : 'Pro plan') : undefined } as const
    return m.providers?.length ? m.providers.map((w) => ({ ...row, w, id: m.providers!.length > 1 ? w.id : m.id })) : [{ ...row, id: m.id }]
  })
  // Those of the person's own keys and their workspace's stand among them,
  // told the same way, with whose they are.
  for (const id of models) {
    if (id.startsWith('lovecode/')) continue
    const f = offer?.modelTiers?.[id]
    const shared = team.find((t) => t.id === id)
    const from = shared?.from ?? id.slice(0, id.indexOf('/')).replace(/^custom-/, '')
    all.push({ id, model: id, name: f?.name ?? short(id), w: f && { ...f, id }, tier: f?.tier ?? 'best', known: f?.known !== false, from, title: `${shared ? 'Your workspace’s key' : 'Your own key'}: ${from}${f?.known === false && f.why.includes('tools') ? `. This one ${f.why}` : ''}` })
  }
  const rows = all.filter((r) => (searching ? words.every((w) => `${r.name} ${r.model} ${r.from ?? r.title}`.toLowerCase().includes(w)) : everything || r.known || r.model === plain))
  // One picked before by its model alone is the way asked first.
  const at = rows.some((r) => r.id === model) ? model : (rows.find((r) => r.model === plain)?.id ?? '')
  const count = (l: Row[]) => new Set(l.map((r) => r.model)).size
  const hidden = searching || everything ? 0 : count(all) - count(rows)
  const split = ranked(rows)
  const { lead, rest } = searching ? { lead: [], rest: split.lead.concat(split.rest) } : split
  const timed = lead.some((r) => r.w?.firstMs != null)
  const soonest = Math.min(...lead.map((r) => r.w?.firstMs ?? Infinity))
  const cheapest = Math.min(...rows.map((r) => weight(r.w)))

  const row = (r: Row, leads = false) => {
    const { id, name, w } = r
    if (r.plan)
      return (
        <Link key={id} to="/settings" search={{ section: 'billing' }} className="opt mrow shut">
          <Logo name={name} />
          <span>{name}</span>
          <small>{r.plan}</small>
          <s />
        </Link>
      )
    const badge = !leads ? '' : w?.firstMs === soonest ? 'Fastest' : weight(w) === cheapest ? 'Cheapest' : ''
    const title = [r.title, w?.perSecond && `About ${w.perSecond} tokens a second`, w?.about && 'The provider names no price; this is what others usually ask'].filter(Boolean).join('. ')
    const say = [name, r.from && `from ${r.from}`, w?.firstMs != null && `first word in ${secs(w.firstMs)}`, w?.unlimited && 'takes no credits', price(w) && `${price(w)} for a million tokens in and out`].filter(Boolean).join(', ')
    return (
      <button key={id} type="button" className="opt mrow" role="menuitemradio" aria-checked={at === id} title={title || undefined} aria-label={say} onClick={() => onModel(id)}>
        <Logo name={name} />
        <span>
          {name}
          {r.from && <em>{r.from}</em>}
          {w?.unlimited ? <u>No credits</u> : badge && <u>{badge}</u>}
        </span>
        <i>{w?.firstMs != null && secs(w.firstMs)}</i>
        <i>{price(w)}</i>
        {at === id ? <Ic.Check className="ck" /> : <s />}
      </button>
    )
  }
  const group = (title: string, list: ReactNode[], more = 0) =>
    list.length > 0 && (
      <div key={title} role="group" aria-label={title}>
        <div className="lab shelf">{title}</div>
        {list}
        {more > 0 && <div className="lab">{more} more. Type a name to find one.</div>}
      </div>
    )
  const shelf = (title: string, list: Row[]) => group(title, list.slice(0, MANY).map((r) => row(r)), list.length - MANY)
  return (
    <>
      <div className="mfind">
        <Ic.SearchIc />
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a model" aria-label="Find a model" autoFocus />
      </div>
      {rows.length > 0 && (
        <div className="mhead" aria-hidden>
          <span title="How soon the first word comes, from the last week’s requests">First word</span>
          <span title="Dollars for a million tokens in, and out">1M in / out</span>
        </div>
      )}
      <div className="list">
        {!searching && (
          <button type="button" className="opt mrow" role="menuitemradio" aria-checked={!model} title="Your default model" onClick={() => onModel('')}>
            <Logo name="Auto" />
            <span>Auto</span>
            <small>{chosen ? short(chosen) : 'Your default'}</small>
            {model ? <s /> : <Ic.Check className="ck" />}
          </button>
        )}
        {group(timed ? 'Fast and low cost' : 'Low cost', lead.map((r) => row(r, true)))}
        {searching ? shelf('Models', rest) : SHELVES.map(([tier, title]) => shelf(title, rest.filter((r) => r.tier === tier)))}
        {hidden > 0 && (
          <button type="button" className="opt create" onClick={() => setEverything(true)}>
            Show {hidden} more {hidden === 1 ? 'model' : 'models'}
          </button>
        )}
        {!rows.length && <div className="lab">No model has that in its name.</div>}
      </div>
    </>
  )
}

const Logo = ({ name }: { name: string }) => (
  <b className="mk">{name === 'Auto' ? <Ic.Spark /> : <Suspense fallback={null}><Mark name={name} size={18} /></Suspense>}</b>
)
