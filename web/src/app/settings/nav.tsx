import './nav.css'
// The one list of settings, the same beside every page of them: what is
// yours, what the apps are built and shipped with, the workspace, and its
// security. Each page keeps its own address, so old links go on working.
// People see only the pages their role opens; the server checks again.
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { route } from '@/app/org/routes'
import { useWorkspaces } from '@/app/org/workspace'
import type { Ws } from '@/app/org/api'
import { ADMIN_TABS, tabForPath } from '@/app/admin/tabs'
import { Bars, Bell, Card, Doc, GitHub, Key, Person, Spark, Svg, Team, Warn } from './icons'

export type Who = 'solo' | 'member' | 'lead'
/** Whose settings these are: one person's, a team member's, or those of who runs the team. */
export const whoIs = (ws: Ws | undefined): Who => (ws?.kind !== 'team' ? 'solo' : ws.role === 'owner' || ws.role === 'admin' ? 'lead' : 'member')

/** '/settings?keys' is /settings with ?section=keys, '/integrations?models' with ?open=models. */
type Page = [key: string, label: string, icon: ReactNode, who?: Who[]]
const admin = (id: string) => <Svg>{ADMIN_TABS.find((t) => t.id === id)!.icon}</Svg>
const TEAM: Who[] = ['lead']
const OWN: Who[] = ['solo', 'lead']

const PAGES: { label: string; pages: Page[] }[] = [
  {
    label: 'You',
    pages: [
      ['/settings?account', 'Account', <Person />],
      ['/settings?notifications', 'Notifications', <Bell />],
      ['/settings?instructions', 'Instructions', <Doc />],
      ['/settings?memory', 'Memory', <Spark />],
      ['/settings?keys', 'Your API keys', <Key />],
    ],
  },
  {
    label: 'Build and ship',
    pages: [
      ['/integrations?models', 'AI models', <Svg><path d="M8 1.8l1.6 4.6 4.6 1.6-4.6 1.6L8 14.2l-1.6-4.6L1.8 8l4.6-1.6z" /></Svg>],
      ['/admin/providers', 'Company model keys', admin('providers'), TEAM],
      ['/integrations?github', 'Code', <GitHub />],
      ['/integrations?hosting', 'Hosting', <Svg><path d="M4.5 12.5a3 3 0 01-.4-6 4 4 0 017.7-.6 3.3 3.3 0 01.2 6.6z" /><path d="M8 12V8M6.3 9.5L8 7.8l1.7 1.7" /></Svg>],
      ['/secrets', 'Shared secrets', <Svg><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></Svg>],
      ['/integrations?tools', 'Tools', <Svg><path d="M6 2v3M10 2v3M4.5 5h7v3a3.5 3.5 0 01-7 0zM8 11.5V14" /></Svg>],
      ['/agents', 'Agents', <Svg><circle cx="5" cy="5" r="2" /><circle cx="11" cy="5" r="2" /><circle cx="5" cy="11" r="2" /><circle cx="11" cy="11" r="2" /></Svg>],
      ['/environments', 'Environments', <Svg><path d="M8 1.8l5.5 3v6.4L8 14.2l-5.5-3V4.8z" /><path d="M2.5 4.8L8 7.8l5.5-3M8 7.8v6.4" /></Svg>],
      ['/admin/runners', 'Runners', admin('runners'), OWN],
    ],
  },
  {
    label: 'Workspace',
    pages: [
      ['/admin', 'Overview', admin('org'), TEAM],
      ['/admin/members', 'Members', <Team />, TEAM],
      ['/settings?team', 'Members', <Team />, ['member']],
      ['/admin/roles', 'Roles', admin('roles'), TEAM],
      ['/admin/plan', 'Plan and usage', <Bars />, TEAM],
      ['/settings?usage', 'Plan and usage', <Bars />, ['solo', 'member']],
      ['/admin/billing', 'Billing', <Card />, TEAM],
      ['/settings?billing', 'Billing', <Card />, ['solo']],
      ['/admin/tokens', 'API tokens', admin('tokens'), OWN],
      ['/admin/workspaces', 'All workspaces', admin('workspaces'), TEAM],
      ['/admin/support', 'Support', admin('support'), OWN],
      ['/workspace/new', 'Create a team', <Team />, ['solo']],
      ['/settings?danger', 'Danger zone', <Warn />],
    ],
  },
  {
    label: 'Security',
    pages: [
      ['/admin/sso', 'Single sign-on', admin('sso'), TEAM],
      ['/admin/security', 'Sign-in rules', admin('security'), TEAM],
      ['/admin/policies', 'Policies', admin('policies'), OWN],
      ['/admin/compliance', 'Compliance', admin('compliance'), TEAM],
      ['/admin/audit', 'Audit log', admin('audit'), OWN],
    ],
  },
]

function open(pathname: string, search: { section?: string; open?: string }): string {
  const p = pathname.replace(/\/+$/, '')
  if (p === '/settings') return `/settings?${search.section ?? 'account'}`
  if (p === '/integrations') return `/integrations?${search.open ?? 'tools'}`
  return p.startsWith('/admin') ? tabForPath(p).to : p
}

/** Where the list was scrolled to, kept as pages change. */
let at = 0

function SettingsNav() {
  const { pathname, search } = useLocation()
  const now = open(pathname, search as { section?: string; open?: string })
  const ws = useWorkspaces().current
  const who = whoIs(ws)
  const nav = useRef<HTMLElement>(null)
  const [shown, setShown] = useState(false)
  const groups = PAGES.map((g) => ({ ...g, pages: g.pages.filter((p) => !p[3] || p[3].includes(who)) })).filter((g) => g.pages.length)
  const here = groups.flatMap((g) => g.pages).find((p) => p[0] === now)
  useEffect(() => {
    setShown(false)
    if (!nav.current) return
    nav.current.scrollTop = at
    nav.current.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  }, [now, who])
  return (
    <div className="set-side" onKeyDown={(e) => e.key === 'Escape' && setShown(false)}>
      <button type="button" className="set-now" aria-expanded={shown} onClick={() => setShown(!shown)}>
        {here?.[2]}
        {here?.[1] ?? 'All settings'}
        <Svg className="chev">
          <path d="M4 6l4 4 4-4" />
        </Svg>
      </button>
      <nav className="set-nav" ref={nav} aria-label="Settings" onScroll={(e) => (at = e.currentTarget.scrollTop)}>
        {groups.map((g) => [
          <div key={g.label} className="lab">
            {g.label}
          </div>,
          ...g.pages.map(([key, label, icon]) => {
            const [to, value] = key.split('?') as [string, string?]
            return (
              <Link
                key={key}
                to={route(to)}
                search={(!value ? {} : to === '/settings' ? { section: value } : value === 'tools' ? {} : { open: value }) as never}
                className={value === 'danger' ? 'danger' : undefined}
                aria-current={key === now ? 'page' : undefined}
                activeOptions={{ exact: true, includeSearch: true }}
                activeProps={{}}
                onClick={() => setShown(false)}
              >
                {icon}
                {label}
                {label === 'Members' && ws && <span className="ct">{ws.members}</span>}
              </Link>
            )
          }),
        ])}
      </nav>
    </div>
  )
}

/** The part of a settings page under its top bar: the list, and the page beside it. */
export function SettingsBody({ children, mainRef }: { children: ReactNode; mainRef?: Ref<HTMLDivElement> }) {
  return (
    <div className="set-body">
      <SettingsNav />
      <div className="set-main" ref={mainRef}>
        {children}
      </div>
    </div>
  )
}
