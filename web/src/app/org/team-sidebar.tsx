import './sidebar.css'
// The team sidebar's additions, drawn as the designs draw them: the
// workspace switcher (with its menu) and the team nav (Inbox, Board,
// Automations, Analytics). sidebar.tsx places them around the real tasks.
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import * as Ic from '@/components/icons'
import { NAME } from '@/lib/brand'
import { useToast } from '@/app/ui-kit/toast'
import type { Ws } from './api'
import { route } from './routes'
import { planLabel, useWorkspaceId } from './workspace'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { inboxCountQuery, listen } from '@/lib/live'

const svg = (w: number, s = 15) => ({ width: s, height: s, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: w, 'aria-hidden': true })

/** The workspace name button, its menu, and the close button for the phone drawer. */
export function WorkspaceSwitcher({
  ws,
  list,
  onSwitch,
  onClose,
  initial,
}: {
  /** The current workspace (undefined while the first list loads). */
  ws: Ws | undefined
  /** Every workspace the person is in, from the server. */
  list: Ws[]
  onSwitch: (id: string) => Promise<void>
  onClose: () => void
  /** The signed-in person's initial, for the Personal workspace. */
  initial: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()
  const [toastNode, toast] = useToast()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLElement>('.opt')?.focus()
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('click', onDown)
    addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDown)
      removeEventListener('keydown', onKey)
    }
  }, [open])
  const onMenuKey = (e: KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('.opt') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(i + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(i - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Escape') {
      setOpen(false)
      btn.current?.focus()
    }
  }
  const team = ws?.kind === 'team'
  const close = () => setOpen(false)
  const teams = list.filter((w) => w.kind === 'team')
  const personal = list.find((w) => w.kind === 'personal')
  // Owners and admins only, as the menu says.
  const admin = ws?.role === 'owner' || ws?.role === 'admin'
  const choose = (w: Ws) => {
    close()
    if (w.id === ws?.id) return
    toast(w.kind === 'personal' ? 'Switching to your personal workspace' : `Switching to ${w.name}`)
    onSwitch(w.id).then(
      () => {
        clearTimeout(timer.current)
        timer.current = setTimeout(() => void navigate({ to: '/chat' }), 900)
      },
      () => toast('Couldn\u2019t switch workspaces. Try again.'),
    )
  }
  return (
    <div className="brand ws" ref={ref}>
      <button
        ref={btn}
        type="button"
        className="wsbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="wsMenu"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="mark" />
        <span className="wsn">{ws?.name ?? 'Personal'}</span>
        <span className="wst">{ws ? planLabel(ws.plan) : ''}</span>
        <svg className="chev" {...svg(1.6, 14)}>
          <path d="M5 6.5L8 3.5l3 3M5 9.5l3 3 3-3" />
        </svg>
      </button>
      <button
        type="button"
        className="iconbtn x"
        aria-label="Collapse sidebar"
        title="Collapse sidebar (⌘B)"
        onClick={onClose}
      >
        <Ic.PanelLeft />
      </button>
      {open && (
        <div className="wsmenu" id="wsMenu" role="menu" aria-label="Workspaces" ref={menu} onKeyDown={onMenuKey}>
          <div className="lab">Workspaces</div>
          {teams.map((w) => (
            <button key={w.id} type="button" className="opt" role="menuitemradio" aria-checked={w.id === ws?.id} onClick={() => choose(w)}>
              <span className="wsav k">{w.name[0]}</span>
              <span className="ol">
                {w.name}
                <small>
                  {planLabel(w.plan)} · {w.members} {w.members === 1 ? 'member' : 'members'}
                </small>
              </span>
              {w.id === ws?.id && <Check />}
            </button>
          ))}
          {personal && (
            <button type="button" className="opt" role="menuitemradio" aria-checked={!team} onClick={() => choose(personal)}>
              <span className="wsav p">{initial}</span>
              <span className="ol">
                {personal.name}
                <small>{planLabel(personal.plan)} · just you</small>
              </span>
              {!team && <Check />}
            </button>
          )}
          <hr />
          <Link className="opt" role="menuitem" to={route('/workspace/new')} onClick={close}>
            <svg className="ic" {...svg(1.6)}>
              <path d="M8 3v10M3 8h10" />
            </svg>
            Create a workspace
          </Link>
          {admin && (
            <Link className="opt" role="menuitem" to={route('/admin')} onClick={close}>
              <svg className="ic" {...svg(1.5)}>
                <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" />
                <path d="M5.8 8l1.6 1.6 3-3.2" />
              </svg>
              <span className="ol">
                Admin console<small>Owners and admins</small>
              </span>
            </Link>
          )}
          <Link className="opt" role="menuitem" to="/settings" onClick={close}>
            <Ic.Gear className="ic" />
            Your settings
          </Link>
          <hr />
          <Link className="opt home" role="menuitem" to="/" onClick={close}>
            {NAME}&nbsp;home
          </Link>
        </div>
      )}
      {toastNode}
    </div>
  )
}

