import '@/app/board/team-base'
import './palette.css'
// The ⌘K palette (design: palette.html): one box to find tasks,
// repositories, people and settings, run commands, or describe new work.
// If nothing matches, a sentence becomes a task: it guesses the repository
// from the words and names the branch. Scopes (Tab), prefixes (> commands,
// @ people, # pull requests), nested pages (switch workspace, stop agents,
// start a task in a repository), arrows and Enter, ⌘↵ to start a task.
//
// Sample data for the team (palette.data.ts) plus the user's own tasks from
// the server, which open in the chat. "Start task" opens the new-task page
// with the words in the message box; nothing else is sent anywhere.
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { conversationsQuery } from '@/lib/queries'
import { getUser } from '@/lib/api'
import { ago } from '@/lib/time'
import { route } from '@/app/org/routes'
import { useWorkspace } from '@/app/org/workspace'
import { KitLayer } from '@/app/ui-kit/layer'
import { reducedMotion } from '@/app/ui-kit/cx'
import { StateMenu, WarnIc, useRichToast } from '@/app/board/team-base'
import { I, MagIc } from './icons'
import { CMDS, PEOPLE, REPOS, SCOPES, SETTINGS, TASKS, type Entry, type Scope, type TaskEntry } from './palette.data'
import { Preview } from './preview'
import { ResultRow } from './rows'
import { build, isRow, isSec, parse, scopeCount, type Page, type Row } from './search'
import { PALETTE_STATES, type PaletteState } from './states'
import { savePref } from '@/lib/prefs'

const PLACEHOLDER = 'Search tasks, repositories, people and settings, or describe a task'
const DRAFT_KEY = 'operon:draft'

type Props = {
  open: boolean
  onOpen: () => void
  onClose: () => void
  /** A state picked from the footer's ⋯ menu or ?palette=, with a counter so a pick repeats. */
  preview?: { state: PaletteState; n: number }
  onPreview: (s: PaletteState) => void
}

