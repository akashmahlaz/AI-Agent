// The admin console's Members page (design: members.html): the seat strip,
// then four tabs (People, Groups, Pending invites, Roles), the member drawer,
// bulk actions, and the invite dialog that shows what each seat will cost.
// Four preview states: Filled, Loading, Just you and Error. Sample data until
// the server has workspaces; nothing is sent anywhere.
import { useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PreviewBar, usePreview } from '@/app/ui-kit/preview'
import { useToast } from '@/app/ui-kit/toast'
import { cx } from '@/app/ui-kit/cx'
import './members.css'
import { GROUPS, INVITES, MEMBERS, PRICE, WORKSPACE, money, type OrgRole } from '@/app/org/data'
import { NAME } from '@/lib/brand'
import { AdminTop } from '../shell'
import { ROLES, ROLE_ORDER, STATUS_LABEL, aRole, first, groupNames, names, type PGroup, type PInvite, type Person, type StatusFilter } from './members.data'
import { Download, Folder, Pause, Plus, Shield, Trash, Warn, X } from './icons'
import { FilterChips, MembersTable, Tools, type FilterKey, type FilterOption, type Filters, type Sort, type SortKey } from './people'
import { MemberDrawer } from './member-drawer'
import { GroupDialog, GroupsPanel } from './groups'
import { InvitesPanel, type InviteAction } from './invites'
import { RolesMatrix } from './roles-matrix'
import { InviteDialog, type InviteResult } from './invite-dialog'
import { BulkGroupDialog, ConfirmDialog, RoleDialog, type Confirm } from './role-dialog'

const STATES = [
  ['filled', 'Filled'],
  ['loading', 'Loading'],
  ['empty', 'Just you'],
  ['error', 'Error'],
] as const
type View = (typeof STATES)[number][0]

const TABS = ['people', 'groups', 'invites', 'roles'] as const
type Tab = (typeof TABS)[number]

// The starting data; every state starts from a fresh copy.
const SNAP: Person[] = MEMBERS.map((m) => ({ ...m, groups: [...m.groups] }))
const INV_SNAP: PInvite[] = INVITES.map((i) => ({ ...i, groups: [...i.groups] }))
const GROUPS0: PGroup[] = GROUPS.map((g) => ({ ...g, repos: [...g.repos] }))
const NO_FILTERS: Filters = { q: '', group: [], role: [], status: [] }

type DialogState =
  | { k: 'invite'; pre: string[] }
  | { k: 'role'; ids: number[] }
  | { k: 'group'; ids: number[] }
  | { k: 'edit'; id: string | null }
  | { k: 'confirm'; c: Confirm }

