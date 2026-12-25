import '@/app/ui-kit/kit.css'
import './audit.css'
// The admin console's audit log (design: audit.html): who did what and when,
// as a live stream of events with a brushable seven-day timeline, filters,
// search, an event drawer and export to CSV or a streaming destination.
// Four preview states: Filled, Loading, New workspace and Error.
// Sample data until the server keeps an audit log.
import { useRouter } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { cx, reducedMotion } from '@/app/ui-kit/cx'
import { AdminTop, useAdminScroller } from '../shell'
import { ALL_TYPES, COLS, H, LIVE, MIN, NOW0, T, emptyLog, plain, seedLog, withPlace, type AuditEvent, type ColId, type Log, type TypeId } from './audit.data'
import { match, searchWords, type ChipKey, type Filters, type Tz } from './audit.logic'
import { Svg } from './bits'
import { Timeline } from './timeline'
import { FilterBar, Chips } from './filters'
import { More, Stream } from './stream'
import { EventDrawer } from './event-drawer'
import { DEST_ICON, ExportDialog, type ExportMode, type Streaming } from './export-dialog'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'New workspace'],
  ['error', 'Error'],
] as const

const fresh0 = (): Filters => ({ q: '', person: '', group: '', repo: '', days: 7, types: ALL_TYPES(), range: null })
const query = (k: string) => new URLSearchParams(location.search).get(k)

