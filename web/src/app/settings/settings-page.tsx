// The settings screen: top bar, the section list and one section at a time,
// chosen by the ?section= search param.
import { Link, Navigate } from '@tanstack/react-router'
import { useEffect, useRef, type ReactNode } from 'react'
import { route } from '@/app/org/routes'
import { useSidebar } from '@/lib/sidebar'
import { Back, Menu } from './icons'
import { SettingsBody, whoIs, type Who } from './nav'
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

/** Where a section went, for whoever opens an old link to it. */
function movedTo(section: SectionId, who: Who): { to: string; search?: object } | null {
  if (section === 'providers') return { to: '/integrations', search: { open: 'models' } }
  if (section === 'github') return { to: '/integrations', search: { open: 'github' } }
  if (section === 'team' && who !== 'member') return { to: who === 'lead' ? '/admin/members' : '/workspace/new' }
  if (section === 'usage' && who === 'lead') return { to: '/admin/plan' }
  if (section === 'billing' && who !== 'solo') return who === 'lead' ? { to: '/admin/billing' } : { to: '/settings', search: { section: 'usage' } }
  return null
}

const YOU: SectionId[] = ['account', 'notifications', 'instructions', 'memory', 'keys', 'danger']
const SHOWN: Record<Who, SectionId[]> = { solo: [...YOU, 'usage', 'billing'], member: [...YOU, 'team', 'usage'], lead: YOU }

function Shell({ section }: { section: SectionId }) {
  const store = useStore()
  const sidebar = useSidebar()
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [section])
  const who = whoIs(store.current)
  const moved = store.current ? movedTo(section, who) : null
  if (moved) return <Navigate to={route(moved.to)} search={(moved.search ?? {}) as never} replace />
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
      <SettingsBody>
        <div className={s.sbody} ref={body}>
          <div className={s.layout}>
            {/* Every section stays mounted, as in the design, so what you
                change in one is still there when you come back to it. */}
            {SHOWN[who].map((id) => {
              const View = SECTION_VIEWS[id]!
              return (
                <ActiveContext.Provider key={id} value={id === section}>
                  <View />
                </ActiveContext.Provider>
              )
            })}
          </div>
        </div>
      </SettingsBody>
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
