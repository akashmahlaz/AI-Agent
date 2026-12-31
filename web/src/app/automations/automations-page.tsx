import '@/app/ui-kit/kit.css'
import { SetupFrame, SetupTop } from '@/app/setup-nav/setup-nav'
import './automations.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaces } from '@/app/org/workspace'
import { groupsQuery } from '@/app/org/api'
import { getUser } from '@/lib/api'
import { autoApi, autosQuery, loadDry, setFacts, toAutos, toBody } from './live'
import { NAME } from '@/lib/brand'
import { WORKSPACE } from '@/app/org/data'
import { useToast } from '@/app/ui-kit/toast'
import { Dialog } from '@/app/ui-kit/dialog'
import { reducedMotion } from '@/app/ui-kit/cx'
import { APPR, AUTOMATIONS, STATS, TEMPLATES, TRIG, type Automation } from './automations.data'
import { AutoCard, Skeleton } from './list'
import { Builder, type BuilderStart } from './builder'
import { SRC_ICON } from './icons'

// /automations: tasks that start on their own when something happens in the
// team's tools. The list, the sentence builder with its dry run, and the
// delete dialog. Live from the server (live.ts) once it answers.

type Filter = 'all' | 'on' | 'paused' | 'attn'
const FILTERS: [Filter, string][] = [
  ['all', 'All'],
  ['on', 'On'],
  ['paused', 'Paused'],
  ['attn', 'Needs attention'],
]
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? 0 : ms))