export function AuditPage() {
  const [state, setState] = usePreview(STATES)
  const router = useRouter()
  const scroller = useAdminScroller()
  const [toastNode, toast] = useToast()

  const log = useRef<Log>(null)
  const [ev, setEv] = useState<AuditEvent[]>([])
  const [now, setNow] = useState(NOW0)
  const [F, setF] = useState<Filters>(fresh0)
  const [tz, setTz] = useState<Tz>('Asia/Kolkata')
  const [loading, setLoading] = useState(state === 'loading')
  const [story, setStory] = useState(false)
  const [shown, setShown] = useState(60)
  const [older, setOlder] = useState(false)
  const [selId, setSelId] = useState<string | null>(null)
  const [wide, setWide] = useState(true)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [frozen, setFrozen] = useState<AuditEvent[] | null>(null)
  const [pending, setPending] = useState(0)
  const [liveOn, setLiveOn] = useState(true)
  const [errBox, setErrBox] = useState<'' | 'shown' | 'retrying'>('')
  const [streaming, setStreaming] = useState<Streaming | null>(null)
  const [exp, setExp] = useState<{ open: boolean; mode: ExportMode }>({ open: false, mode: 'csv' })

  const streamRef = useRef<HTMLElement>(null)
  const qRef = useRef<HTMLInputElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  // ?event=… in the address, as the design keeps it, so a link opens one event.
  const setEventParam = useCallback(
    (id: string | null) =>
      void router.navigate({
        to: '.',
        search: ((p: Record<string, unknown>) => ({ ...p, event: id ?? undefined })) as never,
        replace: true,
        resetScroll: false,
      }),
    [router],
  )
  const openEvent = useCallback(
    (id: string) => {
      setSelId(id)
      setWide(innerWidth >= 1100)
      setEventParam(id)
    },
    [setEventParam],
  )
  const closeEvent = useCallback(() => {
    setSelId((s) => {
      if (s) setEventParam(null)
      return null
    })
  }, [setEventParam])

  // Draw a preview state, as the design's preview switch does.
  useEffect(() => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    setSelId(null)
    setNow(NOW0)
    setPending(0)
    setFrozen(null)
    setErrBox('')
    setStreaming(null)
    setShown(60)
    setStory(false)
    const f = fresh0()
    const tq = query('type')
    if (tq && tq in T) f.types = new Set([tq as TypeId])
    setF(f)
    setLiveOn(true)
    log.current = state === 'empty' ? emptyLog() : seedLog()
    setEv([...log.current.events].sort((a, b) => b.t - a.t))
    setLoading(state === 'loading')
    if (state === 'loading') later(() => setLoading(false), 1600)
    if (state === 'empty') {
      setStory(true)
      setLiveOn(false)
    }
    if (state === 'error') {
      setStreaming({ d: 'datadog', label: 'Datadog \u00b7 EU1', bad: true })
      setErrBox('shown')
      setLiveOn(false)
    }
    if (state === 'filled') {
      const id = query('event')
      if (id) openEvent(id)
    }
  }, [state, later, openEvent])

  // ---------- live: a new event every few seconds while Live is on ----------
  const liveI = useRef(0)
  const latest = useRef({ ev, now, F, liveOn, frozen })
  latest.current = { ev, now, F, liveOn, frozen }
  useEffect(() => {
    if (state !== 'filled') return
    const t = setInterval(
      () => {
        const L = latest.current
        if (!L.liveOn || document.hidden || !log.current) return
        const now2 = L.now + 2 * MIN
        const e = withPlace(log.current.add({ ...LIVE[liveI.current++ % LIVE.length]!(), t: now2 - 10e3 }))
        const above = (streamRef.current?.getBoundingClientRect().top ?? 999) < 60
        // Scrolled into the list: keep it still and say how many came in.
        if (above && !L.frozen) setFrozen(L.ev)
        if (match(e, L.F, now2)) {
          if (above) setPending((p) => p + 1)
          setFresh((s) => new Set(s).add(e.id))
          setTimeout(
            () =>
              setFresh((s) => {
                const n = new Set(s)
                n.delete(e.id)
                return n
              }),
            2500,
          )
        }
        setNow(now2)
        setEv([e, ...L.ev])
      },
      reducedMotion() ? 12000 : 7000,
    )
    return () => clearInterval(t)
  }, [state])
  const showNew = useCallback(() => {
    setPending(0)
    setFrozen(null)
  }, [])
  useEffect(() => {
    if (!scroller || !pending) return
    const onScroll = () => {
      if ((streamRef.current?.getBoundingClientRect().top ?? 0) > 60) showNew()
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [scroller, pending, showNew])

  // ---------- filters ----------
  const change = useCallback((patch: Partial<Filters>) => {
    setF((f) => ({ ...f, ...patch }))
    setShown(60)
    setFrozen(null)
  }, [])
  const clear = useCallback(
    (k: ChipKey | 'all') => {
      const p: Partial<Filters> = {}
      if (k === 'q' || k === 'all') p.q = ''
      if (k === 'person' || k === 'all') p.person = ''
      if (k === 'group' || k === 'all') p.group = ''
      if (k === 'repo' || k === 'all') p.repo = ''
      if (k === 'types' || k === 'all') p.types = ALL_TYPES()
      if (k === 'range' || k === 'all') p.range = null
      change(p)
    },
    [change],
  )
  const onFilters = useCallback(
    (patch: Partial<Filters>) => {
      change(patch)
      if (patch.days === 30) toast('This workspace’s first 7 days are shown. Older events are kept for a year.')
    },
    [change, toast],
  )
  // "/" goes to the search; Escape lets go of a time range.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? ''
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(tag) && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        qRef.current?.focus()
      }
      if (e.key === 'Escape' && latest.current.F.range && !document.querySelector('dialog[open]')) change({ range: null })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [change])

  const list = useMemo(() => (frozen ?? ev).filter((e) => match(e, F, now)), [frozen, ev, F, now])
  const people = useMemo(() => [...new Set(ev.filter((e) => e.actor.kind === 'person').map((e) => e.actor.n))].sort((a, b) => a.localeCompare(b)), [ev])
  const re = useMemo(() => (F.q ? searchWords(F.q) : null), [F.q])
  const sel = selId ? (ev.find((e) => e.id === selId) ?? null) : null

  const more = () => {
    setOlder(true)
    later(
      () => {
        setOlder(false)
        setShown((s) => s + 60)
      },
      reducedMotion() ? 0 : 500,
    )
  }

  // ---------- export ----------
  const download = (scope: 'filtered' | 'all', cols: ColId[]) => {
    const rows = ev.filter((e) => (scope === 'all' ? now - e.t <= 7 * 24 * H : match(e, F, now)))
    const red = (v: string | null) => (v === 'hidden' ? '[redacted]' : v)
    const get: Record<ColId, (e: AuditEvent) => string> = {
      time: (e) => new Date(e.t).toISOString(),
      actor: (e) => e.actor.n,
      email: (e) => (e.actor.kind === 'person' ? e.actor.e : ''),
      type: (e) => T[e.type].n,
      action: (e) => e.actor.n + ' ' + plain(e.s),
      repo: (e) => e.repo || '',
      ip: (e) => e.ip || '',
      changes: (e) => e.ch.map(([f, b, a]) => `${f}: ${red(b) ?? '(none)'} -> ${red(a)}`).join('; '),
      id: (e) => e.id,
    }
    const cell = (v: string) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)
    const csv = [cols.map((c) => COLS.find((x) => x[0] === c)![1]).join(','), ...rows.map((e) => cols.map((c) => cell(get[c](e))).join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = 'kirana-labs-audit-2026-12-25.csv'
    document.body.append(a)
    a.click()
    setTimeout(() => {
      URL.revokeObjectURL(a.href)
      a.remove()
    }, 500)
    toast(`Downloaded ${rows.length} events as CSV`)
  }
  const stopStreaming = () => {
    const s = streaming
    if (!s) return
    setStreaming(null)
    toast(`Stopped streaming to ${s.label}`, () => setStreaming(s))
  }

  const copy = (text: string, msg: string) => {
    const done = () => toast(msg)
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, done)
    else done()
  }

  const pillHost = scroller?.parentElement ?? null
  return (
    <div className="wrap pg-audit">
      <AdminTop>
        <button type="button" className={cx('btn au-live', !liveOn && 'paused')} aria-pressed={liveOn} onClick={() => setLiveOn((o) => !o)}>
          <span className="livedot" />
          <span>{liveOn ? 'Live' : 'Paused'}</span>
        </button>
        <button type="button" className="btn pri" onClick={() => setExp({ open: true, mode: streaming?.bad ? 'stream' : 'csv' })}>
          <Svg size={14}>
            <path d="M8 2.5v8M4.8 7.5L8 10.7l3.2-3.2M3 13.5h10" />
          </Svg>
          Export
        </button>
      </AdminTop>

      <div className="phead">
        <div className="tx">
          <h1>Audit log</h1>
          <p>Who did what, and when. Every sign-in, invite, role change, policy change, task, pull request and key in Kirana Labs, by people, agents and connected systems. Kept for one year.</p>
        </div>
      </div>

      {streaming && <DestCard s={streaming} onEdit={() => setExp({ open: true, mode: 'stream' })} onStop={stopStreaming} />}
      {errBox && (
        <div className="errbox" style={{ marginBottom: 16 }}>
          <Svg>
            <path d="M8 2l6.5 11.5h-13z" />
            <path d="M8 6.5v3M8 11.6v.1" />
          </Svg>
          <span className="sp">Live updates stopped. Events are still being recorded; you’re seeing everything up to 10:31 IST.</span>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setErrBox('retrying')
              later(() => {
                setErrBox('')
                setLiveOn(true)
                toast('Reconnected. 3 events came in while you were away.')
              }, 900)
            }}
          >
            {errBox === 'retrying' ? (
              <>
                <span className="spin" />
                Reconnecting
              </>
            ) : (
              'Reconnect'
            )}
          </button>
        </div>
      )}

      <Timeline ev={ev} F={F} now={now} tz={tz} loading={loading} onTypes={(types) => change({ types })} onRange={(range) => change({ range })} />

      <FilterBar ref={qRef} F={F} people={people} tz={tz} onChange={onFilters} onTz={setTz} />
      <Chips F={F} tz={tz} onClear={clear} />

      <Stream ref={streamRef} list={list} shown={shown} tz={tz} now={now} re={re} q={F.q} selId={selId} fresh={fresh} loading={loading} story={story && !loading} onOpen={openEvent} onClearAll={() => clear('all')} />
      {!loading && !story && <More total={list.length} shown={shown} loading={older} onMore={more} />}
      {(loading || story) && <div className="more" />}

      {pillHost &&
        createPortal(
          <button
            type="button"
            className={cx('au-newpill', pending > 0 && 'on')}
            onClick={() => {
              showNew()
              const st = streamRef.current
              if (scroller && st) {
                const top = st.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
                scroller.scrollTo({ top: top - 64, behavior: reducedMotion() ? 'auto' : 'smooth' })
              }
            }}
          >
            <Svg size={13} sw={1.8}>
              <path d="M8 13V3M4 7l4-4 4 4" />
            </Svg>
            <span>{pending > 1 ? `${pending} new events` : '1 new event'}</span>
          </button>,
          pillHost,
        )}

      <EventDrawer
        e={sel}
        all={ev}
        now={now}
        tz={tz}
        wide={wide}
        onClose={closeEvent}
        onGo={openEvent}
        onCopy={(what, json) => (what === 'json' ? copy(json, 'Copied the event as JSON') : copy(location.href, 'Copied a link to this event. Only admins can open it.'))}
        onOnly={(e) => {
          change({ person: e.actor.kind === 'person' ? e.actor.n : '@agents' })
          closeEvent()
        }}
      />

      <ExportDialog
        open={exp.open}
        mode={exp.mode}
        streaming={streaming}
        filtered={list.length}
        all={ev.filter((e) => now - e.t <= 7 * 24 * H).length}
        onClose={() => setExp((x) => ({ ...x, open: false }))}
        onDownload={download}
        onStream={(s, tested) => {
          setStreaming(s)
          toast(tested ? `Streaming to ${s.label}. The next event goes out within a minute.` : `Streaming to ${s.label}. Send a test event any time from Export.`)
        }}
        toast={toast}
      />

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}