export function MembersPage() {
  const router = useRouter()
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const [state, setState] = usePreview(STATES)
  const [view, setView] = useState<View>(state === 'filled' ? 'loading' : state)
  const loaded = useRef(false)
  const [members, setMembers] = useState<Person[]>(SNAP)
  const [invites, setInvites] = useState<PInvite[]>(INV_SNAP)
  const [groups, setGroups] = useState<PGroup[]>(GROUPS0)
  const gm = useMemo(() => Object.fromEntries(groups.map((g) => [g.id, g])), [groups])
  const [tab, setTab] = useState<Tab>('people')
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [openDD, setOpenDD] = useState<FilterKey | null>(null)
  const [sort, setSort] = useState<Sort>({ k: 'n', dir: 1 })
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [drawerId, setDrawerId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [busy, setBusy] = useState<'export' | 'resend' | 'retry' | null>(null)
  const [gone, setGone] = useState<number | null>(null)
  const [toastNode, toast] = useToast()
  const searchRef = useRef<HTMLInputElement>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), [])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  const showTab = useCallback(
    (p: Tab) => {
      setTab(p)
      void router.navigate({ to: '.', search: true, hash: p, replace: true, resetScroll: false })
    },
    [router],
  )

  // The first time Filled opens, the design shows the loading rows for a
  // moment, then opens the tab named in the address and the invite dialog
  // when ?invite is set (the overview's "Invite people" link).
  useEffect(() => {
    if (state === 'filled' && !loaded.current) {
      setView('loading')
      const t = setTimeout(() => {
        loaded.current = true
        setView('filled')
        const { hash, search: s } = router.state.location
        if ((TABS as readonly string[]).includes(hash) && hash !== 'people') setTab(hash as Tab)
        if ((s as Record<string, unknown>).invite) setDialog({ k: 'invite', pre: [] })
      }, 650)
      return () => clearTimeout(t)
    }
    setView(state)
  }, [state, router])

  // Each state starts over from the sample data, as the design's setState does.
  useEffect(() => {
    setDrawerId(null)
    setSelected(new Set())
    setBusy(null)
    setMembers(view === 'empty' ? SNAP.slice(0, 1) : SNAP)
    setInvites(view === 'empty' ? [] : INV_SNAP.map((i) => ({ ...i })))
  }, [view])

  // Close the filter menus on any click outside them.
  useEffect(() => {
    if (!openDD) return
    const close = () => setOpenDD(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [openDD])

  // "/" jumps to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = document.activeElement?.tagName ?? ''
      if (e.key === '/' && !/INPUT|TEXTAREA/.test(t) && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        showTab('people')
        setTimeout(() => searchRef.current?.focus(), 0)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [showTab])

  // ---------- derived
  const pending = invites.filter((i) => i.st === 'pending').length
  const suspended = members.filter((m) => m.status === 'suspended').length
  const q = filters.q.trim().toLowerCase()
  const shown = useMemo(() => {
    const match = (m: Person) => {
      if (q && !(m.n.toLowerCase().includes(q) || m.e.includes(q))) return false
      if (filters.group.length && !m.groups.some((g) => filters.group.includes(g))) return false
      if (filters.role.length && !filters.role.includes(m.role)) return false
      if (filters.status.length && !filters.status.some((s) => (s === 'github' ? m.signin === 'github' : m.status === s))) return false
      return true
    }
    const cmp = (a: Person, b: Person) => {
      const v = sort.k === 'role' ? ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.n.localeCompare(b.n) : sort.k === 'last' ? a.last - b.last : sort.k === 'hrs' ? a.hrs - b.hrs : a.n.localeCompare(b.n)
      return v * sort.dir
    }
    return members.filter(match).sort(cmp)
  }, [members, filters, q, sort])
  const filtered = shown.length !== members.length
  const menus: Record<FilterKey, FilterOption[]> = {
    group: groups.map((g) => ({ v: g.id, l: g.n, c: members.filter((m) => m.groups.includes(g.id)).length, col: g.c })),
    role: ROLES.map((r) => ({ v: r, l: r, c: members.filter((m) => m.role === r).length })),
    status: (['active', 'new', 'suspended', 'github'] as StatusFilter[]).map((s) => ({
      v: s,
      l: STATUS_LABEL[s],
      c: s === 'github' ? members.filter((m) => m.signin === 'github').length : members.filter((m) => m.status === s).length,
    })),
  }
  const chips = [
    ...filters.group.map((v) => ({ k: 'group' as const, v, l: gm[v]?.n ?? v })),
    ...filters.role.map((v) => ({ k: 'role' as const, v, l: v })),
    ...filters.status.map((v) => ({ k: 'status' as const, v, l: STATUS_LABEL[v] })),
  ]
  const byId = (ids: number[]) => members.filter((m) => ids.includes(m.id))

  // ---------- changes
  /** Change some people, with an Undo that puts back what they had. */
  const patch = (ids: number[], fn: (m: Person) => Person) => setMembers((ms) => ms.map((m) => (ids.includes(m.id) ? fn(m) : m)))
  const restore = (before: Person[]) => setMembers((ms) => ms.map((m) => before.find((b) => b.id === m.id) ?? m))

  const onSort = (k: SortKey) => setSort((s) => (s.k === k ? { k, dir: s.dir === 1 ? -1 : 1 } : { k, dir: k === 'hrs' ? -1 : 1 }))
  const onPick = (id: number, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  const onPickAll = (on: boolean) =>
    setSelected((s) => {
      const n = new Set(s)
      shown.filter((m) => m.role !== 'Owner').forEach((m) => (on ? n.add(m.id) : n.delete(m.id)))
      return n
    })
  const clearFilters = () => setFilters(NO_FILTERS)

  const bulk = (a: 'role' | 'group' | 'suspend' | 'remove' | 'clear') => {
    const ids = [...selected]
    const ms = byId(ids)
    if (a === 'clear') return setSelected(new Set())
    if (a === 'role') return setDialog({ k: 'role', ids })
    if (a === 'group') return setDialog({ k: 'group', ids })
    if (a === 'suspend')
      return setDialog({
        k: 'confirm',
        c: {
          title: `Suspend ${names(ms)}?`,
          text: 'They can\u2019t sign in or start tasks. Their running tasks pause and their pull requests stay open. Seats keep billing until you remove them.',
          ok: 'Suspend',
          run: () => {
            patch(ids, (m) => ({ ...m, status: 'suspended' }))
            setSelected(new Set())
            toast(`Suspended ${names(ms)}`, () => restore(ms))
          },
        },
      })
    setDialog({
      k: 'confirm',
      c: {
        title: `Remove ${names(ms)} from ${WORKSPACE.name}?`,
        text: `Their seats free up on the next invoice, saving ${money(ms.length * PRICE)} a month. Their tasks and pull requests stay with their groups.`,
        body:
          ms.length > 1 ? (
            <div className="warnbox">
              <Warn style={{ marginTop: 1 }} />
              <span>Okta still assigns {ms.length > 2 ? 'some of them' : 'them'} to this app. Unassign them in Okta too, or SCIM adds them back on the next sync.</span>
            </div>
          ) : undefined,
        ok: 'Remove',
        run: () => {
          const keep = members
          setMembers((cur) => cur.filter((m) => !ids.includes(m.id)))
          setSelected(new Set())
          toast(`Removed ${names(ms)}`, () => setMembers(keep))
        },
      },
    })
  }

  const saveRole = (ids: number[], to: OrgRole) => {
    const ms = byId(ids)
    patch(ids, (m) => ({ ...m, role: to }))
    setSelected(new Set())
    toast(ms.length === 1 ? first(ms[0]!) + ' is now ' + aRole(to) : ms.length + ' people are now ' + to.toLowerCase() + 's', () => restore(ms))
  }
  const addToGroup = (ids: number[], g: string) => {
    const ms = byId(ids)
    patch(ids, (m) => (m.groups.includes(g) ? m : { ...m, groups: [...m.groups, g] }))
    setSelected(new Set())
    toast('Added ' + names(ms) + ' to ' + gm[g]!.n, () => restore(ms))
  }

  // drawer
  const drawerM = members.find((m) => m.id === drawerId) ?? null
  const pos = { i: drawerM ? shown.findIndex((m) => m.id === drawerM.id) : -1, n: shown.length }
  const step = (d: 1 | -1) => {
    const next = shown[pos.i + d]
    if (next) setDrawerId(next.id)
  }
  const toggleGroup = (m: Person, g: string) => {
    if (m.groups.includes(g)) {
      if (m.groups.length === 1) return toast('Everyone needs at least one group')
      patch([m.id], (x) => ({ ...x, groups: x.groups.filter((y) => y !== g) }))
      toast(first(m) + ' left ' + gm[g]!.n, () => patch([m.id], (x) => ({ ...x, groups: [...x.groups, g] })))
    } else {
      patch([m.id], (x) => ({ ...x, groups: [...x.groups, g] }))
      toast(first(m) + ' joined ' + gm[g]!.n + '. Their agents can open ' + gm[g]!.repos.join(' and '))
    }
  }
  const suspendOne = (m: Person) => {
    const was = m.status
    const to = was === 'suspended' ? 'active' : 'suspended'
    patch([m.id], (x) => ({ ...x, status: to }))
    toast(to === 'suspended' ? first(m) + ' is suspended. Running tasks paused.' : first(m) + ' can sign in again', () => patch([m.id], (x) => ({ ...x, status: was })))
  }
  const removeOne = (m: Person) =>
    setDialog({
      k: 'confirm',
      c: {
        title: `Remove ${m.n}?`,
        text: `Their seat frees up on the next invoice (${money(PRICE)} a month). Their tasks and pull requests stay with ${groupNames(m.groups, gm)}.`,
        ok: 'Remove',
        run: () => {
          const keep = members
          setDrawerId(null)
          setMembers((cur) => cur.filter((x) => x.id !== m.id))
          toast('Removed ' + m.n, () => setMembers(keep))
        },
      },
    })

  // groups
  const saveGroup = (id: string | null, v: { n: string; lead: string; repos: string[] }) => {
    if (id) {
      setGroups((gs) => gs.map((g) => (g.id === id ? { ...g, n: v.n, lead: v.lead, repos: v.repos } : g)))
      toast(v.n + ' saved')
    } else {
      const nid = v.n.toLowerCase().replace(/\W+/g, '-')
      setGroups((gs) => [...gs, { id: nid, n: v.n, c: '#9aa0ad', lead: v.lead || 'Akashdeep', repos: v.repos, d: 'New group' }])
      toast(v.n + ' created. Add people from their profiles.')
    }
  }

  // invites
  const onInvite = (k: number, a: InviteAction) => {
    const inv = invites[k]!
    const fresh = (i: PInvite, e = i.e): PInvite => ({ ...i, e, st: 'pending', exp: 'Expires in 7 days', sent: 'just now' })
    if (a === 'copy') {
      navigator.clipboard?.writeText(`https://${NAME}.example/invite/${(k + 1) * 7919}`).catch(() => {})
      toast('Invite link copied. It works once, for ' + inv.e)
    }
    if (a === 'resend') {
      setInvites((is) => is.map((i, j) => (j === k ? fresh(i) : i)))
      toast('Sent again to ' + inv.e)
    }
    if (a === 'fix') {
      const e = inv.e.replace('exmaple', 'example')
      setInvites((is) => is.map((i, j) => (j === k ? fresh(i, e) : i)))
      toast('Fixed the address and sent it to ' + e)
    }
    if (a === 'revoke') {
      setGone(k)
      later(() => {
        setGone(null)
        setInvites((is) => is.filter((_, j) => j !== k))
        toast('Revoked. The link no longer works.', () => setInvites((is) => [...is.slice(0, k), inv, ...is.slice(k)]))
      }, 250)
    }
  }
  const resendAll = () => {
    setBusy('resend')
    later(() => {
      setBusy(null)
      toast(`Resent ${pending} invites`)
    }, 800)
  }
  const sendInvites = (r: InviteResult) => {
    setInvites((is) => [
      ...r.fresh.map((e): PInvite => ({ e, role: r.role, groups: r.groups, by: 'Akashdeep', sent: 'just now', st: 'pending', exp: 'Expires in 7 days', ext: !e.endsWith('@' + WORKSPACE.domain) })),
      ...is.map((i) => (r.again.includes(i.e) ? { ...i, sent: 'just now', exp: 'Expires in 7 days' } : i)),
    ])
    showTab('invites')
    const n = r.fresh.length + r.again.length
    toast(`Sent ${n} invite${n === 1 ? '' : 's'}. Seats bill as people accept.`)
  }

  const exportCsv = () => {
    setBusy('export')
    later(() => {
      setBusy(null)
      toast(`kirana-labs-members.csv · ${members.length} rows, with roles, groups and hours`)
    }, 900)
  }
  const retry = () => {
    setBusy('retry')
    later(() => setState('filled'), 800)
  }

  const tabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const i = TABS.indexOf(tab)
    const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length]!
    showTab(n)
    ;(e.currentTarget.querySelector(`[data-p=${n}]`) as HTMLElement | null)?.focus()
  }

  const tabLabel: Record<Tab, [string, number | null]> = { people: ['People', members.length], groups: ['Groups', 6], invites: ['Pending invites', invites.length], roles: ['Roles', null] }
  const dlgIds = dialog && (dialog.k === 'role' || dialog.k === 'group') ? byId(dialog.ids) : []
  const editing = dialog?.k === 'edit' && dialog.id ? (gm[dialog.id] ?? null) : null

  return (
    <div className="wrap pg-members">
      <AdminTop>
        <button type="button" className="btn pri" onClick={() => setDialog({ k: 'invite', pre: [] })}>
          <Plus />
          Invite people
        </button>
      </AdminTop>
      <div className="phead">
        <div className="tx">
          <h1>Members</h1>
          <p>Roles decide what someone can change. Groups decide which repositories their agents can open. Everyone signs in through Okta.</p>
        </div>
        <div className="acts">
          <button type="button" className="btn" disabled={busy === 'export'} onClick={exportCsv}>
            {busy === 'export' ? (
              <>
                <span className="spin" />
                Preparing
              </>
            ) : (
              <>
                <Download />
                Export CSV
              </>
            )}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="seats">
          <div className="big">
            <b>
              {members.length} <em>{members.length === 1 ? 'seat' : 'seats'}</em>
            </b>
            <small>{`${members.length - suspended} active · ${suspended} suspended`}</small>
          </div>
          <div className="sdots" aria-hidden>
            {members.map((m) => (
              <i key={m.id} className={m.status === 'suspended' ? 'sus' : ''} />
            ))}
            {Array.from({ length: pending }, (_, i) => (
              <i key={'p' + i} className="pend" />
            ))}
          </div>
          <div className="bill">
            <b>{`${money(members.length * PRICE)} a month`}</b>
            <small>{pending ? `${pending} invite${pending > 1 ? 's' : ''} pending · billed once they accept` : 'No invites pending'}</small>
          </div>
        </div>
        <div className="skey" aria-hidden>
          <span>
            <i />
            Member seat
          </span>
          <span>
            <i className="sus" />
            Suspended, still billed until removed
          </span>
          <span>
            <i className="pend" />
            Invited, not billed yet
          </span>
        </div>
      </div>

      <div className="ptabs" role="tablist" aria-label="Members sections" onKeyDown={tabKey}>
        {TABS.map((p) => (
          <button key={p} type="button" role="tab" data-p={p} id={'t-' + p} aria-selected={tab === p} aria-controls={'p-' + p} tabIndex={tab === p ? 0 : -1} onClick={() => showTab(p)}>
            {tabLabel[p][0]} {tabLabel[p][1] != null && <span className="ct">{tabLabel[p][1]}</span>}
          </button>
        ))}
      </div>

      <section id="p-people" role="tabpanel" aria-labelledby="t-people" className={cx(tab !== 'people' && 'hidden')}>
        {view !== 'error' && (
          <Tools
            q={filters.q}
            onQuery={(v) => setFilters((f) => ({ ...f, q: v }))}
            searchRef={searchRef}
            menus={menus}
            open={openDD}
            onOpen={setOpenDD}
            filters={filters}
            onToggle={(k, v, on) => setFilters((f) => ({ ...f, [k]: on ? [...(f[k] as string[]), v] : (f[k] as string[]).filter((x) => x !== v) }))}
            onClear={(k) => setFilters((f) => ({ ...f, [k]: [] }))}
            count={view === 'loading' ? 'Loading' : filtered ? `Showing ${shown.length} of ${members.length}` : `${members.length} ${members.length === 1 ? 'person' : 'people'}`}
          />
        )}
        <FilterChips chips={chips} onRemove={(k, v) => setFilters((f) => ({ ...f, [k]: (f[k] as string[]).filter((x) => x !== v) }))} onClearAll={() => setFilters((f) => ({ ...NO_FILTERS, q: f.q }))} />
        <MembersTable
          view={view}
          rows={shown}
          gm={gm}
          sort={sort}
          onSort={onSort}
          selected={selected}
          onPick={onPick}
          onPickAll={onPickAll}
          onOpen={setDrawerId}
          filtered={filtered}
          q={q}
          onClearFilters={clearFilters}
          onInvite={(pre) => setDialog({ k: 'invite', pre })}
          onRetry={retry}
          retrying={busy === 'retry'}
        />
      </section>

      <section id="p-groups" role="tabpanel" aria-labelledby="t-groups" className={cx(tab !== 'groups' && 'hidden')}>
        <GroupsPanel view={view} groups={groups} members={members} onEdit={(id) => setDialog({ k: 'edit', id })} />
      </section>

      <section id="p-invites" role="tabpanel" aria-labelledby="t-invites" className={cx(tab !== 'invites' && 'hidden')}>
        <InvitesPanel view={view} invites={invites} gm={gm} gone={gone} resending={busy === 'resend'} onAction={onInvite} onResendAll={resendAll} />
      </section>

      <section id="p-roles" role="tabpanel" aria-labelledby="t-roles" className={cx(tab !== 'roles' && 'hidden')}>
        <RolesMatrix members={members} />
      </section>

      <div className={cx('bulk', selected.size > 0 && 'on')} role="toolbar" aria-label="Bulk actions">
        <span className="cnt">{selected.size} selected</span>
        <button type="button" onClick={() => bulk('role')}>
          <Shield />
          <span className="lbl">Change role</span>
        </button>
        <button type="button" onClick={() => bulk('group')}>
          <Folder />
          <span className="lbl">Add to group</span>
        </button>
        <button type="button" onClick={() => bulk('suspend')}>
          <Pause />
          <span className="lbl">Suspend</span>
        </button>
        <button type="button" className="redt" onClick={() => bulk('remove')}>
          <Trash />
          <span className="lbl">Remove</span>
        </button>
        <span className="sep" />
        <button type="button" aria-label="Clear selection" onClick={() => bulk('clear')}>
          <X s={14} w={1.7} />
        </button>
      </div>

      <MemberDrawer
        m={drawerM}
        pos={pos}
        groups={groups}
        onClose={() => setDrawerId(null)}
        onStep={step}
        onRole={(m) => setDialog({ k: 'role', ids: [m.id] })}
        onToggleGroup={toggleGroup}
        onNudge={(m) => toast('Sent ' + first(m) + ' a link to sign in with Okta')}
        onSignOut={(m) => toast(first(m) + ' is signed out on every device')}
        onTransfer={() => toast('Pick an admin in their profile, then confirm by email')}
        onSuspend={suspendOne}
        onRemove={removeOne}
      />

      {dialog?.k === 'invite' && <InviteDialog pre={dialog.pre} members={members} invites={invites} groups={groups} onClose={() => setDialog(null)} onSend={sendInvites} />}
      {dialog?.k === 'role' && <RoleDialog targets={dlgIds} gm={gm} onClose={() => setDialog(null)} onSave={(to) => saveRole(dialog.ids, to)} />}
      {dialog?.k === 'group' && <BulkGroupDialog targets={dlgIds} groups={groups} onClose={() => setDialog(null)} onSave={(g) => addToGroup(dialog.ids, g)} />}
      {dialog?.k === 'edit' && <GroupDialog group={editing} groups={groups} members={members} onClose={() => setDialog(null)} onSave={(v) => saveGroup(dialog.id, v)} />}
      {dialog?.k === 'confirm' && <ConfirmDialog c={dialog.c} onClose={() => setDialog(null)} />}

      <PreviewBar states={STATES} value={state} onChange={setState} />
      {toastNode}
    </div>
  )
}
