# Shared foundation for the team and admin pages

Everything here is shared by the pages ported from the team and enterprise
designs. Reuse it; don't copy it into your page. If something is missing or
wrong, fix it here so every page gets it.

## 1. Wrap your page in `.kit`

`ui-kit/kit.css` is the designs' common CSS (`shell.css`), scoped under
`.kit`, with exact values and light/dark tokens (`--bg --card --ink --soft
--faint --line --line2 --hover --sel --chip --code --add --addbg --del
--delbg --blue --bluebg --merged --warn --warnbg --series --grid --glow`).

- Admin pages are already inside `.kit` (the admin shell's root is
  `<div class="kit kpage adm">`). Render your page as `<div className="wrap pg-yourpage">…</div>`.
- Other in-app pages (board, inbox, repos…): make your page root
  `<div className="kit kpage pg-yourpage">` and import `'@/app/ui-kit/kit.css'`
  (any ui-kit import loads it). `.kpage` fills the app's main column like the
  design's `.main` (flex column, `container-type: inline-size`, so the
  design's `@container` rules work); put your `.top` and `.sbody` in it.
- Classes you get for free inside `.kit`: `.wrap .phead(.tx .acts) .blk .card
  .row .rl .rc .cfoot .top .title .shield .sbody .iconbtn .btn(.pri .red
  .redfill .sm .ghost) .inp .sel .fld(.hint .err .lb) .seg .sw .tag(.ok .warn
  .red .blue) .fchip .tbl(.num) .who .av(.g2–.g6 .sm .lg) .stack .sk .radios
  .radio .empty .errbox .warnbox .okbox .muted .mt .mono .spin .dotg .ck .no
  .hidden .sealed .p1–.p4 .kit-ag .kit-team`, `<dialog>` with `.dh .db .df
  .lft` (and `.wide`), `.drawer .kscrim`, `.toast`, `.pv`.
- Your page CSS goes in a file next to your component, every selector under
  your root class (`.pg-members .seats {…}`), keyframes prefixed with your page
  name. To change a kit value for your page only, scope it as
  `.kit.pg-yourpage .btn {…}` (or `.pg-yourpage .btn` when your CSS is
  imported after the kit, which it is when your component imports ui-kit first).

### Three traps (each one cost time on the overview)

1. **Tailwind utilities.** Tailwind scans every source file, so a design class
   that is also a Tailwind utility gets the utility's CSS too: `ring`,
   `shadow`, `border`, `rounded`, `truncate`, `flex`, `grid`, `block`,
   `inline`, `contents`, `table`, `hidden`, `container`, `static`, `fixed`,
   `absolute`, `relative`, `sticky`, `transition`, `transform`, `filter`,
   `blur`, `grow`, `shrink`, `collapse`, `italic`, `underline`, `uppercase`…
   Rename those classes (the overview renamed `.ring` to `.allring`).
2. **Preflight.** Unlike the bare design files, every element starts with
   margin 0, padding 0 and no border. kit.css puts back what the designs rely
   on (`small` at "smaller", inline SVGs, the browser's placeholder colour);
   anything else (a list's padding, a checkbox's margin) write out in your CSS.
3. **Fixed elements.** A page root with `container-type` becomes the
   containing block of `position: fixed` children, so a fixed toast or
   tooltip inside it lands in the wrong place. Put fixed things in
   `<KitLayer>` (they go to the end of `<body>`, still inside `.kit`).
   The toast, the preview bar and the overlay drawer already do.

The main window's own CSS (`components/chat.css`) stops at `.kit` (every rule
there ends in `:not(:where(.kit *))`), so its `.row`, `.tag`, `.top`, `.empty`…
never reach your page. Keep that guard on any rule added to chat.css.

## 2. Components — `import { … } from '@/app/ui-kit'`