function DestCard({ s, onEdit, onStop }: { s: Streaming; onEdit: () => void; onStop: () => void }) {
  return (
    <div className={cx('card dest', s.bad && 'bad')}>
      <span className="di">
        {s.d === 'datadog' ? (
          <Svg sw={1.5}>
            <path d="M2.5 11.5l3-4 3 2.5 5-6" />
          </Svg>
        ) : (
          DEST_ICON[s.d]
        )}
      </span>
      <span className="tx">
        {s.bad ? (
          <>
            Delivery to <b style={{ fontWeight: 500 }}>{s.label}</b> is failing
          </>
        ) : (
          <>
            Streaming every event to <b style={{ fontWeight: 500 }}>{s.label}</b>
          </>
        )}
        <small>{s.bad ? '403 Forbidden since 09:12 IST. 214 events are queued and retry for 72 hours.' : 'Last delivery just now \u00b7 nothing waiting'}</small>
      </span>
      {s.bad ? (
        <button type="button" className="btn sm" onClick={onEdit}>
          Update the key
        </button>
      ) : (
        <button type="button" className="btn sm ghost" onClick={onEdit}>
          Edit
        </button>
      )}
      <button type="button" className="btn sm ghost red" onClick={onStop}>
        Stop
      </button>
    </div>
  )
}
