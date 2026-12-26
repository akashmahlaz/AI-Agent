# Repositories (repos.html → /repos and /repos/$name)

The list of every repository the agents can work in (from the GitHub organization), with who can start tasks there, its review rule, environment health, 30-day task sparkline and last activity, plus repositories the GitHub App can see but that aren't connected. Clicking a repository opens its home (`/repos/$name`; the design uses `#repo/<name>`). The special moment is the repo home's "How a change reaches main": five gates in order (agent branch, sealed sandbox, agent review, people, protected branches), live task dots sitting at the gate they are waiting on (hover for where they are), and a Replay button that walks one merged pull request (e.g. #479 "Idempotency keys for refunds") through every gate with its real timestamps until "reached main in 1 hour 10 minutes".

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| repos-001 | Chrome | Workspace switcher button | Mark, "Kirana Labs", "Team" | sample | `GET /workspaces` (new workspaces, workspace_members) |
| repos-002 | Chrome | Workspace menu keyboard | Opens with focus on first item; ArrowUp/ArrowDown cycle; Escape closes and returns focus | real (client only) | nothing |
| repos-003 | Chrome | Switch to Personal | Marks Personal, renames button "Personal · Pro", toast "Switching to your personal workspace", goes to the main window after 0.9s | sample | `PUT /me/workspace` |
| repos-004 | Chrome | Menu items | Create a workspace, Admin console (Owners and admins), Your settings | real | hide admin by role |
| repos-005 | Chrome | New task ⌘K, Search tasks | Link; palette | real | nothing |
| repos-006 | Chrome | Inbox badge "3" | Unread count | sample | `GET /inbox/count` |
| repos-007 | Chrome | Board, Automations, Analytics links | Navigate | real | nothing |
| repos-008 | Chrome | Task list groups | Running / Ready for review / Earlier | real | nothing |
| repos-009 | Chrome | "· 4 agents" and "merged" state | Agent count; merged label | missing | multi-agent runs; PR merge state |
| repos-010 | Chrome | User row role line | "Owner · Kirana Labs" | sample | workspace_members.role |
| repos-011 | Chrome | Theme toggle, Settings, phone drawer, Escape | As in the main window | real (client only) | nothing |
| repos-012 | Top bar | Title and subtitle | "Repositories" · "Kirana Labs · from the GitHub organization kirana-labs"; on a home "Kirana Labs · <repo>" | sample | GitHub App installation account (existing `GET /integrations/github/status`) + workspace name |
| repos-013 | Top bar | Connect a repository button | Opens the connect dialog; hidden for members and on a repo home | real (client only) | role check |
| repos-014 | Preview | State switcher | Filled / Loading / No repositories / Error; remembered in ?state= | real (client only) | design-only control; the real page derives state from requests |
| repos-015 | Preview | First load | Loading skeleton for 600ms then filled | simulated | show while `GET /repos` loads |
| repos-016 | List | Heading and explainer | "Every repository the agents can work in, who can start tasks there, and how a change reaches its main branch…" | real | nothing |
| repos-017 | List | Summary strip | "6 connected", "N tasks in December", "1 environment failing" (red), "1 not set up", "2 skip human review" (warn) | sample | `GET /repos` (connected repos + task counts this month + env status + review rule) |
| repos-018 | List | Filter All (count) / Your groups / Needs attention | Your groups = repo in viewer's groups; attention = env not ok, no human review, or pending access requests | real (client only) | data from `GET /repos` |
| repos-019 | List | See this page as: You, owner / As a member | Re-renders as Ishaan Mehta (Payments member): Start a task vs Request access, hides Connect; toast "Showing what Ishaan Mehta, a Payments member, sees" / "Back to your own view" | real (client only) | design-only preview of permissions; real page uses the signed-in role |
| repos-020 | List | Find a repository | Filters by name | real (client only) | nothing |
| repos-021 | List | Table header | Repository, Groups, Review rule, Environment, Tasks · 30 days, Last activity | real | nothing |
| repos-022 | Row | Repository cell | Repo glyph with language colour dot, name, "<language> · <description>" | sample | `GET /integrations/github/repos` (name, language, description) joined with connected repos table |
| repos-023 | Row | Groups chips | Coloured group chips (Payments, Storefront, Platform, Mobile, Data, Security) | sample | repo_groups (which groups can start tasks) |
| repos-024 | Row | Review rule | One teammate approves / A group lead approves / Two people approve (one of them a group lead) / No person approves (only the Reviewer agent, warn); note e.g. "Payments asks for two" | sample | review rule per repo from policies |
| repos-025 | Row | Environment cell | Healthy · built <when> / Setup failing <since> / Not set up · default image | sample | environments + last setup_runs (see environments page) |
| repos-026 | Row | Tasks sparkline + count | 30-day sparkline and total | sample | `GET /repos/{name}/activity?days=30` (tasks per day from conversations.repo) |
| repos-027 | Row | Last activity | e.g. "4 min ago · Fix the flaky login test"; hidden on narrow screens | sample | latest conversation/run for the repo |
| repos-028 | Row | Start a task | Link to a new task; owners outside the groups get tooltip "Owners can start tasks in every repository" | real | better: open /chat with the repo picked (conversations.repo exists) |
| repos-029 | Row | Request access / Requested | Members outside the groups see Request access; after sending "Requested" with slow spinner | simulated | access_requests table |
| repos-030 | Row | Open the repo | Click or Enter/Space opens its home | real (client only) | nothing |
| repos-031 | List | No match | "No repositories match “q”." + Show all (clears filter and search) | real (client only) | nothing |
| repos-032 | Not connected | Section | "In GitHub, not connected · The GitHub App can see these, but agents can't work in them yet" | sample | repos visible to the installation minus connected ones (`GET /integrations/github/repos`) |
| repos-033 | Not connected | Rows | kirana-infra (HCL), marketing-site (TypeScript), android-legacy (Java, Archived tag, dimmed); Connect (owners) or "Admins connect" | sample | GitHub repo archived flag + role |
| repos-034 | Not connected | Change on GitHub | Toast "Opens the GitHub App settings for kirana-labs on GitHub" | simulated | link to the installation settings URL (github.com/organizations/<org>/settings/installations/<id>) |
| repos-035 | Connect dialog | Open | From the top button or a row's Connect (preselected); if nothing is left: toast "Every repository the GitHub App can see is connected" | real (client only) | nothing |
| repos-036 | Connect dialog | Repository radios | Name, language · description | sample | not-connected repos |
| repos-037 | Connect dialog | Groups checkboxes | Six groups with colour; Platform checked; hint "You can change this later, here or in Policies." | sample | workspace groups |
| repos-038 | Connect dialog | Set up its environment next | Checkbox (on) with explainer | simulated | after connect, start `POST /environments/{repo}/suggest` |
| repos-039 | Connect dialog | Review rule note | "Review rule: one teammate, from workspace policy" | sample | default review rule from policies |
| repos-040 | Connect dialog | Validation | "Pick a repository to connect." | real (client only) | nothing |
| repos-041 | Connect dialog | Connect | Spinner "Connecting" 0.9s; repo moves into the list as "Just now · Connected by Akashdeep"; toast "<repo> is connected. Setting up its environment next" with Undo (5s) | simulated | `POST /repos` {name, groups} (connected_repos table) + audit log; Undo = `DELETE /repos/{name}` |
| repos-042 | Home | Back link "Repositories" | Returns to the list | real (client only) | nothing |
| repos-043 | Home | Not connected repo | Toast "That repository isn't connected" and back to list | real (client only) | `GET /repos/{name}` 404 |
| repos-044 | Home | Header | Glyph, name, language, "github.com/kirana-labs/<repo>", default branch "main" | sample | `GET /repos/{name}` (GitHub get_repo: full_name, default_branch, language) |
| repos-045 | Home | Start a task here / Request access / Access requested | Primary action by permission | real | Request access as row 029; better: preselect the repo in /chat |
| repos-046 | Home | Rules and Environment buttons | Links to /agents and /environments | real | better: pass the repo so those pages open on it |
| repos-047 | Home | More menu | Open on GitHub (toast "Opens github.com/kirana-labs/<repo>"), Change who can use it (→ Policies), Disconnect (owners, red); closes on outside click | simulated | Open on GitHub should open the repo html_url |
| repos-048 | Home | Failing setup banner (billing-api) | "New tasks in billing-api are waiting: setup has failed since today 08:03 because proxy.golang.org isn't on the Payments network allowlist." + Fix in Environments | sample | env status + blocked host from setup_runs |
| repos-049 | Gates (special moment) | Intro | "How a change reaches main in <repo> · Five gates, in this order, for every task. The dots are tasks on their way now; hover one to see where it is." | real | nothing |
| repos-050 | Gates | Gate 1 Agent branch | "Agents write only to their own lc/ branches, never to yours." · Always on; more: fresh branch per task, deleted a week after the PR closes | missing | the text is shown, but nothing deletes lc/ branches: cleanup job 7 days after PR close |
| repos-051 | Gates | Gate 2 Sealed sandbox | "Tests run in <stack>, with no network beyond the allowlist." Healthy / Setup failing / Not set up; more: cache hit and size, or why failing, or default image | sample | environments + setup runs |
| repos-052 | Gates | Gate 3 Agent review | Reviewer agent (+ Security reviewer for auth/payments repos); "1 reviewer"/"2 reviewers"; more: open note blocks, rules from the rules file | sample | custom agents per repo; review notes block opening |
| repos-053 | Gates | Gate 4 People | Review rule sentence; status "Skips human review" (warn) / "From Payments" / "From Platform" / "Workspace rule"; more lines incl. "Tasks started by Payments members need two approvals." | sample | review rules + approvals records |
| repos-054 | Gates | Gate 5 Protected branches | main, release/*, hotfix/*, production with source (workspace policy or group); "Agents never push here" | sample | protected branch patterns from policies (and GitHub branch protection) |
| repos-055 | Gates | Gate card select | Click toggles a detail panel with its bullet list; only one open | real (client only) | nothing |
| repos-056 | Gates | Gate counter "i of 5 · N here" | Count of task dots at each gate | sample | live task stage per repo |
| repos-057 | Gates | Task dots | Avatar dots on the gate a task waits at (running at gate 2/3, ready at gate 4); Tab-focusable | sample | `GET /repos/{name}/pipeline` (each open task's current gate) |
| repos-058 | Gates | Dot tooltip | Task title, person, status (e.g. "Testing on the Dec 23 build", "Waiting for a second approval") | sample | task stage text from runs/approvals |
| repos-059 | Gates | Footer count | "N tasks on the way to main right now." / "No tasks on the way right now." + replay hint | sample | same as 057 |
| repos-060 | Gates | Replay #PR | Steps a merged PR through each gate every 1.3s: rail fills, current gate lit, passed gates ticked, stamps show time + event (e.g. "10:19 · 214 tests passed in the sandbox", "11:05 · Meera Iyer and Aisha Bello approved"); vertical on narrow screens; button disabled while playing | simulated | `GET /repos/{name}/pulls/{n}/timeline` assembled from runs, run_events, approvals and GitHub PR merge data |
| repos-061 | Gates | Replay end | "#479 Idempotency keys for refunds reached main in 1 hour 10 minutes, through all five gates."; button becomes "Replay again" | simulated | durations from the timeline |
| repos-062 | Tasks | Tasks card | "N in December" + Board link; groups Running (spinner, person, P C T R tags, minutes), Ready for review (+/−), Recent (merged, age) | sample | `GET /repos/{name}/tasks` from conversations where repo = name |
| repos-063 | Tasks | Empty | "No tasks yet. The first task here sets up the environment as it goes." | real (client only) | nothing |
| repos-064 | Pull requests | List | Number, title, open/merged/closed icon, note (approvals, merged by, +/−); open → Review button; merged/closed tag | sample | GitHub list_pull_requests filtered to lc/ branches (agent/github.rs) + approvals |
| repos-065 | Pull requests | Empty | "Pull requests the agents open here show up in this list." | real (client only) | nothing |
| repos-066 | Rules | AGENTS.md preview | "<repo>/AGENTS.md" with headings and code highlighted; Edit → /agents | sample | `GET /repos/{name}/agents-md` (GitHub read_file) |
| repos-067 | Environment | Not set up card | "Tasks use the default <stack> image…" + Set up the environment | sample | environments row absent |
| repos-068 | Environment | Healthy / failing card | Status, last built / failing since + last good build; Image size, Cache hit, Services; "Last 24 builds" bars with failures marked; failing note about proxy.golang.org | sample | env_caches, setup_runs (last 24), services |
| repos-069 | Who can start | Groups | "<N> people"; each group: colour, name, "N people · led by <lead>", 5 avatars | sample | repo_groups + group members + leads |
| repos-070 | Who can start | Note | "Viewers and owners can watch tasks here. Owners and admins can change who starts them in Policies." | real | nothing |
| repos-071 | Who can start | Pending access request (owners) | "Rahul Verma from Platform asked to start tasks here · “…” · 2h ago" | sample | access_requests (person, group, reason, created_at, duration) |
| repos-072 | Who can start | Allow for 30 days | Removes the request; toast "<person> can start tasks in <repo> until January 24" | simulated | `POST /access-requests/{id}/approve` (time-limited grant + expiry job) + audit log |
| repos-073 | Who can start | Decline | Removes it; toast "Declined. <First> gets a note in their inbox." | simulated | `POST /access-requests/{id}/decline` + inbox item |
| repos-074 | Protected branches | List | Branch code, source (Workspace policy / <group> group); "Agents push only to lc/ branches. A person merges into these." | sample | policies |
| repos-075 | Disconnect dialog | Content | "Disconnect <repo>? Agents stop working in it. The repository and its branches on GitHub stay exactly as they are." + bullets: N running tasks stop (branches stay) / none running; environment and sealed secrets deleted after 30 days; history and PRs stay in the audit log | real (client only) | nothing |
| repos-076 | Disconnect dialog | Type the name to confirm | Disconnect enabled only when the typed name matches; Keep it cancels | real (client only) | nothing |
| repos-077 | Disconnect dialog | Disconnect | Moves the repo back to "not connected", returns to list, toast "<repo> is disconnected" with Undo | simulated | `DELETE /repos/{name}`: stop running tasks, schedule env/secret deletion after 30 days; Undo = reconnect |
| repos-078 | Request dialog | Content | "Request access to <repo>"; "Your group, Payments, can't start tasks in <repo>. Platform and Security can. Their lead decides."; "Goes to <lead>, <group> lead" | sample | viewer groups + repo groups + leads |
| repos-079 | Request dialog | Fields | Optional "What do you want to work on?"; duration 7 days / 30 days (default) / Until removed | real (client only) | nothing |
| repos-080 | Request dialog | Send request | Marks requested (list and home); toast "Request sent to <lead>. You'll hear back in your inbox." with Undo | simulated | `POST /repos/{name}/access-requests` + inbox item for the lead; Undo = `DELETE /access-requests/{id}` |
| repos-081 | States | Loading | Skeleton chips, six skeleton rows, one not-connected skeleton | simulated | loading state of `GET /repos` |
| repos-082 | States | No repositories | GitHub glyph, "No repositories yet", explainer, steps (install on kirana-labs, pick repos, choose groups), "Install the GitHub App" (toast) and "How access works" (→ docs) | simulated | Install button should use existing `GET /integrations/github/connect` |
| repos-083 | States | Error (list) | "GitHub didn't answer, so this list is from 10:42. Tasks keep running; connecting and disconnecting wait until GitHub is back." + Try again (spinner "Checking" then filled); rows dimmed; not-connected: "Can't check GitHub for other repositories right now." | simulated | cached repo list with fetched_at; GitHub error handling |
| repos-084 | States | Error (home) | Warning "GitHub didn't answer, so pull requests and branches here are from 10:42…" + Try again | simulated | same |
| repos-085 | Page | Toasts with Undo | 2.6s, or 5s with Undo | real (client only) | nothing |
| repos-086 | Page | Dark mode, reduced motion, phone layout | Dark variants; instant replay steps; gates turn vertical | real (client only) | nothing |

## Server work this page needs
- connected_repos table (workspace_id, repo full name, groups, connected_by, connected_at), repo_groups; `GET /repos`, `GET /repos/{name}`, `POST /repos`, `DELETE /repos/{name}` (stop tasks, 30-day env/secret retention)
- Reuse `GET /integrations/github/repos`, `/github/status`, `/github/connect`, `/github/branches`; agent/github.rs get_repo, list_pull_requests, read_file
- `GET /repos/{name}/activity`, `GET /repos/{name}/tasks`, `GET /repos/{name}/pipeline` (current gate per open task), `GET /repos/{name}/pulls/{n}/timeline`
- Review rules, protected branch patterns and group leads from policies; approvals records
- access_requests: `POST /repos/{name}/access-requests`, `POST /access-requests/{id}/approve|decline`, `DELETE /access-requests/{id}`, expiry job, inbox items
- Environment status, cache and last 24 setup runs (environments work)
- lc/ branch cleanup a week after PR close; PR merge state
- Cached GitHub data with fetched_at for the error state
- workspaces / members / groups; `GET /inbox/count`; audit_logs entries

## Counts
real: 11 · real (client only): 21 · sample: 36 · simulated: 16 · missing: 2 · differs: 0 · total: 86