function Check() {
  return (
    <svg className="ck" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  )
}

const NAV: { to: string; label: string; badge?: number; icon: ReactNode }[] = [
  {
    to: '/inbox',
    label: 'Inbox',
    icon: (
      <>
        <path d="M2 9.5l1.8-5.6c.2-.5.6-.9 1.2-.9h6c.6 0 1 .4 1.2.9L14 9.5V12a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 12z" />
        <path d="M2 9.5h3.2l.8 1.6h4l.8-1.6H14" />
      </>
    ),
  },
  {
    to: '/board',
    label: 'Board',
    icon: (
      <>
        <rect x="2" y="2.5" width="12" height="11" rx="2" />
        <path d="M6 2.5v11M10 2.5v11" />
      </>
    ),
  },
  { to: '/automations', label: 'Automations', icon: <path d="M9 1.8L3.5 9H8l-1 5.2L12.5 7H8z" /> },
  { to: '/analytics', label: 'Analytics', icon: <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" /> },
]

/** Inbox (with its unread count), Board, Automations and Analytics. */
/** What waits on the person in this workspace, kept current by the live channel. */
function useInboxCount() {
  const ws = useWorkspaceId() ?? ''
  const qc = useQueryClient()
  const { data } = useQuery({ ...inboxCountQuery(ws), enabled: !!ws })
  useEffect(() => {
    if (!ws) return
    return listen(ws, (e) => {
      if (e.type === 'resync' || e.type.startsWith('inbox.')) void qc.invalidateQueries({ queryKey: ['inbox', ws, 'count'] })
    })
  }, [ws, qc])
  return data?.open ?? 0
}

/** Every app in one place; in every workspace, a personal one too. */
export function ProjectsNav() {
  return (
    <nav className="nav" aria-label="Projects">
      <Link className="nv" to="/projects" activeProps={{ className: 'on', 'aria-current': 'page' }}>
        <svg {...svg(1.5)}>
          <rect x="2" y="2.5" width="5" height="5" rx="1.4" />
          <rect x="9" y="2.5" width="5" height="5" rx="1.4" />
          <rect x="2" y="9.5" width="5" height="5" rx="1.4" />
          <rect x="9" y="9.5" width="5" height="5" rx="1.4" />
        </svg>
        <span>Projects</span>
        <span />
      </Link>
      <Link className="nv" to="/integrations" activeProps={{ className: 'on', 'aria-current': 'page' }}>
        <svg {...svg(1.5)}>
          <path d="M6 2v3M10 2v3M4.5 5h7v3a3.5 3.5 0 01-7 0zM8 11.5V14" />
        </svg>
        <span>Integrations</span>
        <span />
      </Link>
    </nav>
  )
}

export function TeamNav() {
  const inbox = useInboxCount()
  return (
    <nav className="nav" aria-label="Team">
      {NAV.map((n) => (
        <Link key={n.to} className="nv" to={route(n.to)} activeProps={{ className: 'on', 'aria-current': 'page' }}>
          <svg {...svg(1.5)}>{n.icon}</svg>
          <span>{n.label}</span>
          {(n.to === '/inbox' ? inbox : n.badge) ? <span className="badge">{n.to === '/inbox' ? inbox : n.badge}</span> : <span />}
        </Link>
      ))}
    </nav>
  )
}
