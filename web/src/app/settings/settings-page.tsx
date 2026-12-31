// The settings screen: top bar, the section list and one section at a time,
// chosen by the ?section= search param.
import { Link, Navigate } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { useSidebar } from '@/lib/sidebar'
import { Back, Bars, Bell, Card, Doc, GitHub, Key, Menu, Person, Route, Spark, Team, Warn } from './icons'
import { SECTION_NAMES, type SectionId } from './settings.data'
import s from './settings.module.css'
import { ActiveContext, cx, StoreProvider, useStore } from './store'
import { Account } from './sections/account'
import { Notifications } from './sections/notifications'
import { TeamSection } from './sections/team'
import { Providers } from './sections/providers'
import { GitHubSection } from './sections/github'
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

const NAV: ({ lab: string } | { id: SectionId; icon: ReactNode; label: string; count?: 'team' | 'keys'; danger?: boolean })[] = [
  { lab: 'You' },
  { id: 'account', icon: <Person />, label: 'Account' },
  { id: 'notifications', icon: <Bell />, label: 'Notifications' },
  { id: 'instructions', icon: <Doc />, label: 'Instructions' },
  { id: 'memory', icon: <Spark />, label: 'Memory' },
  { lab: 'Workspace' },
  { id: 'team', icon: <Team />, label: 'Team', count: 'team' },
  { id: 'providers', icon: <Route />, label: 'Model providers' },
  { id: 'github', icon: <GitHub />, label: 'GitHub' },
  { id: 'keys', icon: <Key />, label: 'API keys', count: 'keys' },
  { lab: 'Money' },
  { id: 'billing', icon: <Card />, label: 'Billing' },
  { id: 'usage', icon: <Bars />, label: 'Usage' },
  { lab: '' },
  { id: 'danger', icon: <Warn />, label: 'Danger zone', danger: true },
]

function Shell({ section }: { section: SectionId }) {
  const store = useStore()
  const sidebar = useSidebar()
  const body = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
    nav.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [section])
  // A team's money is for who runs it; the server refuses it to anyone else.
  const shown = (id: SectionId) => id !== 'billing' || !store.team || store.lead
  const counts = { team: store.team && !store.lead ? store.billed : store.members.length, keys: store.keys.length }
  if (store.current && !shown(section)) return <Navigate to="/settings" search={{ section: 'usage' }} replace />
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
            {NAV.filter((item) => 'lab' in item || shown(item.id)).map((item, i) =>
              'lab' in item ? (
                <div key={i} className={s.lab}>
                  {item.lab}
                </div>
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
                  {item.label}
                  {item.count && <span className={s.ct}>{counts[item.count]}</span>}
                </Link>
              ),
            )}
          </nav>
          <div className={s.content}>
            {/* Every section stays mounted, as in the design, so what you
                change in one is still there when you come back to it. */}
            {(Object.keys(SECTION_VIEWS) as SectionId[]).filter(shown).map((id) => {
              const View = SECTION_VIEWS[id]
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

const SECTION_VIEWS: Record<SectionId, () => ReactNode> = {
  account: Account,
  notifications: Notifications,
  instructions: Instructions,
  memory: MemorySection,
  team: TeamSection,
  providers: Providers,
  github: GitHubSection,
  keys: Keys,
  billing: Billing,
  usage: Usage,
  danger: Danger,
}
