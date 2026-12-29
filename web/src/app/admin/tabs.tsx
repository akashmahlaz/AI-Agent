// The admin console's pages, in six groups: the top bar shows the groups, and
// the row under it the pages of the open one.
import type { ReactNode } from 'react'

export type AdminTabId =
  | 'org' | 'workspaces' | 'members' | 'roles' | 'sso' | 'security' | 'tokens'
  | 'policies' | 'providers' | 'runners' | 'compliance' | 'audit' | 'billing' | 'plan' | 'support'

export type AdminGroupId = 'overview' | 'people' | 'connections' | 'security' | 'runners' | 'billing'

export interface AdminTab {
  id: AdminTabId
  group: AdminGroupId
  /** The route: /admin, /admin/members… */
  to: string
  label: string
  /** A small count after the label (Members 48). */
  count?: number
  icon: ReactNode
}

export const ADMIN_TABS: AdminTab[] = [
  { id: 'org', group: 'overview', to: '/admin', label: 'Overview', icon: <><rect x="2" y="2" width="5" height="5" rx="1.4" /><rect x="9" y="2" width="5" height="5" rx="1.4" /><rect x="2" y="9" width="5" height="5" rx="1.4" /><rect x="9" y="9" width="5" height="5" rx="1.4" /></> },
  { id: 'workspaces', group: 'overview', to: '/admin/workspaces', label: 'Workspaces', icon: <><rect x="1.8" y="5" width="5" height="8.5" rx="1.2" /><rect x="9.2" y="2.5" width="5" height="11" rx="1.2" /><path d="M6.8 9h2.4" /></> },
  { id: 'members', group: 'people', to: '/admin/members', label: 'Members', count: 0, icon: <><circle cx="5.5" cy="6" r="2.2" /><circle cx="11" cy="6.5" r="1.8" /><path d="M1.8 13c.5-2.2 2-3.2 3.7-3.2S8.7 10.8 9.2 13M9.6 9.8c1.9-.4 3.9.4 4.6 3.2" /></> },
  { id: 'roles', group: 'people', to: '/admin/roles', label: 'Roles', icon: <><circle cx="8" cy="5" r="2.4" /><path d="M3.5 13.5c.6-2.6 2.4-3.9 4.5-3.9s3.9 1.3 4.5 3.9" /><path d="M12.2 2.8l.6 1.2 1.3.2-.95.9.2 1.3-1.15-.6-1.15.6.2-1.3-.95-.9 1.3-.2z" strokeWidth="1.1" /></> },
  { id: 'sso', group: 'security', to: '/admin/sso', label: 'Single sign-on', icon: <><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></> },
  { id: 'security', group: 'security', to: '/admin/security', label: 'Sign-in rules', icon: <path d="M4.5 6.5a3.5 3.5 0 017 0v1.2M8 6.5v3.2c0 1.6-.6 2.9-1.6 3.8M10.9 9.5c-.1 1.6-.6 3-1.4 4M5 9.2c0 1.5-.4 2.5-1.1 3.3" /> },
  { id: 'policies', group: 'security', to: '/admin/policies', label: 'Policies', icon: <path d="M8 1.8l5 2v4c0 3.2-2.2 5.4-5 6.4-2.8-1-5-3.2-5-6.4v-4z" /> },
  { id: 'providers', group: 'connections', to: '/admin/providers', label: 'Company model keys', icon: <><circle cx="5.5" cy="10.5" r="3" /><path d="M7.7 8.3L13.5 2.5M11 5l2 2M12.5 3.5l1.5 1.5" /></> },
  { id: 'tokens', group: 'connections', to: '/admin/tokens', label: 'API tokens', icon: <><circle cx="5.5" cy="8" r="3" /><path d="M8.5 8h6M12.5 8v2.5M14.5 8v1.8" /></> },
  { id: 'runners', group: 'runners', to: '/admin/runners', label: 'Runners', icon: <><rect x="2" y="2.5" width="12" height="4.5" rx="1.4" /><rect x="2" y="9" width="12" height="4.5" rx="1.4" /><path d="M4.8 4.75h.01M4.8 11.25h.01" /></> },
  { id: 'compliance', group: 'security', to: '/admin/compliance', label: 'Compliance', icon: <><path d="M3 2.5h10v11H3z" /><path d="M5.5 6l1.2 1.2L9 5M5.5 10h5" /></> },
  { id: 'audit', group: 'security', to: '/admin/audit', label: 'Audit log', icon: <><path d="M4 2.5h6l2.5 2.5v8.5H4z" /><path d="M6 7h4.5M6 9.5h4.5M6 12h2.5" /></> },
  { id: 'billing', group: 'billing', to: '/admin/billing', label: 'Budgets and invoices', icon: <><rect x="1.8" y="3.5" width="12.4" height="9" rx="2" /><path d="M1.8 6.5h12.4M4.5 10h2.5" /></> },
  { id: 'plan', group: 'billing', to: '/admin/plan', label: 'Plan and usage', icon: <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" /> },
  { id: 'support', group: 'overview', to: '/admin/support', label: 'Support', icon: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="2.5" /><path d="M3.8 3.8l2.4 2.4M9.8 9.8l2.4 2.4M12.2 3.8L9.8 6.2M6.2 9.8l-2.4 2.4" /></> },
]

/** The groups, each with the page whose icon stands for it. */
export const ADMIN_GROUPS: { id: AdminGroupId; label: string; icon: AdminTabId }[] = [
  { id: 'overview', label: 'Overview', icon: 'org' },
  { id: 'people', label: 'People', icon: 'members' },
  { id: 'connections', label: 'Connections', icon: 'providers' },
  { id: 'security', label: 'Security', icon: 'policies' },
  { id: 'runners', label: 'Runners', icon: 'runners' },
  { id: 'billing', label: 'Billing', icon: 'billing' },
]
export const tabsOf = (g: AdminGroupId) => ADMIN_TABS.filter((t) => t.group === g)

/** The tab a path belongs to: /admin/members/x → members, /admin → org. */
export function tabForPath(pathname: string): AdminTab {
  const p = pathname.replace(/\/+$/, '') || '/'
  return ADMIN_TABS.slice(1).find((t) => p === t.to || p.startsWith(t.to + '/')) ?? ADMIN_TABS[0]!
}