| Piece | Import | Use |
|---|---|---|
| Preview switcher | `usePreview`, `PreviewBar`, `type PreviewStates` from `@/app/ui-kit/preview` | `const STATES = [['filled','Filled'],['loading','Loading'],['empty','Empty'],['error','Error']] as const` · `const [state, setState] = usePreview(STATES)` · `<PreviewBar states={STATES} value={state} onChange={setState} />`. The state lives in `?state=` (as in the designs); the first state is the default. |
| Toast | `useToast` from `@/app/ui-kit/toast` | `const [toastNode, toast] = useToast()` · `toast('Snoozed for a week.')` · `toast('Removed Meera', () => undo())` adds Undo (5 s instead of 2.6 s) · render `{toastNode}` anywhere. |
| Dialog | `Dialog` from `@/app/ui-kit/dialog` | `<Dialog open={open} onClose={(v) => setOpen(false)} title="Change role" sub="…" left="…" wide actions={<><button className="btn" value="cancel">Cancel</button><button className="btn pri" value="save">Save</button></>} onSubmit={(value, e) => { if (value === 'save' && !ok) return false }}>{body}</Dialog>`. Native `<dialog>` + `showModal`; buttons close it with their `value`; return `false` from `onSubmit` to keep it open. Leave `children` out for a dialog with no body. |
| Drawer | `Drawer` from `@/app/ui-kit/drawer` | `<Drawer open={id != null} onClose={close} label="Member details">{head, body, foot}</Drawer>`. `variant="panel"` (default, members: over the page area, 440px) or `"overlay"` (audit: fixed to the window, 480px, drawn in the body layer; `scrim={innerWidth < 1100}`). Escape closes it unless a dialog is open; focus moves in; inert while closed. |
| Avatar | `Avatar`, `AvatarStack`, `avatarTone`, `initials` from `@/app/ui-kit/avatar` | `<Avatar name="Meera Iyer" />` (`size="sm" \| "lg"`) — the design's stable colour from the name and up to two initials. `<AvatarStack names={[…]} max={4} size="sm" />`. |
| Agent marks | `AgentMark`, `AgentTeam`, `TEAM`, `AGENT`, `type Role`, `type AgentState` from `@/app/ui-kit/agents` | `<AgentMark role="coder" busy />` (P/C/T/R in the design colours, `.kit-ag.p1–p4`) · `<AgentTeam state={{ planner: 'idle', coder: 'busy', tester: 'busy', reviewer: 'off' }} />` (overlapped, pulse on busy, off left out). Same team data as the chat (`app/team.ts`). |
| Chips | `Tag`, `FilterChip` from `@/app/ui-kit/chips` | `<Tag tone="ok" dot>Active</Tag>` (`tone`: `ok warn red blue`) · `<FilterChip label="Person" value="Meera Iyer" onRemove={…} />` (the audit log's removable filter). |
| Sealed secret | `SealedValue` from `@/app/ui-kit/chips` | `<SealedValue tail="9f2c" />` → `••••••••9f2c`, read as "Sealed key ending in 9f2c" (`what="token"` to change the word). The tokens page's shown-once box is page-specific. |
| Segmented control | `Seg` from `@/app/ui-kit/controls` | `<Seg label="Range" options={[['7d','7 days'],['30d','30 days']]} value={v} onChange={setV} />` |
| Switch | `Switch` from `@/app/ui-kit/controls` | `<Switch checked={on} onChange={setOn} label="Require a human approval" />` (a real checkbox, `role="switch"`, class `.sw`). |
| Body layer | `KitLayer` from `@/app/ui-kit/layer` | `<KitLayer><div className="my-tip on" style={{ left, top }}>…</div></KitLayer>` for anything `position: fixed`. |
| Helpers | `cx`, `reducedMotion` from `@/app/ui-kit/cx` | `cx('btn', on && 'pri')`; `reducedMotion()` before starting a motion loop. |
| Skeleton | CSS only | add `sk` to any element while it loads (the designs do exactly this). |

## 3. Sample data — `@/app/org/data`

Typed, from the designs: `WORKSPACE` (Kirana Labs, Team plan, enterprise
Kirana Group, domain, GitHub org, renewal, my role), `PERSONAL`, `GROUPS` and
`G` (6 groups with lead, colour, repositories), `MEMBERS` (48, with email,
role, groups, last active in minutes, sign-in, status, hours, tasks, joined),
`INVITES` (5), `REPOS`, `PRICE` (40), `POOL` (250 h), `EXTRA` (0.25), `BUDGET`
(3000), `INBOX_UNREAD` (3), `HOURS_USED`, `HOURS_POOL`, `groupHours(id)`,
`ago(minutes)`, `fmt(n)`, `money(n)`. Page-only content goes in your own
`*.data.ts`. Nothing here comes from the server yet: when it does, these
exports become queries of the same shape.

`@/app/org/routes` has `route(path)`: a typed link target for a page another
port adds (`<Link to={route('/admin/members')}>`). Router paths are typed, so a
route that isn't on your branch yet wouldn't compile; once all routes are
merged it is the same as `to="/admin/members"`.

## 4. The admin shell — `@/app/admin/shell`

The layout route `routes/_app.admin.tsx` renders `AdminShell`: the top bar
(menu button on phones, shield + "Admin console", the breadcrumb, an action
slot on the right) and the sticky 14-tab bar (`app/admin/tabs.tsx`,
`ADMIN_TABS`, active tab from the route, sideways scrolling on phones), above
the scrolling page area (`.sbody`). Your page is a child route:

```tsx
// routes/_app.admin.members.tsx
export const Route = createFileRoute('/_app/admin/members')({
  head: () => ({ meta: [{ title: `Members · Admin console · ${NAME}` }] }),
  component: MembersPage,
})

// app/admin/members/members-page.tsx
import './members.css'
import { AdminTop } from '../shell'
export function MembersPage() {
  return (
    <div className="wrap pg-members">
      <AdminTop>
        <button type="button" className="btn pri" onClick={openInvite}>Invite people</button>
      </AdminTop>
      …
    </div>
  )
}
```

- `<AdminTop title? sub? >{buttons}</AdminTop>`: `title` defaults to "Admin
  console", `sub` to "Kirana Labs · <tab label>" (workspaces uses
  `title="Enterprise account" sub="Kirana Group · 4 workspaces"`, runners
  `sub="Kirana Labs · Runners and data region"`). The buttons render in the top
  bar through a portal but stay in your component's tree (your state and
  handlers work). For a long and a short label:
  `<span className="lw">New service account</span><span className="ls">New</span>`.
- `useAdminScroller()` returns the scrolling element (the design's `#sbody`)
  for pages that scroll to a section. A new admin page opens at its top.
- The shell's root has `container-type: inline-size`, so the designs'
  `@container` rules work as written.
- Never add an SPA route at `/admin/usage`, `/admin/logs` or `/admin/agents`:
  those are API paths on the same origin.

## 5. The sidebar

`app/sidebar.tsx` now draws the team designs' sidebar: the workspace switcher
(`org/team-sidebar.tsx` `WorkspaceSwitcher`; Kirana Labs · Team, Personal,
Create a workspace → /workspace/new, Admin console → /admin, Your settings,
home), the team nav (`TeamNav`: Inbox with badge → /inbox, Board, Automations,
Analytics; the active one from the route), the real task list and the real
user with "Owner · Kirana Labs". Choosing Personal (stored in localStorage
"lc-workspace", `org/workspace.ts`) hides the team nav and shows the plan line.
Pages with their own top bar and menu button are listed in `OWN_MENU` in
`routes/_app.tsx` (admin, inbox, board, automations, analytics, integrations,
agents, environments and repos are already there).
