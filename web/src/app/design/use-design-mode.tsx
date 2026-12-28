// Design mode for a task, as approved on Dec 27 (screens 1 to 5). Turning
// Design on puts the canvas beside the task's chat, which narrows into the
// designer's column with the message box under it. The task list makes room
// and the column folds away; turning Design off brings both back.
// Every message goes to the designer. This keeps the session: what is being
// drawn now, the part you pointed at, the comments and sketches waiting to
// go, the line above the box, the Chat and Design files tabs, picking
// screens to build and the hand-off card left in the task.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevL } from '@/components/icons'
import { queryClient } from '@/lib/query'
import type { MessagePart } from '@/lib/queries'
import { cacheDesign, designQuery, designsQuery, foldDraft, patchDesign, restoreDesign, type DesignRun, type DraftBoard } from '@/lib/design'
import type { DesignMode, QueueChip } from '../composer'
import { MiniScreen } from './mini'
import type { Point } from './studio'

// The canvas is its own chunk, fetched the first time Design is turned on.
const DesignStudio = lazy(() => import('./studio'))
export const preloadStudio = () => void import('./studio')

const IDEAS = ['Make the accent warmer', 'Try a dark version', 'Add an empty state']

// Whether a task was left in Design mode: opened again from the task list, it
// goes on with the designer instead of handing the next message to the coder.
const openKey = (id: string) => `lc-design-open-${id}`
const wasOpen = (id: string) => {
  try {
    return localStorage.getItem(openKey(id)) === '1'
  } catch {
    return false
  }
}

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
  /** What the task was last asked, and whether a run is on as it opens. */
  asked?: string
  running?: boolean
  /** Design mode opened: kept on the address so a reload keeps it open. */
  onEnter: (slug: string | null) => void
  onLeave: () => void
  send: (prompt: string, design: DesignRun) => void
  /** Files to attach to the next message (sketches from the canvas). */
  attach: (files: File[]) => void
}) {
  const { id, busy } = o
  const [studio, setStudio] = useState<string | null | undefined>(() => (o.linked === undefined ? (wasOpen(id) ? null : undefined) : o.linked === 'new' || !o.linked ? null : o.linked))
  const open = studio !== undefined
  const { data: list } = useQuery({
    ...designsQuery(id),
    // Safety net: even if an SSE event is dropped mid-run, keep the canvas synced.
    refetchInterval: open && busy ? 5_000 : false,
  })
  const designs = useMemo(() => (list?.designs ?? []).map((d) => ({ slug: d.slug, title: d.title })), [list])
  const slug = open ? (studio && designs.some((d) => d.slug === studio) ? studio : list?.designs[0]?.slug ?? studio ?? null) : null
  const known = !!slug && designs.some((d) => d.slug === slug)
  const { data: full } = useQuery({
    ...designQuery(id, slug ?? ''),
    enabled: known,
  })

  const [drafts, setDrafts] = useState<Record<string, DraftBoard>>({})
  const [point, setPoint] = useState<Point | null>(null)
  const [typed, setTyped] = useState('')
  const [brief, setBrief] = useState(o.asked ?? '')
  const [picking, setPicking] = useState<string[] | null>(null)
  const [flying, setFlying] = useState(false)
  const [result, setResult] = useState<{ text: string; undo?: boolean } | null>(null)
  const pending = useRef<Pending | null>(o.linked === 'new' && o.running ? { kind: 'explore', what: 'the design', drawn: new Set() } : null)
  const [drawingName, setDrawingName] = useState('')
  // What the designer is doing before a screen starts to draw.
  const [stage, setStage] = useState('')
  // The column beside the canvas: the chat, or the design's files.
  const [tab, setTab] = useState<'chat' | 'files'>('chat')
  // The column folds away so the canvas has the whole window.
  const [folded, setFolded] = useState(false)
  const [focus, setFocus] = useState<{ id: string; n: number }>()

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
    setTab('chat')
    o.onLeave()
  }, [o])

  useEffect(() => {
    try {
      if (open) localStorage.setItem(openKey(id), '1')
      else localStorage.removeItem(openKey(id))
    } catch {
      /* storage blocked: only the address remembers it */
    }
  }, [id, open])
  // These are answered in the column, so it comes back for them.
  useEffect(() => {
    if (point || picking) setFolded(false)
  }, [point, picking])

  // The run's events: drafts of screens being written, and their ends.
  const onEvents = useCallback(
    (events: MessagePart[]) => {
      for (const e of events) {
        if (e.type === 'question' || e.type === 'confirmation') {
          setFolded(false)
          setTab('chat')
        }
        const d = e.data
        if (!d) continue
        if ((e.type === 'tool-call-start' || e.type === 'tool-call-input-available') && typeof d.toolName === 'string') {
          if (d.toolName === 'ask_user') {
            setFolded(false)
            setTab('chat')
          }
          const t = d.toolName
          setStage(
            t === 'design_system'
              ? 'Reading your design system'
              : t === 'design_canvas'
                ? 'Drawing the screens'
                : t === 'finish_design'
                  ? 'Verifying screens & links'
                  : /read|list|search|grep|glob/i.test(t)
                    ? 'Looking at your app'
                    : 'Working',
          )
        }
        if (e.type === 'data-design-draft') {
          if (typeof d.slug === 'string' && d.slug) setStudio((cur) => cur ?? (d.slug as string))
          if (typeof d.name === 'string') setDrawingName(d.name)
          setDrafts((all) => foldDraft(all, d))
        } else if (e.type === 'tool-call-output-available' || e.type === 'tool-call-output-error') {
          const call = d.toolCallId
          if (d.toolName === 'design_canvas' || typeof (d.result as { slug?: unknown } | undefined)?.slug === 'string') {
            setDrawingName('')
            setStage('Planning what comes next')
          }
          if (e.type === 'tool-call-output-available') {
            const res = d.result as { slug?: unknown; artboards?: unknown } | undefined
            if (typeof res?.slug === 'string' && res.slug) setStudio((cur) => cur ?? (res.slug as string))
            if (Array.isArray(res?.artboards)) {
              for (const aid of res.artboards) {
                if (typeof aid === 'string' && aid) pending.current?.drawn.add(aid)
              }
            }
          }
          const drop = () =>
            setDrafts((all) => {
              const keys = Object.keys(all).filter((k) => all[k]!.toolCallId === call)
              if (!keys.length) return all
              const next = { ...all }
              for (const k of keys) delete next[k]
              return next
            })
          // The draft stays until the saved screen is here to take its
          // place, so the frame never blinks away in between.
          const saved = (d.result as { slug?: unknown } | undefined)?.slug
          if (e.type === 'tool-call-output-available' && typeof saved === 'string' && saved)
            void Promise.allSettled([
              queryClient.fetchQuery({ ...designsQuery(id), staleTime: 0 }),
              queryClient.fetchQuery({ ...designQuery(id, saved), staleTime: 0 }),
            ]).then(drop)
          else drop()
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
        if (!n)
          setResult({
            text: "The designer didn't draw anything this time. Try saying it another way.",
          })
        else if (p.kind === 'explore') setResult({ text: `${n} screen${n > 1 ? 's' : ''} ready` })
        else setResult({ text: `Changed ${p.what}`, undo: true })
      }
    }
    wasBusy.current = busy
  }, [busy, id])

  // Auto-dismiss the result notification bar so it never sticks permanently above the composer.
  useEffect(() => {
    if (!result) return
    const ms = result.undo ? 10_000 : 6_000
    const t = setTimeout(() => setResult(null), ms)
    return () => clearTimeout(t)
  }, [result])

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

  // The design being built, kept as a card at the end of the task.
  // Persisted in the server manifest (`design.handoff`) rather than browser localStorage.
  const [localHandoff, setLocalHandoff] = useState<{ slug: string; ids: string[] } | null>(null)
  const serverHandoff = useMemo<{ slug: string; ids: string[] } | null>(() => {
    const handedDesigns = (list?.designs ?? []).filter((d) => d.handoff && d.handoff.length > 0)
    if (!handedDesigns.length) return null
    handedDesigns.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const latest = handedDesigns[0]
    if (!latest?.handoff?.length) return null
    return { slug: latest.slug, ids: latest.handoff }
  }, [list?.designs])
  const handoff = localHandoff ?? serverHandoff
  const { data: handed } = useQuery({
    ...designQuery(id, handoff?.slug ?? ''),
    enabled: !!handoff && designs.some((d) => d.slug === handoff.slug),
  })

  const build = () => {
    const d = full?.design
    if (!d || !picking?.length) return
    const ids = d.artboards.map((a) => a.id).filter((x) => picking.includes(x))
    setFlying(true)
    void (async () => {
      try {
        const [patched] = await Promise.all([
          patchDesign(id, d.slug, { picked: ids[0] ?? null, handoff: ids }),
          new Promise((r) => setTimeout(r, 720)),
        ])
        cacheDesign(queryClient, id, patched.design)
      } catch {
        /* proceed so the user isn't stuck if patch failed transiently */
      }
      const names = ids.map((x) => `"${d.artboards.find((a) => a.id === x)?.name ?? x}"`).join(', ')
      o.send(`Build ${names} from the ${d.title} design.`, {
        action: 'build',
        slug: d.slug,
        artboard: ids[0],
        artboards: ids,
      })
      setLocalHandoff({ slug: d.slug, ids })
      setFlying(false)
      setPicking(null)
      setResult(null)
      leave()
    })()
  }

  // Comments waiting to go, as chips in the box. Numbered as their pins.
  const chips = useMemo<QueueChip[]>(() => {
    const d = full?.design
    if (!d) return []
    return d.comments
      .filter((c) => c.state === 'open' || !c.state)
      .map((c, i) => ({
        id: c.id,
        n: i + 1,
        label: c.text,
        where: c.all ? 'every screen' : (d.artboards.find((a) => a.id === c.artboard)?.name ?? c.artboard),
        onRemove: () =>
          void patchDesign(id, d.slug, {
            comments: d.comments.filter((x) => x.id !== c.id),
          }).then((r) => cacheDesign(queryClient, id, r.design)),
      }))
  }, [full, id])

  const designing: DesignMode | undefined = open
    ? {
        slug,
        chips,
        point,
        onUnpoint: () => setPoint(null),
        onText: setTyped,
        hidden: !!picking,
        onSent: (prompt) => {
          setResult(null)
          setTyped('')
          if (!slug) setBrief(prompt)
          pending.current = {
            kind: slug ? 'refine' : 'explore',
            what: point ? `${point.label.toLowerCase()} on ${point.where}` : 'the design',
            drawn: new Set(),
          }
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
        stage={stage || (slug ? 'Working out the change' : 'Planning the screens')}
        typed={typed}
        point={point}
        onPoint={setPoint}
        picking={picking}
        onPicking={setPicking}
        flying={flying}
        focus={focus}
        onSketch={(files) => {
          setFolded(false)
          o.attach(files)
        }}
        folded={folded}
        waiting={chips.length}
        onUnfold={() => setFolded(false)}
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
            <small>lovecode builds them in this task's repository, with your colors and components. Tap a screen to leave it out.</small>
          </div>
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
        <div className="dz-bar run" aria-live="polite">
          <span className="shimmer">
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
          <button
            type="button"
            onClick={() => {
              pending.current = null
              stop()
            }}
          >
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
                    void queryClient.invalidateQueries({
                      queryKey: ['design', id],
                    })
                    void queryClient.invalidateQueries({
                      queryKey: ['designs', id],
                    })
                  })
                }
              >
                Undo
              </button>
            )}
            <button type="button" className="dz-x" aria-label="Dismiss" onClick={() => setResult(null)}>
              ×
            </button>
          </div>
        )}
        {!result && full && full.design.artboards.length > 0 && !point && !typed.trim() && (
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

  // Chat and Design files, at the top of the designer's column.
  const boards = full?.design.artboards ?? []
  const tabs: ReactNode = open && (
    <div className="dz-tabs" role="tablist" aria-label="Designer">
      <button type="button" role="tab" aria-selected={tab === 'chat'} onClick={() => setTab('chat')}>
        Chat
      </button>
      <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')}>
        Design files {boards.length > 0 && <span>{boards.length}</span>}
      </button>
      <button type="button" className="fold" aria-label="Hide the chat" title="Hide the chat: the canvas gets the whole window" onClick={() => setFolded(true)}>
        <ChevL s={14} />
      </button>
    </div>
  )
  const files: ReactNode =
    open && tab === 'files' ? (
      <div className="dz-files" role="tabpanel" aria-label="Design files">
        {!full || !boards.length ? (
          <p>The screens show here once the designer draws them, with the files they live in.</p>
        ) : (
          <ul>
            {boards.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => setFocus((f) => ({ id: a.id, n: (f?.n ?? 0) + 1 }))}>
                  <MiniScreen html={full.pages[a.id] ?? ''} width={a.width} height={a.height} tweaks={full.design.tweaks} size={a.width > a.height ? 64 : 36} />
                  <span>
                    <b>{a.name}</b>
                    <small>
                      .lovecode/designs/{full.design.slug}/{a.id}.html
                    </small>
                  </span>
                  <em>
                    {a.width} × {a.height}
                  </em>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : null

  // One line at the end of the task: which screens the code is built from.
  const names = handoff && handed ? handoff.ids.map((x) => handed.design.artboards.find((a) => a.id === x)?.name ?? x) : []
  const afterThread: ReactNode = handoff && handed && !open && (
    <button type="button" className="dz-card" title={names.join('\n')} onClick={() => enter(handoff.slug)}>
      <span className="screens">
        {handoff.ids.slice(0, 4).map((x) => {
          const a = handed.design.artboards.find((b) => b.id === x)
          return a ? <MiniScreen key={x} html={handed.pages[x] ?? ''} width={a.width} height={a.height} tweaks={handed.design.tweaks} size={a.width > a.height ? 64 : 24} /> : null
        })}
      </span>
      <span className="what">
        <b>{handed.design.title}</b>
        <small>
          {busy ? 'Building' : 'Built from'} {names.length === 1 ? names[0] : `${names.length} screens`}
        </small>
      </span>
      <span className="go">Open the design</span>
    </button>
  )

  return {
    open,
    designs,
    toggle: () => (open ? leave() : enter()),
    leave,
    chat: {
      onEvents,
      designing,
      canvas,
      designAbove: open ? above : undefined,
      afterThread,
      designSide: open ? { tabs, files, folded } : undefined,
    },
  }
}