export default function Palette({ open, onOpen, onClose, preview, onPreview }: Props) {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [ws, setWs, wsList] = useWorkspace()
  const [q, setQ] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [sel, setSel] = useState(0)
  const [page, setPage] = useState<Page | null>(null)
  const [offline, setOffline] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [loadingOnly, setLoadingOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toastNode, toast] = useRichToast()
  const input = useRef<HTMLInputElement>(null)
  const selEl = useRef<HTMLDivElement | null>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const typer = useRef<ReturnType<typeof setInterval>>(undefined)
  const busyT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const later = (fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms))
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout)
      clearInterval(typer.current)
      clearTimeout(busyT.current)
    },
    [],
  )

  // The user's own tasks join the sample ones. A sample task with the same
  // title as one of theirs opens theirs.
  const { data: convs = [] } = useQuery(conversationsQuery)
  const all = useMemo<Entry[]>(() => {
    const byTitle = new Map(convs.map((c) => [c.title, c._id]))
    const sample = TASKS.map((t) => (byTitle.has(t.title) ? { ...t, mine: byTitle.get(t.title) } : t))
    const titles = new Set(TASKS.map((t) => t.title))
    const name = getUser()?.display_name ?? getUser()?.name ?? 'You'
    const own: TaskEntry[] = convs
      .filter((c) => !titles.has(c.title))
      .map((c) => {
        const repo = c.repo?.split('/')[1] ?? 'No repository'
        return {
          type: 'task',
          id: 'm-' + c._id,
          mine: c._id,
          title: c.title,
          s: 'mine',
          r: repo,
          b: '',
          o: name,
          g: '',
          ag: '',
          pr: null,
          d: [0, 0],
          sum: 'One of your tasks. Open it to see the thread and the work so far.',
          when: ago(c.updatedAt),
          href: '/chat',
          sub: `${repo} · ${name}`,
          kw: `${c.repo ?? ''} mine`,
        }
      })
    return [...sample, ...own, ...REPOS, ...PEOPLE, ...SETTINGS, ...CMDS]
  }, [convs])

  const teamWs = ws?.kind === 'team' ? 'team' : 'personal'
  const lines = useMemo(() => build({ q, scope, page, offline, loadingOnly, all, ws: teamWs }), [q, scope, page, offline, loadingOnly, all, teamWs])
  const items = useMemo(() => lines.filter(isRow), [lines])
  const cur = Math.max(0, Math.min(sel, items.length - 1))
  const current: Row | undefined = items[cur]
  const { words, text } = parse(q, scope)

  // Typing or changing scope starts again at the first result.
  const edit = (v: string) => {
    setQ(v)
    setSel(0)
  }
  const pickScope = (s: Scope) => {
    setScope(s)
    setSel(0)
  }

  const focusInput = () => setTimeout(() => input.current?.focus(), 10)

  // Opening focuses the box; closing hands focus back and lets the page
  // behind animate again (the design pauses it while the palette is up).
  const before = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (open) {
      before.current = document.activeElement as HTMLElement | null
      document.body.classList.add('pal-open')
      const t = setTimeout(() => input.current?.focus(), 10)
      return () => clearTimeout(t)
    }
    document.body.classList.remove('pal-open')
    input.current?.blur()
    if (before.current && document.contains(before.current)) before.current.focus?.()
    before.current = null
  }, [open])
  useEffect(() => () => document.body.classList.remove('pal-open'), [])

  useEffect(() => {
    selEl.current?.scrollIntoView({ block: 'nearest' })
  }, [cur, lines])

  const pushPage = useCallback((p: Page) => {
    setPage(p)
    setQ('')
    setSel(0)
    setTimeout(() => input.current?.focus(), 10)
  }, [])
  const popPage = () => {
    setPage(null)
    setSel(0)
    focusInput()
  }
  const compose = (repo: string) => pushPage({ kind: 'compose', repo, label: repo, icon: 'repo', ph: `Describe the task for ${repo}` })

  const go = (to: string) => {
    onClose()
    void navigate({ to: route(to) })
  }

  // "Start task": the new-task page opens with the words in its message box.
  const startTask = (t: string) => {
    if (!t.trim()) {
      input.current?.focus()
      toast('Describe the task first')
      return
    }
    onClose()
    if (pathname === '/chat') {
      // The open new-task page reads the draft only when it opens, so it
      // can't take one now (see the report: a shared fix in the chat page).
      toast('Type the task in the message box below')
      return
    }
    try {
      sessionStorage.setItem(DRAFT_KEY, t[0]!.toUpperCase() + t.slice(1))
    } catch {
      /* storage off: the new-task page opens empty */
    }
    void navigate({ to: route('/chat') })
  }

  const activate = (r: Row | undefined, mod = false) => {
    if (!r) return
    if (mod || r.type === 'new') return startTask(r.type === 'new' ? r.text : text)
    if (r.type === 'task') return r.mine ? (onClose(), void navigate({ to: '/chat/$id', params: { id: r.mine } })) : go(r.href)
    if (r.type === 'wsrow') {
      if (r.cur) return onClose()
      const to = wsList.find((w) => w.kind === r.ws)
      if (to) void setWs(to.id).catch(() => {})
      return go(r.ws === 'team' ? '/board' : '/chat')
    }
    if (r.type === 'cmd') {
      if (r.act === 'compose') return compose(r.repo!)
      if (r.act === 'ws') return pushPage({ kind: 'ws', label: 'Switch workspace', icon: 'ws', ph: 'Find a workspace' })
      if (r.act === 'stop') return pushPage({ kind: 'stop', label: 'Stop agents', icon: 'stop', ph: 'Confirm below' })
      if (r.act === 'pop') return popPage()
      if (r.act === 'new') return go('/chat')
      if (r.act === 'dostop') {
        // The sample task's agents: nothing is running to stop yet.
        onClose()
        toast('Stopped the Coder and Tester. Work so far is kept.')
        return
      }
      if (r.act === 'theme') {
        const d = document.documentElement.classList.toggle('dark')
        try {
          savePref('lc-theme', d ? 'dark' : 'light')
        } catch {
          /* private mode: the choice lasts for this page only */
        }
        return
      }
    }
    if ('href' in r && r.href) go(r.href)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = items.length
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((cur + 1) % Math.max(n, 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((cur - 1 + n) % Math.max(n, 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      activate(current, e.metaKey || e.ctrlKey)
    } else if (e.key === 'Tab' && !page) {
      e.preventDefault()
      const k = SCOPES.findIndex((s) => s[0] === scope)
      pickScope(SCOPES[(k + (e.shiftKey ? -1 : 1) + SCOPES.length) % SCOPES.length]![0])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (page) popPage()
      else if (q) edit('')
      else onClose()
    } else if (e.key === 'Backspace' && !q && page) {
      e.preventDefault()
      popPage()
    }
  }

  // A preview state from the ⋯ menu or ?palette=, as the design sets each up.
  useEffect(() => {
    if (!preview) return
    clearInterval(typer.current)
    setOffline(false)
    setRetrying(false)
    setLoadingOnly(false)
    setBusy(false)
    setScope('all')
    setPage(null)
    setSel(0)
    setQ('')
    onOpen()
    const s = preview.state
    if (s === 'search') setQ('billing')
    else if (s === 'task') {
      const words = 'fix rounding on split invoices'
      let i = 0
      const step = () => {
        setQ(words.slice(0, ++i))
        if (i >= words.length) clearInterval(typer.current)
      }
      if (reducedMotion()) setQ(words)
      else typer.current = setInterval(step, 38)
    } else if (s === 'nested') pushPage({ kind: 'ws', label: 'Switch workspace', icon: 'ws', ph: 'Find a workspace' })
    else if (s === 'none') {
      setScope('person')
      setQ('kubernetes')
    } else if (s === 'offline') setOffline(true)
    else if (s === 'loading') {
      setLoadingOnly(true)
      setQ('gst')
      setBusy(true)
    } else if (s === 'closed') {
      onClose()
      toast('Press ⌘K or / to open search', 2400)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview])

  const placeholder = page ? page.ph : PLACEHOLDER
  const split = current?.type === 'new'

  return (
    <>
      <KitLayer>
        <div
          className={'kit tbase pg-palette' + (open ? '' : ' off')}
          aria-hidden={!open}
          inert={!open}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <div className="k" role="dialog" aria-modal="true" aria-label="Search and commands">
            <div className="kin">
              <MagIc />
              {page && (
                <button type="button" className="crumb" onClick={popPage}>
                  {I[page.icon]}
                  {page.label}
                </button>
              )}
              <input
                ref={input}
                value={q}
                onChange={(e) => {
                  setLoadingOnly(false)
                  edit(e.target.value)
                  setBusy(true)
                  clearTimeout(busyT.current)
                  busyT.current = setTimeout(() => setBusy(false), 220)
                }}
                onKeyDown={onKeyDown}
                autoComplete="off"
                spellCheck={false}
                role="combobox"
                aria-expanded="true"
                aria-controls="kres"
                aria-autocomplete="list"
                aria-activedescendant={current ? 'kpo' + cur : ''}
                placeholder={placeholder}
              />
              {busy && <span className="kload" aria-hidden="true" />}
              <button type="button" className="kesc" aria-label="Close search" onClick={onClose}>
                esc
              </button>
            </div>
            {!page && (
              <div className="kscopes" role="tablist" aria-label="Search in">
                {SCOPES.map(([k, l]) => {
                  const n = words.length && !offline && k !== 'all' ? scopeCount(all, k, words) : 0
                  return (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={scope === k}
                      onClick={() => {
                        pickScope(k)
                        input.current?.focus()
                      }}
                    >
                      {l}
                      {n > 0 && <span className="n">{n}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            <div className={'kbody' + (split ? ' split' : '')}>
              <div className="kres" id="kres" role="listbox" aria-label="Results">
                {offline && (
                  <div className="kerr">
                    <WarnIc s={15} />
                    <span>Search is offline, so tasks, repositories and people won’t show. Commands and settings still work.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRetrying(true)
                        later(() => {
                          setOffline(false)
                          setRetrying(false)
                        }, 700)
                      }}
                    >
                      {retrying ? 'Retrying…' : 'Retry'}
                    </button>
                  </div>
                )}
                {loadingOnly && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skel ksk" style={{ opacity: 1 - i * 0.13 }} />)}
                <Lines
                  lines={lines}
                  sel={cur}
                  words={words}
                  selEl={selEl}
                  onHover={setSel}
                  onPick={(i) => activate(items[i])}
                  onScope={pickScope}
                />
                {!loadingOnly && !items.length && (
                  <div className="kempty">
                    <b>Nothing matches “{text}”</b>
                    <span>Try fewer words, or search all of Kirana Labs.</span>
                    <button
                      type="button"
                      className="btn sm"
                      style={{ marginTop: 6 }}
                      onClick={() => {
                        if (parse(q, scope).s !== 'all') setQ(text)
                        pickScope('all')
                        input.current?.focus()
                      }}
                    >
                      Search everything
                    </button>
                  </div>
                )}
              </div>
              <aside className={'kprev' + (split ? ' mshow' : '')} aria-live="polite">
                <Preview
                  r={current}
                  loading={loadingOnly}
                  onRun={() => activate(current)}
                  onCompose={compose}
                  onNavigate={onClose}
                />
              </aside>
            </div>
            <div className="kfoot">
              <span>
                <span className="kbd">↑</span>
                <span className="kbd">↓</span> move
              </span>
              <span>
                <span className="kbd">↵</span> open
              </span>
              <span className="fhide">
                <span className="kbd">⌘↵</span> start as a task
              </span>
              <span className="fhide">
                <span className="kbd">tab</span> filter
              </span>
              <span className="fhide">
                <span className="kbd">&gt;</span> commands · <span className="kbd">@</span> people · <span className="kbd">#</span> pull requests
              </span>
              <span className="sp" />
              <StateMenu states={PALETTE_STATES} onPick={onPreview} />
            </div>
          </div>
        </div>
      </KitLayer>
      {toastNode}
    </>
  )
}

/** The result list: section titles (with "N more") and rows, numbered as the keyboard moves. */
function Lines({
  lines,
  sel,
  words,
  selEl,
  onHover,
  onPick,
  onScope,
}: {
  lines: ReturnType<typeof build>
  sel: number
  words: string[]
  selEl: React.RefObject<HTMLDivElement | null>
  onHover: (i: number) => void
  onPick: (i: number) => void
  onScope: (s: Scope) => void
}) {
  let n = 0
  return (
    <>
      {lines.map((l, k) => {
        if (isSec(l))
          return (
            <div key={'s' + k} className="ksec" role="presentation">
              <span>{l.sec}</span>
              {l.more ? (
                <button type="button" onClick={() => l.k && onScope(l.k)}>
                  {l.more} more
                </button>
              ) : null}
            </div>
          )
        if (!isRow(l)) return null
        const i = n++
        return (
          <ResultRow
            key={l.id + ':' + i}
            r={l}
            i={i}
            on={i === sel}
            words={words}
            onHover={(j) => j !== sel && onHover(j)}
            onPick={() => onPick(i)}
            selRef={(el) => {
              selEl.current = el
            }}
          />
        )
      })}
    </>
  )
}

