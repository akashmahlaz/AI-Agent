# Admin console overview (org.html → /admin)

The admin's front page for one team workspace (Kirana Labs): four tiles (seats, pooled hours, active tasks, spend), a live board of every running task in its own sealed sandbox grouped by team, a "Needs you" list (invites, risky policies, sign-in gaps), recent audit events and links into the rest of the console. The special moment is the live sandbox board: lanes per group fill with task boxes whose agent dots pulse; every 3.2 s a task turns ready, a person opens its PR and the sandbox is wiped, or a new task spins up, and a ticker narrates each beat. This file also lists, once, the shared team sidebar (workspace switcher and team nav) and the admin shell (top bar and 14 tabs) that every admin page reuses.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| org-001 | Sidebar · switcher | Workspace button | Shows the brand mark, current workspace name ("Kirana Labs"), plan tag ("Team") and an up/down chevron; hover and open states highlight it | sample | GET /workspaces (the signed-in user's workspaces: id, name, plan, member count, my role) + `workspaces`, `workspace_members` tables; current workspace kept server-side (session or users.current_workspace_id) |
| org-002 | Sidebar · switcher | Open and close the menu | Click toggles the menu (pop animation), aria-expanded follows; click outside closes; first option takes focus on open | real (client only) | nothing |
| org-003 | Sidebar · switcher | Keyboard in the menu | ArrowDown/ArrowUp cycle the options, Escape closes and returns focus to the button; Escape anywhere also closes the menu and the phone drawer | real (client only) | nothing |
| org-004 | Sidebar · switcher | "Workspaces" list: team entry | "Kirana Labs · Team · 48 members" with a K avatar and a check mark when current; clicking it just closes the menu | sample | GET /workspaces (name, plan, member count) |
| org-005 | Sidebar · switcher | "Workspaces" list: Personal entry | "Personal · Pro · just you" with the user's initial; choosing it marks it checked, renames the button to Personal / Pro, toasts "Switching to your personal workspace" and after 0.9 s opens the main window | simulated (localStorage "lc-workspace" only) | POST /workspaces/{id}/switch (or PATCH /me {current_workspace_id}); every list (tasks, inbox, board) scoped by workspace_id |
| org-006 | Sidebar · switcher | Other workspaces of the user | The list is built from the user's memberships (design shows two) | sample (two hard-coded) | GET /workspaces |
| org-007 | Sidebar · switcher | "Create a workspace" | Opens the create-workspace flow | real (link to /workspace/new) | POST /workspaces (covered by workspace.new parity) |
| org-008 | Sidebar · switcher | "Admin console · Owners and admins" | Opens /admin; labelled as only for owners and admins | differs (shown to everyone; no role check) | role from GET /workspaces/{id}/me; hide for Member/Viewer; server must 403 /admin/* APIs for non-admins |
| org-009 | Sidebar · switcher | "Your settings" | Opens personal settings | real | nothing |
| org-010 | Sidebar · switcher | Extra "lovecode home" item | Not in the design | differs (built adds a home link at the bottom of the menu) | remove, or accept as a deliberate addition |
| org-011 | Sidebar · phone | Close sidebar (X) | On ≤820 px the sidebar is a drawer; the X in the brand row closes it | real (client only) | nothing |
| org-012 | Sidebar | "New task" button with ⌘K hint | Opens a new task; shows a ⌘K key hint inside the button | differs (built shows no ⌘K on New task; the hint sits on Search) | nothing (decide which control owns ⌘K) |
| org-013 | Sidebar | "Search tasks" | Opens the command palette to search tasks | differs (built label is "Search", opens the ⌘K palette) | nothing |
| org-014 | Sidebar · team nav | Inbox with unread badge "3" | Link to Inbox with a count of unread items | sample (INBOX_UNREAD constant) | GET /inbox/unread-count (or inbox list) per workspace member; `inbox_items` table |
| org-015 | Sidebar · team nav | Board, Automations, Analytics | Links to the team pages | real (links; pages are sample) | nothing here (each page has its own parity file) |
| org-016 | Sidebar · team nav | Team nav only in a team workspace | Personal workspace has no team nav | real (client only, from the local workspace choice) | workspace type from GET /workspaces |
| org-017 | Sidebar · tasks | Running group with count "3" | Spinner, title, "repo · 4 agents", elapsed time | real (conversations + runs) except the "· 4 agents" part, which is missing | agents per task from the run (team members Planner/Coder/Tester/Reviewer) — needs real multi-agent runs: `run_agents` or agent field on run_events |
| org-018 | Sidebar · tasks | Ready for review group | Green dot, title, repo, +added −removed | real (from /agent/conversations/{id}/changes) | nothing |
| org-019 | Sidebar · tasks | Earlier group with merged icon | Purple merge icon, "repo · merged", age | differs (built shows Earlier items; merged state only known if a PR link was seen in messages, no merged check) | PR state from GitHub (GET /integrations/github/pulls/{n} or webhook) stored on the conversation |
| org-020 | Sidebar · tasks | Team tasks vs mine | In a team workspace the list is the user's tasks in that workspace | differs (list is all of the user's own tasks, no workspace scope) | conversations.workspace_id + filter on GET /agent/conversations |
| org-021 | Sidebar · me row | Avatar, name, "Owner · Kirana Labs" | Shows the person, their role and the workspace | sample (role line is a constant TEAM_LINE; name is real from the session) | role + workspace name from GET /workspaces/{id}/me |
| org-022 | Sidebar · me row | Theme switch | Toggles dark mode and stores lc-theme in localStorage; read before paint | real (client only) | nothing (optionally sync to user_settings) |
| org-023 | Sidebar · me row | Settings icon | Opens settings | real | nothing |
| org-024 | Sidebar · me row | Account menu (Activity, Settings, Sign out) | Not in the design | differs (built adds a menu on the name) | nothing (deliberate addition; keep or remove) |
| org-025 | Shell · top bar | Phone menu button | On ≤820 px opens the sidebar drawer | real (client only) | nothing |
| org-026 | Shell · top bar | Title "Admin console" with shield and breadcrumb "Kirana Labs · Overview" | Breadcrumb names the workspace and the current tab | sample (workspace name from constant) | workspace name from GET /workspaces/{id} |
| org-027 | Shell · top bar | "Invite people" button | Opens Members with the invite dialog open (?invite=1) | real (client only; the invite itself is covered in members.md) | nothing here |
| org-028 | Shell · tabs | 14 admin tabs | Overview, Workspaces, Members (count 48), Roles, Single sign-on, Security, API tokens, Policies, Model providers, Runners, Compliance, Audit log, Billing, Support; current tab marked aria-current | real (client only) | nothing |
| org-029 | Shell · tabs | Members tab count "48" | Number of members | sample (MEMBERS.length) | GET /workspaces/{id}/members count (or in GET /workspaces/{id}) |
| org-030 | Shell · tabs | Sticky, blurred, sideways-scrolling tab bar; active tab centred on phones | Stays on top while scrolling; on narrow screens scrolls sideways without a scrollbar | real (client only) | nothing |
| org-031 | Shell · access | Only owners and admins can open the console | Implied by the switcher's "Owners and admins" | missing (anyone signed in can open /admin) | route guard on role + server 403 on every /admin endpoint |
| org-032 | Header | Workspace name "Kirana Labs" (h1) | Page title is the workspace name | sample | GET /workspaces/{id} |
| org-033 | Header | Subtitle | "Team plan · 48 members in 6 groups · renews January 1…"; New workspace state: "Team plan · just you for now. Invite your engineers…" | sample | GET /workspaces/{id} (plan, renews_at, member count, group count) + billing subscription |
| org-034 | Tiles | Seats tile: count | "48 members" (1 member in New workspace) | sample | member count from workspace_members |
| org-035 | Tiles | Seats tile: seat dots | One filled dot per member and one hollow dot per pending invite | sample | members + pending invites counts (`workspace_invites` table) |
| org-036 | Tiles | Seats tile: note | "+3 invited · $1,920 a month" ($40 × members); empty: "Just you · $40 a month" | sample | invites count + seat price from the plan (billing) |
| org-037 | Tiles | Seats tile link | Opens Members | real | nothing |
| org-038 | Tiles | Hours tile: used of pool | "8,254 of 12,000" (250 h per member pooled); empty "6 of 250" | sample | agent hours used this month per workspace: sum of run durations (runs.started_at/completed_at) by workspace; pool = members × plan hours |
| org-039 | Tiles | Hours tile: meter with projection | Bar grows in to used share; dashed projection to the month-end pace (used/25×31); aria-label states percent and pace | sample (the aria-label text is fixed, not computed) | same as org-038 + compute the pace from the day of month; aria-label from real numbers |
| org-040 | Tiles | Hours tile: note | "On pace for 10,310 by Dec 31. No extra hours."; empty "250 hours a month come with each member." | sample | same as org-038; "extra hours" from billing overage |
| org-041 | Tiles | Hours tile link | Opens Billing | real | nothing |
| org-042 | Tiles | Active tasks tile: running count | Running count, kept in step with the live board as it changes | sample (follows the simulated board) | GET /workspaces/{id}/runs/summary (running, ready) + live updates (SSE/WebSocket) |
| org-043 | Tiles | Active tasks tile: running/ready bar | Bar width = running ÷ (running + ready), gradient fill | sample | same as org-042 |
| org-044 | Tiles | Active tasks tile: note | "9 ready for review · 142 merged this month" | sample (142 fixed) | ready count + merged PRs this month (PR state from GitHub) |
| org-045 | Tiles | Active tasks tile link | Opens Board | real | nothing |
| org-046 | Tiles | Spend tile | "$1,920"; meter against a $3,000 budget with a cap mark; note "64% of the $3,000 budget · invoice Jan 1"; empty "No budget set yet" | sample | billing: current period spend, workspace budget (`budgets` table), next invoice date — BLOCKED: real money needs the payment provider the user hasn't chosen yet |
| org-047 | Tiles | Spend tile link | Opens Billing | real | nothing |
| org-048 | Tiles | Bars grow in on open | Meters animate from 0 a moment after load | real (client only) | nothing |
| org-049 | Live board | Heading counts | "17 tasks running in 17 private sandboxes" with a spinner; both numbers follow the board | sample | live running count per workspace (org-042) |
| org-050 | Live board | Explainer and legend | "Each task gets its own sealed sandbox with no network…"; legend Working / Ready for review / No network (legend hidden on phones) | real (content) | sandboxes must really have no network — server's net_guard/sandbox already exist; confirm per-task sandbox isolation |
| org-051 | Live board | One lane per group | Colour dot, group name, "N running · M ready" | sample | `groups` table (workspace_id, name, colour) + group of each task (task started by a member → their group, or task.group_id) |
| org-052 | Live board | Lane hours bar | "1,234 h this month" and a bar scaled to the busiest group | sample | hours per group: run durations of tasks by group members (split across a member's groups) |
| org-053 | Live board | Task box | Title, "repo · first name", lock icon, four agent dots (two pulse) | sample | GET /workspaces/{id}/runs?status=active (task title, repo, starter, group, which agents are busy) |
| org-054 | Live board | Agent dots pulse | Two of the four agent colours (Planner/Coder/Tester/Reviewer) blink to show which agents are working | simulated | per-agent status in the run event stream (needs real separate agents) |
| org-055 | Live board | Ready box | Shrinks to a green tick square and links to the review page | sample (links to /review/sample) | link to /review/{conversation id}; ready = run finished with changes and no PR |
| org-056 | Live board | Running box link | Opens the task in the main window | differs (built links to /chat, not to the task) | link to /chat/{id} once boxes are real tasks |
| org-057 | Live board | Box hover card | Title, "Working · N min" or "Ready for review", repository, started by, group, agents list, "Sealed sandbox · no network · wiped after the PR"; placed under or above the box within the window | sample | same data as org-053 + run start time |
| org-058 | Live board | Box accessible name | "title, repo, running/ready for review, started by name" | real (client only) | nothing |
| org-059 | Live board · story | Beat 1: a task becomes ready | A running box turns into a tick and moves to the end of its lane; ticker: "X is ready for review. The Reviewer agent signed off; it waits for Name." | simulated | push events from the server when a run finishes (SSE GET /workspaces/{id}/events or WebSocket) |
| org-060 | Live board · story | Beat 2: a PR is opened and the sandbox wiped | A ready box slides out and is removed; ticker: "Name opened pull request #N in repo. The sandbox for X is wiped." | simulated | event when a PR is opened (publish_changes / GitHub webhook) + sandbox teardown event |
| org-061 | Live board · story | Beat 3: a new task starts | A new box eases in before the lane's first ready box; ticker: "Name started X. A fresh sandbox spun up for it with no network." | simulated | event when any workspace member starts a run |
| org-062 | Live board · story | Pace | One beat every 3.2 s (6 s with reduced motion); skipped while the tab is hidden | simulated | real events arrive as they happen; keep pausing while hidden |
| org-063 | Live board | Live ticker | "Live" dot and an animated line (aria-live polite); starts "Watching every sandbox in Kirana Labs." | simulated | same event stream as org-059–061 |
| org-064 | Live board | Pause / Resume | Stops and restarts the story; button text and aria-pressed follow | real (client only) | with real events: buffer or drop while paused |
| org-065 | Live board · empty | No tasks yet | Three dashed ghost boxes, "No tasks running yet", explainer, "Invite your team" (→ Members invite) and "Start a task" (→ main window); ticker "Nothing running yet."; counts 0 | real (client only) | shown when the real running list is empty |
| org-066 | Live board · error | Feed unreachable | Red box "We couldn't reach the live task feed. Tasks keep running; this view is just out of date." and "Try again" (spinner "Connecting", reloads after 0.9 s); ticker "Last updated 2 minutes ago." | simulated | real fetch/stream error handling; "last updated" from the last received event time |
| org-067 | Needs you | Count beside heading | "4", falls as items are cleared, empty when none | sample | GET /workspaces/{id}/needs (computed list of admin to-dos) |
| org-068 | Needs you | Invites waiting | "3 invites waiting for an answer · Seats bill only once someone accepts." with each pending email, group and age; "Expires tomorrow" warning tag | sample | GET /workspaces/{id}/invites?status=pending (email, group, sent_at, expires_at) |
| org-069 | Needs you | "Resend all" | Button shows a spinner "Sending", then the item fades out and a toast "Sent 3 invites again. Each link is good for 7 more days." | simulated (nothing sent) | POST /workspaces/{id}/invites/resend (all pending): new expiry +7 days, sends emails — needs an email service (none in server today) |
| org-070 | Needs you | Invites "Open" | Opens Members at the invites section | real | nothing |
| org-071 | Needs you | Wide network allowlist warning | "data-pipelines can reach *.amazonaws.com" with advice | sample | scan of environment network allowlists for wildcards (environments table with allowlist) |
| org-072 | Needs you | "Narrow it" | Opens Environments | real (link) | nothing here |
| org-073 | Needs you | Repos without human approval | "2 repositories skip the human approval step" naming design-system and data-pipelines | sample | policies table per repo (require_human_approval) and a check over it |
| org-074 | Needs you | "Review policy" | Opens Policies | real (link) | nothing |
| org-075 | Needs you | Snooze | Item fades out, toast "Snoozed for a week. It stays in the policies page." | simulated (comes back on reload) | POST /workspaces/{id}/needs/{key}/snooze (snoozed_until per admin or per workspace) |
| org-076 | Needs you | GitHub-only sign-ins | "4 members still sign in with GitHub only · Okta sign-in is required from January 6. They get a reminder email today." | sample | members' sign-in method (oauth_accounts / SSO identities) + SSO enforcement date (sso settings) + reminder email job |
| org-077 | Needs you | "See who" | Opens SSO at the enforce section | real (link) | nothing |
| org-078 | Needs you | All clear | When nothing is left: green ring, "Nothing needs you right now" and explainer | real (client only) | shown when GET …/needs is empty |
| org-079 | Recent activity | Six latest events | Avatar or system badge (SCIM/SSO shown as "Okta"), actor, action with bold names and code repos, category, age | sample | GET /workspaces/{id}/audit?limit=6 — audit_logs table exists but nothing writes to it and there is no endpoint; add workspace_id and write events on every admin/agent action |
| org-080 | Recent activity | "Open audit log" | Opens the audit log | real (link) | nothing |
| org-081 | Recent activity · empty | One event | New workspace shows "Akashdeep created the workspace Kirana Labs · Workspace · now" | sample | the real workspace.created audit row |
| org-082 | Manage | Members card | "People, groups, roles and invites." status "48 people · 6 groups" | sample | counts from members and groups |
| org-083 | Manage | Single sign-on card | "Domain, Okta, SCIM and enforcement." status "Okta · SCIM synced 4m ago" | sample | SSO connection + SCIM last sync time |
| org-084 | Manage | Policies card | "What agents may touch, per repository." status "14 rules · 2 warnings" with an orange dot | sample | policy rule count + warning count |
| org-085 | Manage | Audit log card | "Every action, by people and agents." status "1,284 events · kept 1 year" | sample | audit event count + retention setting |
| org-086 | Manage | Billing card | "Seats, team budgets and invoices." status "$1,920 due Jan 1" | sample | next invoice amount/date — BLOCKED: payment provider not chosen |
| org-087 | Manage | Card hover | Card lifts and the arrow slides | real (client only) | nothing |
| org-088 | States | Preview bar | Filled / Loading / New workspace / Error, kept in ?state= | real (client only) | remove or hide in production once data is real |
| org-089 | States · loading | Skeleton | Tiles' numbers, lanes, needs and events shimmer; the first open of Filled shows it for 0.7 s | real (client only) | drive from the real queries' loading state |
| org-090 | Toast | Toast | Bottom-centre message, 2.6 s (5 s with Undo) | real (client only) | nothing |
| org-091 | Responsive | Narrow layouts | ≤1040 px: tiles 2 across, links 3, columns stack; ≤760 px: lane track wraps under the name, boxes half width; ≤640 px: legend hidden, links 2 across, smaller numbers | real (client only) | nothing |
| org-092 | Motion | Reduced motion | Animations off; story slows to 6 s | real (client only) | nothing |
| org-093 | Theme | Dark mode | Every colour has a dark variant | real (client only) | nothing |

## Server work this page needs
- `workspaces`, `workspace_members` (role Owner/Admin/Member/Viewer), `groups`, `group_members` tables; GET /workspaces, GET /workspaces/{id}, GET /workspaces/{id}/me, POST /workspaces/{id}/switch (current workspace)
- workspace_id on conversations and runs; GET /agent/conversations scoped by workspace
- Role guard: only Owner/Admin reach /admin and every /admin API (403 otherwise)
- GET /workspaces/{id}/runs/summary and a live event stream (SSE or WebSocket) for run started / finished / PR opened / sandbox wiped, with per-agent busy state
- Hours accounting: run durations per member, per group, per workspace per month; plan pool (members × 250 h)
- `workspace_invites` table; GET …/invites, POST …/invites/resend; an email-sending service (none exists today)
- Computed "needs" list (GET /workspaces/{id}/needs) from invites, environment allowlists, repo policies and SSO enforcement; POST …/needs/{key}/snooze
- Audit: write audit_logs (add workspace_id, actor kind person/agent/system) on every action; GET /workspaces/{id}/audit
- PR state from GitHub (opened/merged) per task; merged-this-month count
- SSO/SCIM status (connection, last sync) and members' sign-in method
- Policies and environments data (covered in their own files) for warnings
- Billing: seat price, budget, current spend, next invoice — BLOCKED until a payment provider is chosen

## Counts
real: 18 · real (client only): 19 · sample: 37 · simulated: 10 · missing: 1 · differs: 8 · total: 93
