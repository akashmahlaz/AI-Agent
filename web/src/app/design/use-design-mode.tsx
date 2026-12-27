// Design mode for a task, as approved on Dec 27. Turning Design on swaps
// the conversation for the canvas; the message box stays where it is and
// every message goes to the designer. This keeps the session: what is being
// drawn now, the part you pointed at, the line above the box, picking
// screens to build and the hand-off card left in the task.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { queryClient } from '@/lib/query'
import type { MessagePart } from '@/lib/queries'
import { designQuery, designsQuery, foldDraft, patchDesign, restoreDesign, type DesignRun, type DraftBoard } from '@/lib/design'
import type { DesignMode } from '../composer'
import { MiniScreen } from './mini'
import type { Point } from './studio'

// The canvas is its own chunk, fetched the first time Design is turned on.
const DesignStudio = lazy(() => import('./studio'))
export const preloadStudio = () => void import('./studio')

const IDEAS = ['Make the accent warmer', 'Try a dark version', 'Add an empty state']

interface Pending {
  kind: 'explore' | 'refine'
  what: string
  drawn: Set<string>
}

export function useDesignMode(o: {
  id: string
  busy: boolean
  /** ?design= on the address: open on that design ('new' for the newest). */
  linked?: string
  /** Design mode opened: kept on the address so a reload keeps it open. */
  onEnter: (slug: string | null) => void
  onLeave: () => void
  send: (prompt: string, design: DesignRun) => void
}) {
  const { id, busy } = o
  const [studio, setStudio] = useState<string | null | undefined>(o.linked === undefined ? undefined : o.linked === 'new' || !o.linked ? null : o.linked)
  const open = studio !== undefined
  const { data: list } = useQuery(designsQuery(id, busy && !open))
  const designs = useMemo(() => (list?.designs ?? []).map((d) => ({ slug: d.slug, title: d.title })), [list])
  const slug = open ? (studio ?? list?.designs[0]?.slug ?? null) : null
  const known = !!slug && designs.some((d) => d.slug === slug)
  const { data: full } = useQuery({ ...designQuery(id, slug ?? ''), enabled: known })

  const [drafts, setDrafts] = useState<Record<string, DraftBoard>>({})
  const [point, setPoint] = useState<Point | null>(null)
  const [typed, setTyped] = useState('')
  const [brief, setBrief] = useState('')
  const [picking, setPicking] = useState<string[] | null>(null)
  const [flying, setFlying] = useState(false)
  const [result, setResult] = useState<{ text: string; undo?: boolean } | null>(null)
  const pending = useRef<Pending | null>(null)
  const [drawingName, setDrawingName] = useState('')
  // What the designer is doing before a screen starts to draw.
  const [stage, setStage] = useState('')

  const enter = useCallback(
    (s: string | null = null) => {
      preloadStudio()
      setStudio(s)
      o.onEnter(s)
    },
    [o],
  )
  const leave = useCallback(() => {
    setStudio(undefined)
    setPoint(null)
    setPicking(null)
    o.onLeave()
  }, [o])

  // The run's events: drafts of screens being written, and their ends.
  const onEvents = useCallback(
    (events: MessagePart[]) => {
      for (const e of events) {
        const d = e.data
        if (!d) continue
        if ((e.type === 'tool-call-start' || e.type === 'tool-call-input-available') && typeof d.toolName === 'string') {
          const t = d.toolName
          setStage(t === 'design_system' ? 'Reading your design system' : t === 'design_canvas' ? 'Drawing the screens' : /read|list|search|grep|glob/i.test(t) ? 'Looking at your app' : 'Working')
        }
        if (e.type === 'data-design-draft') {
          if (typeof d.slug === 'string' && d.slug && Number(d.from ?? 0) === 0) setStudio(d.slug)
          if (typeof d.name === 'string') setDrawingName(d.name)
          setDrafts((all) => foldDraft(all, d))
        } else if (e.type === 'tool-call-output-available' || e.type === 'tool-call-output-error') {
          const call = d.toolCallId
          setDrafts((all) => {
            const keys = Object.keys(all).filter((k) => all[k]!.toolCallId === call)
            if (!keys.length) return all
            if (e.type === 'tool-call-output-available') for (const k of keys) pending.current?.drawn.add(all[k]!.id)
            const next = { ...all }
            for (const k of keys) delete next[k]
            return next
          })
          void queryClient.invalidateQueries({ queryKey: ['designs', id] })
          void queryClient.invalidateQueries({ queryKey: ['design', id] })
        }
      }
    },
    [id],
  )

  // A run ended: say what came of it, in the line above the box.
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (wasBusy.current && !busy) {
      setDrafts({})
      setDrawingName('')
      setStage('')
      void queryClient.invalidateQueries({ queryKey: ['designs', id] })
      void queryClient.invalidateQueries({ queryKey: ['design', id] })
      const p = pending.current
      pending.current = null
      if (p) {
        const n = p.drawn.size
        if (!n) setResult({ text: "The designer didn't draw anything this time. Try saying it another way." })
        else if (p.kind === 'explore') setResult({ text: `${n} screen${n > 1 ? 's' : ''} ready` })
        else setResult({ text: `Changed ${p.what}`, undo: true })
      }
    }
    wasBusy.current = busy
  }, [busy, id])

  // Open the canvas when the designer draws a new design or redraws one.
  const seen = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    if (!list) return
    const now = new Map(list.designs.map((d) => [d.slug, d.versionBy === 'agent' ? d.version : -1]))
    const before = seen.current
    seen.current = now
    if (!before || open) return
    const fresh = list.designs.find((d) => !before.has(d.slug) || (d.versionBy === 'agent' && (before.get(d.slug) ?? -1) < d.version))
    if (fresh) setStudio(fresh.slug)
  }, [list, open])

  // The design handed to the team, kept as a card at the end of the task.
  const handKey = `lc-handoff-${id}`
  const [handoff, setHandoff] = useState<{ slug: string; ids: string[] } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(handKey) ?? 'null')
    } catch {
      return null
    }
  })
  const { data: handed } = useQuery({ ...designQuery(id, handoff?.slug ?? ''), enabled: !!handoff && designs.some((d) => d.slug === handoff.slug) })

  const build = () => {
    const d = full?.design
    if (!d || !picking?.length) return
    const ids = d.artboards.map((a) => a.id).filter((x) => picking.includes(x))
    setFlying(true)
    setTimeout(() => {
      void patchDesign(id, d.slug, { picked: ids[0] ?? null })
      const names = ids.map((x) => `"${d.artboards.find((a) => a.id === x)?.name ?? x}"`).join(', ')
      o.send(`Build ${names} from the ${d.title} design.`, { action: 'build', slug: d.slug, artboard: ids[0], artboards: ids })
      const h = { slug: d.slug, ids }
      setHandoff(h)
      try {
        localStorage.setItem(handKey, JSON.stringify(h))
      } catch {
        /* private mode: the card lasts for this page only */
      }
      setFlying(false)
      setPicking(null)
      setResult(null)
      leave()
    }, 720)
  }

  const designing: DesignMode | undefined = open
    ? {
        slug,
        chips: [],
        point,
        onUnpoint: () => setPoint(null),
        onText: setTyped,
        hidden: !!picking,
        onSent: (prompt) => {
          setResult(null)
          setTyped('')
          if (!slug) setBrief(prompt)
          pending.current = { kind: slug ? 'refine' : 'explore', what: point ? `${point.label.toLowerCase()} on ${point.where}` : 'the design', drawn: new Set() }
          setPoint(null)
        },
      }
    : undefined

  const canvas: ReactNode = open && (
    <Suspense fallback={<div className="dz dz-loading" />}>
      <DesignStudio
        key={id}
        conversationId={id}
        slug={studio ?? null}
        busy={busy}
        drafts={drafts}
        brief={brief}
        typed={typed}
        point={point}
        onPoint={setPoint}
        picking={picking}
        onPicking={setPicking}
        flying={flying}
      />
    </Suspense>
  )

  const above = ({ busy: running, stop, seed }: { busy: boolean; stop: () => void; seed: (text: string) => void }) => {
    if (picking && full) {
      const n = picking.length
      return (
        <div className="dz-buildbar">
          <div>
            <b>{n ? `Build ${n} screen${n > 1 ? 's' : ''}` : 'Pick at least one screen'}</b>
            <small>The team builds them in this task's repository, with your colors and components. Tap a screen to leave it out.</small>
          </div>
          <span className="faces" aria-label="Planner, Coder and Reviewer">
            <span className="p1">P</span>
            <span className="p2">C</span>
            <span className="p4">R</span>
          </span>
          <button type="button" className="dz-btn" onClick={() => setPicking(null)}>
            Cancel
          </button>
          <button type="button" className="dz-btn pri" disabled={!n || flying} onClick={build}>
            <i /> Build
          </button>
        </div>
      )
    }
    if (running) {
      const done = pending.current?.drawn.size ?? 0
      return (
        <div className="dz-bar" aria-live="polite">
          <span className="spin" />
          <span>
            {drawingName ? (
              <>
                Drawing <b>{drawingName}</b>
                {done > 0 && ` · ${done} done`}
              </>
            ) : stage ? (
              stage
            ) : slug ? (
              'Working out the change'
            ) : (
              'Planning the screens'
            )}
          </span>
          <button type="button" onClick={stop}>
            Stop
          </button>
        </div>
      )
    }
    return (
      <>
        {result && (
          <div className="dz-bar" aria-live="polite">
            <span className="ok">✓</span>
            <span>{result.text}</span>
            {result.undo && slug && !!full?.versions.length && (
              <button
                type="button"
                onClick={() =>
                  void restoreDesign(id, slug, full.versions[full.versions.length - 1]!.n).then(() => {
                    setResult({ text: 'Undone' })
                    void queryClient.invalidateQueries({ queryKey: ['design', id] })
                    void queryClient.invalidateQueries({ queryKey: ['designs', id] })
                  })
                }
              >
                Undo
              </button>
            )}
          </div>
        )}
        {full && full.design.artboards.length > 0 && !point && !typed.trim() && (
          <div className="dz-ideas">
            {IDEAS.map((t) => (
              <button key={t} type="button" onClick={() => seed(t)}>
                {t}
              </button>
            ))}
          </div>
        )}
      </>
    )
  }

  const afterThread: ReactNode = handoff && handed && !open && (
    <div className="dz-card">
      <div className="h">
        <b>Building {handoff.ids.map((x) => handed.design.artboards.find((a) => a.id === x)?.name ?? x).join(', ')} from the design</b>
        <small>v{handed.design.version + 1}</small>
      </div>
      <div className="row">
        {handoff.ids.slice(0, 5).map((x) => {
          const a = handed.design.artboards.find((b) => b.id === x)
          return a ? <MiniScreen key={x} html={handed.pages[x] ?? ''} width={a.width} height={a.height} tweaks={handed.design.tweaks} size={a.width > a.height ? 200 : 96} /> : null
        })}
        <button type="button" className="dz-btn" onClick={() => enter(handoff.slug)}>
          Open the design
        </button>
      </div>
    </div>
  )

  return {
    open,
    designs,
    toggle: () => (open ? leave() : enter()),
    leave,
    chat: { onEvents, designing, canvas, designAbove: open ? above : undefined, afterThread },
  }
}
