// The settings screen: top bar, the section list and one section at a time,
// chosen by the ?section= search param.
import { Link, Navigate } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { route } from '@/app/org/routes'
import { useSidebar } from '@/lib/sidebar'
import { Back, Bars, Bell, Card, Doc, Key, Menu, Person, Route, Shield, Spark, Team, Warn } from './icons'
import { SECTION_NAMES, type SectionId } from './settings.data'
import s from './settings.module.css'
import { ActiveContext, cx, StoreProvider, useStore } from './store'
import { Account } from './sections/account'
import { Notifications } from './sections/notifications'
import { TeamSection } from './sections/team'
import { Keys } from './sections/keys'
import { Billing } from './sections/billing'
import { Usage } from './sections/usage'
import { Danger } from './sections/danger'
import { Instructions, MemorySection } from './sections/instructions'

export function SettingsPage({ section }: { section: SectionId }) {
  return (
    <div className={s.root}>
      <StoreProvider>
        <Shell section={section} />
      </StoreProvider>
    </div>
  )
}

type Item = { lab: string } | { id: SectionId; icon: ReactNode; count?: 'team' | 'keys'; danger?: boolean } | { to: string; icon: ReactNode; label: string }

const YOU: Item[] = [
  { lab: 'You' },
  { id: 'account', icon: <Person /> },
  { id: 'notifications', icon: <Bell /> },
  { id: 'instructions', icon: <Doc /> },
  { id: 'memory', icon: <Spark /> },
  { id: 'keys', icon: <Key />, count: 'keys' },
  { lab: 'Workspace' },
  { to: '/integrations', icon: <Route />, label: 'Connections' },
]
const DANGER: Item = { id: 'danger', icon: <Warn />, danger: true }

/** Each thing has one place: a team's people, money and rules are in the admin console. */
const NAV: Record<'solo' | 'member' | 'lead', Item[]> = {
  solo: [...YOU, { id: 'usage', icon: <Bars /> }, { id: 'billing', icon: <Card /> }, { to: '/workspace/new', icon: <Team />, label: 'Create a team' }, DANGER],
  member: [...YOU, { id: 'team', icon: <Team />, count: 'team' }, { id: 'usage', icon: <Bars /> }, DANGER],
  lead: [...YOU, { to: '/admin', icon: <Shield />, label: 'Admin console' }, DANGER],
}

/** Where a section went, for whoever opens an old link to it. */
function movedTo(section: SectionId, who: keyof typeof NAV): { to: string; search?: object } | null {
  if (section === 'providers') return { to: '/integrations', search: { open: 'models' } }
  if (section === 'github') return { to: '/integrations', search: { open: 'github' } }
  if (section === 'team' && who !== 'member') return { to: who === 'lead' ? '/admin/members' : '/workspace/new' }
  if (section === 'usage' && who === 'lead') return { to: '/admin/plan' }
  if (section === 'billing' && who !== 'solo') return who === 'lead' ? { to: '/admin/billing' } : { to: '/settings', search: { section: 'usage' } }
  return null
}

function Shell({ section }: { section: SectionId }) {
  const store = useStore()
  const sidebar = useSidebar()
  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
    nav.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [section])
  const who = store.team ? (store.lead ? 'lead' : 'member') : 'solo'
  const moved = store.current ? movedTo(section, who) : null
  if (moved) return <Navigate to={route(moved.to)} search={(moved.search ?? {}) as never} replace />
  const counts = { team: store.billed, keys: store.keys.length }
  return (
    <>
      <div className={s.top}>
        <button type="button" className={cx(s.iconbtn, s.menu)} aria-label="Open sidebar" onClick={sidebar.show}>
          <Menu />
        </button>
        <Link className={s.iconbtn} to="/chat" aria-label="Back to tasks">
          <Back />
        </Link>
        <div className={s.title}>
          <b>Settings</b>
          <small>
            {store.current?.name ?? store.workspace} · <span>{SECTION_NAMES[section]}</span>
          </small>
        </div>
      </div>
      <div className={s.sbody} ref={body}>
        <div className={s.layout}>
          <nav className={s.snav} ref={nav} aria-label="Settings sections">
            {NAV[who].map((item, i) =>
              'lab' in item ? (
                <div key={i} className={s.lab}>
                  {item.lab}
                </div>
              ) : 'to' in item ? (
                <Link key={item.to} to={route(item.to)} activeProps={{}}>
                  {item.icon}
                  {item.label}
                  <span className={s.ct} aria-hidden>
                    ↗
                  </span>
                </Link>
              ) : (
                <Link
                  key={item.id}
                  to="/settings"
                  search={{ section: item.id }}
                  className={item.danger ? s.danger : undefined}
                  aria-current={section === item.id ? 'page' : undefined}
                  activeProps={{}}
                >
                  {item.icon}
                  {SECTION_NAMES[item.id]}
                  {item.count && <span className={s.ct}>{counts[item.count]}</span>}
                </Link>
              ),
            )}
          </nav>
          <div className={s.content}>
            {/* Every section stays mounted, as in the design, so what you
                change in one is still there when you come back to it. */}
            {NAV[who].map((item) => {
              if (!('id' in item)) return null
              const { id } = item
              const View = SECTION_VIEWS[id]
              if (!View) return null
              return (
                <ActiveContext.Provider key={id} value={id === section}>
                  <View />
                </ActiveContext.Provider>
              )
            })}
          </div>
        </div>
      </div>
    </>
  )
}

const SECTION_VIEWS: Partial<Record<SectionId, () => ReactNode>> = {
  account: Account,
  notifications: Notifications,
  instructions: Instructions,
  memory: MemorySection,
  team: TeamSection,
  keys: Keys,
  billing: Billing,
  usage: Usage,
  danger: Danger,
}