export function AutomationsPage() {
  // Outside development the list starts empty and waits for the workspace.
  const [autos, setAutos] = useState<Automation[]>(() => (import.meta.env.DEV ? structuredClone(AUTOMATIONS) : []))
  const [loading, setLoading] = useState(true)
  const [filt, setFilt] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<number | null>(1)
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null)
  const [reconnecting, setReconnecting] = useState<number | null>(null)
  const [builder, setBuilder] = useState<{ n: number; editing: Automation | null; start: BuilderStart } | null>(null)
  const [del, setDel] = useState<Automation | null>(null)
  const [scrollTo, setScrollTo] = useState<{ id: number | 'builder'; pad: number } | null>(null)
  const [toastNode, toast] = useToast()
  const body = useRef<HTMLDivElement>(null)
  const builderRef = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)

  // The workspace's real automations.
  const qc = useQueryClient()
  const { current: wsNow } = useWorkspaces()
  const ws = wsNow?.id ?? ''
  const aq = useQuery({ ...autosQuery(ws), enabled: !!ws })
  const gq = useQuery({ ...groupsQuery(ws), enabled: !!ws && wsNow?.kind === 'team' })
  const live = !!aq.data
  const stats = useMemo(() => (aq.data ? { ...STATS, ...aq.data.stats } : import.meta.env.DEV ? STATS : { ...STATS, runs: 0, skipped: 0, prs: 0, people: 0 }), [aq.data])
  const me = getUser()
  const myName = me?.display_name || me?.name || 'You'
  const refetch = () => void qc.invalidateQueries({ queryKey: ['automations', ws] })
  /** A change already shown; a refusal says why and reloads the server's version. */
  const send = (p: Promise<unknown>, ok?: string) =>
    p.then(
      () => {
        if (ok) toast(ok)
        refetch()
      },
      (e: unknown) => {
        toast(e instanceof Error ? e.message : 'Couldn’t save that')
        refetch()
      },
    )
  useEffect(() => {
    if (!aq.data) return
    setFacts(aq.data, gq.data?.repos ?? [...new Set(aq.data.automations.map((a) => a.repo).filter((r) => r !== '*'))])
    const next = toAutos(aq.data)
    setAutos(next)
    setOpenId((o) => (o != null && next.some((a) => a.id === o) ? o : (next[0]?.id ?? null)))
    setLoading(false)
  }, [aq.data, gq.data])
  useEffect(() => {
    // The skeleton shows while the list loads (the design's 650 ms without a server, in development).
    if (!import.meta.env.DEV) return
    const t = setTimeout(() => setLoading(false), ws ? 4000 : reducedMotion() ? 0 : 650)
    return () => clearTimeout(t)
  }, [ws])

  // Scroll the page body to the builder or to a saved automation.
  useEffect(() => {
    if (!scrollTo) return
    const el = scrollTo.id === 'builder' ? builderRef.current : list.current?.querySelector(`[data-id="${scrollTo.id}"]`)
    const sb = body.current
    if (el && sb)
      sb.scrollTo({
        top: el.getBoundingClientRect().top - sb.getBoundingClientRect().top + sb.scrollTop - scrollTo.pad,
        behavior: reducedMotion() ? 'auto' : 'smooth',
      })
    setScrollTo(null)
  }, [scrollTo])

  const patch = (id: number, p: Partial<Automation>) => setAutos((l) => l.map((a) => (a.id === id ? { ...a, ...p } : a)))
  const doFlash = (id: number) => setFlash((f) => ({ id, n: (f?.n ?? 0) + 1 }))

  const openBuilder = (a: Automation | null, tpl: keyof typeof TEMPLATES = 'new') => {
    const T = TEMPLATES[tpl]
    const start: BuilderStart = a
      ? { st: { trig: a.trig, p: a.p, repo: a.repo, br: a.br, ag: a.ag, appr: a.appr }, instr: a.instr, max: a.max, hrs: a.hrs, dup: a.dup }
      : { st: T.st, instr: T.instr, max: 10, hrs: 2, dup: true }
    setBuilder((b) => ({ n: (b?.n ?? 0) + 1, editing: a, start }))
    setScrollTo({ id: 'builder', pad: 20 })
  }

  const on = autos.filter((a) => a.on).length
  const count: Record<Filter, number> = {
    all: autos.length,
    on,
    paused: autos.length - on,
    attn: autos.filter((a) => a.attn).length,
  }
  const q = query.trim().toLowerCase()
  const visible = autos.filter(
    (a) =>
      (filt === 'all' || (filt === 'on' && a.on) || (filt === 'paused' && !a.on) || (filt === 'attn' && a.attn)) &&
      (!q || [TRIG[a.trig].short(a.p, NAME), a.repo, a.by, APPR[a.appr].t, a.instr, a.p].join(' ').toLowerCase().includes(q)),
  )

  const act = async (a: Automation, k: 'edit' | 'dup' | 'del' | 'run' | 'reconnect') => {
    if (k === 'edit') openBuilder(a)
    if (k === 'dup') {
      if (live && a.uid) void send(autoApi.duplicate(a.uid))
      const c: Automation = { ...structuredClone(a), uid: undefined, id: Date.now(), on: false, attn: false, by: myName, at: 'Just now', week: 0, runs: [], recent: [] }
      setAutos((l) => {
        const i = l.findIndex((x) => x.id === a.id)
        return [...l.slice(0, i + 1), c, ...l.slice(i + 1)]
      })
      setOpenId(c.id)
      doFlash(c.id)
      toast('Duplicated as paused. Change what you need, then turn it on.')
    }
    if (k === 'del') setDel(a)
    if (k === 'run') {
      if (live && a.uid) {
        try {
          const r = await autoApi.run(a.uid)
          if (r.skipped) return toast(`Skipped: ${r.skipped}.`), refetch()
          if (r.failed) return toast(r.failed), refetch()
        } catch (e) {
          return toast(e instanceof Error ? e.message : 'Couldn’t start it')
        }
        refetch()
      }
      patch(a.id, { recent: [['Just now', TRIG[a.trig].short(a.p, NAME), `Started by ${myName}`, 'run'], ...a.recent] })
      toast('Started. Follow it on the board.')
    }
    if (k === 'reconnect' && live) {
      // The tool is reconnected from Integrations; its events then run.
      location.assign('/integrations')
      return
    }
    if (k === 'reconnect') {
      setReconnecting(a.id)
      await wait(1300)
      setReconnecting(null)
      setAutos((l) =>
        l.map((x) =>
          x.id === a.id
            ? {
                ...x,
                attn: false,
                recent: [
                  ['Just now', 'PAY-91 Duplicate payout rows', 'Waited while Jira was away', 'run'],
                  ['Just now', 'PAY-90 Late fee on paid invoices', 'Waited while Jira was away', 'run'],
                  ...x.recent,
                ],
              }
            : x,
        ),
      )
      doFlash(a.id)
      toast('Jira is back. The two waiting events are running now.')
    }
  }

  const clearAll = () => {
    setQuery('')
    setFilt('all')
  }

  let listBody
  if (aq.isError && !aq.data)
    listBody = (
      <div className="errbox" role="alert">
        <span className="sp">Automations didn{'\u2019'}t load. Nothing has changed; try again in a moment.</span>
        <button type="button" className="btn sm" onClick={() => void aq.refetch()}>
          Try again
        </button>
      </div>
    )
  else if (loading) listBody = <Skeleton />
  else if (!autos.length)
    listBody = (
      <div className="card">
        <div className="emptybox">
          <span className="src cl" style={{ width: 44, height: 44, borderRadius: 14 }}>
            {SRC_ICON.cl}
          </span>
          <b>No automations yet</b>
          <p>Start with one your team already does by hand. Each starts a normal task, so you can watch it on the board and stop it at any time.</p>
          <div className="btns">
            <button type="button" className="btn" onClick={() => openBuilder(null, 'label')}>
              Fix issues labelled agent:fix
            </button>
            <button type="button" className="btn" onClick={() => openBuilder(null, 'ci')}>
              Fix forward when CI fails
            </button>
            <button type="button" className="btn" onClick={() => openBuilder(null, 'cron')}>
              Weekly security updates
            </button>
          </div>
        </div>
      </div>
    )
  else if (!visible.length)
    listBody = (
      <div className="card">
        <div className="emptybox">
          <b>
            {q
              ? `Nothing matches “${q}”.`
              : filt === 'attn'
                ? 'Nothing needs attention.'
                : filt === 'paused'
                  ? 'No paused automations.'
                  : 'No automations are on.'}
          </b>
          <p>{q ? 'Search looks at triggers, repositories, instructions and people.' : 'Every automation is listening for its events.'}</p>
          <div className="btns">
            <button type="button" className="btn" onClick={clearAll}>
              Show all
            </button>
          </div>
        </div>
      </div>
    )
  else
    listBody = visible.map((a) => (
      <div key={a.id} data-id={a.id} style={{ display: 'contents' }}>
        <AutoCard
          key={flash?.id === a.id ? `f${flash.n}` : 'a'}
          a={a}
          open={openId === a.id}
          flash={flash?.id === a.id}
          reconnecting={reconnecting === a.id}
          onToggleOpen={() => setOpenId((o) => (o === a.id ? null : a.id))}
          onSwitch={(v) => {
            patch(a.id, { on: v })
            if (live && a.uid) void send(autoApi.toggle(a.uid, v))
            toast(v ? 'On. It starts with the next matching event.' : 'Paused. Events that arrive while it is paused are skipped, not queued.')
          }}
          onAct={(k) => void act(a, k)}
        />
      </div>
    ))

  return (
    <SetupFrame
      page="automations"
      bodyRef={body}
      top={
        <SetupTop
          title="Automations"
          sub={`${wsNow?.name ?? (import.meta.env.DEV ? WORKSPACE.name : '')} · Setup · ${autos.length} automation${autos.length === 1 ? '' : 's'}`}
        >
          <button type="button" className="btn pri" onClick={() => openBuilder(null)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M8 3v10M3 8h10" />
            </svg>
            <span className="lbl">New automation</span>
          </button>
        </SetupTop>
      }
    >
      <div className="shead">
        <div>
          <h1>Automations</h1>
          <p>
            Tasks that start on their own when something happens in your tools. They work in the same offline sandbox as any task, and each one still
            stops at a pull request that a person opens.
          </p>
        </div>
      </div>

      <div className="card stats" aria-label="This week">
        <div className="stat">
          <small>On</small>
          <b>
            {on} <span>of {autos.length}</span>
          </b>
        </div>
        <div className="stat">
          <small>Runs this week</small>
          <b>
            {stats.runs} <span>{stats.skipped} skipped by limits</span>
          </b>
        </div>
        <div className="stat">
          <small>Pull requests opened</small>
          <b>
            {stats.prs} <span>by {stats.people} people</span>
          </b>
        </div>
        <div className="stat">
          <small>Workspace hours used</small>
          <b>
            {aq.data ? aq.data.stats.hours.toLocaleString('en-US') : import.meta.env.DEV ? STATS.hours : '—'} <span>of {aq.data ? aq.data.stats.pool.toLocaleString('en-US') : import.meta.env.DEV ? STATS.pool : '—'}</span>
          </b>
        </div>
      </div>

      {builder && (
        <Builder
          key={builder.n}
          ref={builderRef}
          editing={!!builder.editing}
          start={builder.start}
          onClose={() => setBuilder(null)}
          fetchDry={live ? loadDry : undefined}
          onSave={(rec) => {
            let id: number
            if (builder.editing) {
              id = builder.editing.id
              patch(id, rec)
              if (live && builder.editing.uid) void send(autoApi.save(builder.editing.uid, toBody(rec)), 'Saved. The next run uses these settings.')
              else toast('Saved. The next run uses these settings.')
            } else {
              id = Date.now()
              setAutos((l) => [{ id, ...rec, on: true, runs: [], week: 0, by: myName, at: 'Just now', recent: [] }, ...l])
              if (live) void send(autoApi.create(toBody(rec, true)), 'On. It starts with the next matching event.')
              else toast('On. It starts with the next matching event.')
            }
            setBuilder(null)
            setOpenId(id)
            if (filt === 'paused' || filt === 'attn') setFilt('all')
            doFlash(id)
            setScrollTo({ id, pad: 80 })
          }}
        />
      )}

      <div className="tools">
        <div className="seg" role="group" aria-label="Show">
          {FILTERS.map(([f, label]) => (
            <button key={f} type="button" aria-pressed={filt === f} onClick={() => setFilt(f)}>
              {label} <span className="n">{count[f]}</span>
            </button>
          ))}
        </div>
        <div className="find">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <input className="inp" placeholder="Search automations" aria-label="Search automations" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      <div className="alist" ref={list} aria-live="polite">
        {listBody}
      </div>

      <Dialog
        open={del != null}
        className="setup-dlg"
        title="Delete this automation?"
        sub={del ? `“${TRIG[del.trig].short(del.p, NAME)}” stops listening at once.` : ''}
        onClose={() => setDel(null)}
        onSubmit={(v) => {
          if (v !== 'del' || !del) return
          setAutos((l) => l.filter((a) => a.id !== del.id))
          if (live && del.uid) void send(autoApi.remove(del.uid))
          if (builder?.editing?.id === del.id) setBuilder(null)
          toast('Deleted.')
        }}
        actions={
          <>
            <button className="btn" value="cancel">
              Cancel
            </button>
            <button className="btn redfill" value="del">
              Delete
            </button>
          </>
        }
      >
        <div className="callout info">Tasks it already started keep running and stay on the board. Their history stays in the audit log.</div>
      </Dialog>
      {toastNode}
    </SetupFrame>
  )
}
