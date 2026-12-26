# Search and command palette (palette.html → the global ⌘K palette)

One box, opened with ⌘K (or Ctrl K, or "/"), from any signed-in page: find tasks, repositories, people and settings, run commands, jump to pages, or just describe new work. Scopes (Tab), prefixes (> commands, @ people, # pull requests), nested pages (switch workspace, confirm stopping agents, start a task in one repository), a live preview pane for whatever row is selected, and full keyboard control. The special moment is "a sentence becomes a task": type "fix rounding on split invoices" and the top row turns into "Start a task", the preview guesses the repository from your words ("Guessed from "invoices"" → billing-api), names the branch as you type (lc/fix-rounding-split-invoices, with a blinking caret) and shows the four agents ready to start; ⌘↵ starts it, and if similar work already exists the palette shows it so nobody starts the same task twice.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| palette-001 | Host | Window behind the palette | The design draws the main window (a running task thread, its top bar and composer) behind the scrim, with its "Thinking… Ns" timer still ticking | differs (the palette opens over whatever signed-in page is showing; the main window is covered by app.md) | nothing |
| palette-002 | Host | Shared team sidebar | Workspace switcher, New task, Search, team nav, task list, me row | differs (see org-001 … org-024, listed once there) | see org.md |
| palette-003 | Sidebar | "Search ⌘K" row opens the palette | Click opens the palette (and closes the phone drawer) instead of following the link | real (client only) | nothing |
| palette-004 | Open | ⌘K / Ctrl K | Toggles the palette from anywhere | real (client only) | nothing |
| palette-005 | Open | "/" | Opens the palette when you're not typing in a field | real (client only) | nothing |
| palette-006 | Open | Animation and focus | Scrim fades in, the dialog drops in slightly scaled; the input takes focus; body is marked open (no page scroll) | real (client only) | nothing |
| palette-007 | Close | Esc button, click outside | "esc" button in the input row and a mousedown on the scrim close it | real (client only) | nothing |
| palette-008 | Close | Escape in layers | Escape first leaves a nested page, then clears the query, then closes | real (client only) | nothing |
| palette-009 | Close | What you typed is kept | Closing and reopening keeps the query and scope | real (client only) | nothing |
| palette-010 | Input | Search box | Placeholder "Search tasks, repositories, people and settings, or describe a task"; combobox with aria-activedescendant pointing at the selected row | real (client only) | nothing |
| palette-011 | Input | Typing spinner | A small spinner shows for 220 ms after each keystroke | real (client only) | shows while a server search request is in flight once search is server-side |
| palette-012 | Input | Breadcrumb for a nested page | Chip with the page's icon and name (a repository, "Switch workspace", "Stop agents"); click it to go back; placeholder changes ("Describe the task for billing-api", "Find a workspace", "Confirm below") | real (client only) | nothing |
| palette-013 | Input | Backspace on empty leaves the page | Backspace with an empty box pops the nested page | real (client only) | nothing |
| palette-014 | Scopes | Tabs | All, Tasks, Repositories, People, Settings, Commands; with a query each tab shows how many results match; hidden on nested pages and offline counts hidden | real | nothing (counted over the live index: GET /workspaces/{ws}/tasks?days=42, GitHub repos, members, settings, commands) |
| palette-015 | Scopes | Tab / Shift+Tab | Cycles the scope forwards and backwards (not on nested pages) | real (client only) | nothing |
| palette-016 | Prefixes | ">", "@", "#" | ">" searches commands, "@" people, "#" pull requests (tasks with a PR number) | real (client only) | nothing beyond the data lines |
| palette-017 | Suggestions | Empty query, All | "Jump back in" (the three most recent tasks), "Suggested" (Start a task in billing-api, Open the review for #248, Switch workspace, Invite people to Kirana Labs), "Go to" (inbox, board, analytics, admin console) | real | nothing (Jump back in: your latest open tasks, then your own chats; Suggested: start in the repo you use most, the first task ready for review, Switch workspace, Invite (admins) or New task; Go to: inbox, board, analytics, admin console for admins) |
| palette-018 | Suggestions | Empty query, one scope | Lists everything of that kind (or every task with a PR for "#") | real | nothing |
| palette-019 | Search | Matching and ranking | Every word must match; title starts with it (30) > whole word in title (20) > inside title (12) > in subtitle or keywords (5); open tasks get a small boost; results grouped by kind in order of their best match | real (client only) | GET /workspaces/{ws}/search?q=&scope= with the same ranking (title, repo, branch, owner, group, PR number, message text) once lists are too big for the browser |
| palette-020 | Search | Highlighting | Matched words are marked in titles and subtitles | real (client only) | nothing |
| palette-021 | Search | "N more" | In All, each kind shows four rows and a "N more" button that switches to that scope | real (client only) | nothing |
| palette-022 | Search | No results | "Nothing matches "kubernetes"", "Try fewer words, or search all of Kirana Labs.", "Search everything" button (back to All, prefix removed) | real (client only) | nothing |
| palette-023 | New task | "Start a task" row first | When the words read like a task (3+ words, or starts with add/fix/make/write/…) and nothing matches strongly, the first row is "Start a task: "…"" with "billing-api · guessed from "invoice"" and a ⌘↵ hint | real (client only) | nothing |
| palette-024 | New task | "Or start a task" row last | When there are good matches the task row comes after them | real (client only) | nothing |
| palette-025 | New task | Repository guess | Picks the repository from words in the sentence (billing-api for invoice/gst/refund…, kirana-app for checkout/cart/upi…, dukaan-web, ride-share-server, design-system, data-pipelines), or one named in the words, else "the repository you have open" | real | nothing (a repository named in the words, else one whose name or GitHub description shares a word, else the one open on this page, else the one used most; owner/name and default branch go to the run) |
| palette-026 | New task | Branch name | "lc/" + the first five meaningful words joined by dashes ("lc/new-task" when empty) | real (client only) | nothing (server keeps the agent branch name: conversations.work_branch exists) |
| palette-027 | New task | Similar work | When nothing matches every word, tasks that share a long word show under "Similar work already in Kirana Labs" | real | nothing (over the workspace's tasks; "Similar work already in <workspace>") |
| palette-028 | New task | Start it | Enter on the row or ⌘↵ anywhere: empty text → toast "Describe the task first"; otherwise the palette closes, a new Running row "… · planning · now" appears at the top of the sidebar (Running count +1) and a toast says "Started in billing-api on lc/fix-rounding-split-invoices. The Planner is reading the code." | real | nothing (POST /agent/runs with the repo, its default branch and work_branch lc/…; the palette closes, the sidebar list refreshes, toast "Started in <repo> on lc/…. The Planner is reading the code.") |
| palette-029 | Rows | Task row | State icon (spinner, orange dot, green dot, merge), title, "repo · #248 · owner", a green "#248" tag for open PRs, time ago, ↵ on hover/selected | real | nothing (GET /workspaces/{ws}/tasks: state, repo, PR, owner, time since it moved) |
| palette-030 | Rows | The user's own tasks | Every conversation of the signed-in user joins the task list and opens in the chat | real (GET /agent/conversations; not in the design as such) | nothing |
| palette-031 | Rows | Repository row | Mono name, description, "9 open" | real | nothing (GitHub's repos plus the workspace's and every task's; description, open task count) |
| palette-032 | Rows | Person row | Avatar, name, "Admin · Payments" | real | nothing (GET /workspaces/{ws}/members for owners and admins: name, role or custom role, group, email; everyone else sees the board's names and groups) |
| palette-033 | Rows | Setting row | Gear or shield icon (security pages), title, where it lives ("Admin console · Security") | real (links to the built pages) | nothing |
| palette-034 | Rows | Command row | Icon, title, subtitle, shortcut key hint, red "danger" style for Stop | real (client only) | nothing |
| palette-035 | Keyboard | Up / Down | Move the selection, wrapping at both ends; the selected row scrolls into view | real (client only) | nothing |
| palette-036 | Keyboard | Enter | Opens or runs the selected row | real (client only) | nothing |
| palette-037 | Keyboard | ⌘↵ / Ctrl ↵ | Starts what you typed as a task, whatever row is selected | real | nothing (as palette-028) |
| palette-038 | Mouse | Hover and click | Moving over a row selects it and updates the preview; click opens it | real (client only) | nothing |
| palette-039 | Preview | Nothing selected | "Tip: Type what you want done. If nothing matches, a sentence becomes a task. The palette picks the repository from your words and names the branch for you." | real (client only) | nothing |
| palette-040 | Preview · new task | Card | "New task" kind, the sentence as a title (first letter capitalised), Repository (+ "Guessed from …" in italics), From "main", Branch with a blinking caret | real | nothing (From: the repository's default branch from GitHub) |
| palette-041 | Preview · new task | "Start task ⌘↵" button | Disabled while the text is empty; "or keep typing" | real | nothing (as palette-028) |
| palette-042 | Preview · new task | The four agents | Planner "Reads billing-api and splits the work" (lit), Coder "Makes the change in a private sandbox", Tester "Runs the tests and tries to break it", Reviewer "Reads every line before you see it"; note "Nothing reaches billing-api until you open the pull request." | differs (the four agents are real separate runs; "Nothing reaches <repo> until you open the pull request" is not: the Reviewer pushes the task's own branch first) | as onboarding-068 |
| palette-043 | Preview · task | Card | State tag, title, one-line summary, Repository, Branch, Owner, Group, Changes (+/−), Pull request | real | nothing (state, title, first summary line or current step, repo, branch, owner, group, +/−, PR) |
| palette-044 | Preview · task | Agents | One line per agent with its state (Working, Done, Waiting for an answer, Not started); faded when not on the task | real | nothing (each agent's state from conversations.team_state; "Waiting for an answer" on the agent whose question is open) |
| palette-045 | Preview · task | "Open task" / "Open the review" | Opens the task (or the review when ready) | real | nothing (/chat/{id}, or /review/{id} when ready for review) |
| palette-046 | Preview · task | "Share" | Opens the share page | real | nothing (POST /workspaces/{ws}/tasks/{id}/shares, then /share/{id}) |
| palette-047 | Preview · repository | Card | Language, Open tasks, Setup commands ("pnpm install · pnpm test"), Sandbox "Ready" tag | real | setup commands per repository from environments (shows "Set on the Environments page"); language from GitHub; Sandbox tag from GET /status/summary's sandbox component |
| palette-048 | Preview · repository | Sparkline | "Merged by agents, last 6 weeks (sample)" bar sparkline | real | nothing (merged tasks per week over the last 6 weeks, from when each moved to merged) |
| palette-049 | Preview · repository | "Start a task here" | Pushes the nested "start a task in this repository" page | real (client only) | nothing beyond palette-053 |
| palette-050 | Preview · repository | "Environment" | Opens environments | real (link to /environments) | nothing |
| palette-051 | Preview · person | Card | Big avatar, name, "Admin in Payments · meera@kirana.example", "Working on" list of their open tasks with state icons (or "No open tasks") | real | nothing (members or the board's people, and their open tasks from the live list) |
| palette-052 | Preview · person | "See on the board" / "Profile" | Open the board and the members page | real (links to /board and /admin/members) | board filtered to that person (?person=) and member detail route |
| palette-053 | Nested page | Start a task in a repository | From "Start a task in <repo>" or "Start a task here": section "Start a task in billing-api" with a forced new-task row ("Describe the task for billing-api…" until you type, then "Start: "…"" with "new branch lc/…"), then "Recent in billing-api" (up to 4 tasks) | real (client only) | nothing beyond palette-028 |
| palette-054 | Preview · setting | Card | Where it lives, title, description, "Who can change it" (Owners, Owners and admins, Admins and leads, You), Open ↵ | real (who-can-change is fixed text; admin-only entries hidden for others) | who can change each setting from the role model |
| palette-055 | Settings list | Twelve settings | Members and roles, Groups, Single sign-on and SCIM, Agent and repository policies, Audit log, Billing and budgets, Environments and secrets, Network allowlist, Integrations, Model providers, Notifications, Agents and instructions, each with search keywords | real | nothing (members, SSO, policies, audit and billing hidden unless you are an owner or admin) |
| palette-056 | Nested page | Switch workspace | "Your workspaces": Kirana Labs ("Team · 48 members · you are the owner", check mark; choosing it just closes) and Personal ("Pro · just you", opens the main window); "More": Create a workspace | real | nothing (GET /workspaces: name, plan, members, your role; choosing one switches via POST /workspaces/{id}/switch) |
| palette-057 | Preview · workspace | Card | Team: "6 groups · 6 repositories", "1,180 of 12,000 hours used this month"; Personal: "Your own tasks and repositories. Nothing here is shared with Kirana Labs." | real (groups, repositories and members; the hours line is not shown) | monthly hours used and pool from billing/metering (billing is BLOCKED) |
| palette-058 | Nested page | "Create a workspace" | Opens the create-workspace flow | differs (design opens onboarding.html; built opens /workspace/new) | nothing |
| palette-059 | Commands | "Start a task in <repo>" × 6 | One per repository; opens the nested page for it | real | nothing (one per repository, up to six, most used first) |
| palette-060 | Commands | "Open the review for #248 / #247" | Open those reviews | real | nothing (the first two tasks ready for review, opening /review/{id}) |
| palette-061 | Commands | "Switch workspace" ⌘⇧O | Pushes the workspace page | real (client only) | nothing beyond palette-056 |
| palette-062 | Commands | "Invite people to Kirana Labs" | Opens members | real (link to /admin/members) | nothing |
| palette-063 | Commands | "Share this task" | "A read-only link for people in Kirana Labs"; opens the share page | real | nothing (offered only on a task page; POST …/shares) |
| palette-064 | Commands | "Switch light or dark" ⌘⇧L | Toggles the theme and stores lc-theme, the same setting as every screen | real (client only) | nothing |
| palette-065 | Commands | "Go to inbox" (G I) | "3 things waiting on you"; opens the inbox | real | nothing (GET /workspaces/{ws}/inbox/count) |
| palette-066 | Commands | "Go to the board" (G B), "Go to analytics" (G A), "Open the admin console" | Open those pages | real | nothing (admin console hidden unless you are an owner or admin) |
| palette-067 | Commands | Shortcut hints work as shortcuts | ⌘⇧O, ⌘⇧L, G I, G B, G A are shown on the rows | missing (shown as hints only, in the design and the app; pressing them outside the palette does nothing) | global key handlers in the app layout for each shown shortcut |
| palette-068 | Commands | "Stop the agents on this task" | "Add UPI payments at checkout · work so far is kept"; preview box "You'll be asked to confirm. Nothing is deleted."; pushes a confirm page | real | nothing (offered only on a task page whose lead run is queued or running, from GET /agent/conversations/{id}/team) |
| palette-069 | Nested page | Stop confirmation | "Stop the agents on "Add UPI payments at checkout"?": "Stop 2 working agents" (Coder and Tester stop now. Files and the thread are kept, and you can resume later) and "Keep them working" (go back) | real | nothing (the busy agents' names and count from team_state) |
| palette-070 | Nested page | "Stop 2 working agents" | Closes the palette; the task's top bar says "Stopped", the agents' pulses stop; toast "Stopped the Coder and Tester. Work so far is kept." | real | nothing (POST /agent/runs/{id}/cancel on the lead run; the task's team view refreshes) |
| palette-071 | Preview · command | Card | "Command" kind, title, subtitle, Shortcut, Run ↵ | real (client only) | nothing |
| palette-072 | State · offline | "Search is offline" | Red line "Search is offline, so tasks, repositories and people won't show. Commands and settings still work." with Retry; only commands and settings are listed; scope counts hidden | real | nothing (shown when the task and chat lists both fail; the preview state still shows it) |
| palette-073 | State · offline | "Retry" | Shows "Retrying…", after 0.7 s full results return | real | nothing (refetches both lists) |
| palette-074 | State · loading | Skeleton | Six fading skeleton rows, a skeleton preview, the typing spinner on | real | nothing (shown while the task list loads with words typed; the preview state still shows it) |
| palette-075 | State · closed | Closed | Palette closes; toast "Press ⌘K or / to open search" | real (client only) | nothing |
| palette-076 | Preview tool | "Preview a state" menu in the footer | Suggestions, Searching "billing", A sentence becomes a task (types the sentence letter by letter), Nested page: switch workspace, No results, Search offline, Loading results, Palette closed | real (client only; in the app also ?palette=<state> on any page) | nothing (design-review tool) |
| palette-077 | Footer | Key hints | "↑ ↓ move", "↵ open", "⌘↵ start as a task", "tab filter", "> commands · @ people · # pull requests" | real (client only) | nothing |
| palette-078 | Phone | Full-screen palette | On ≤820 px it fills the screen with no corners; the preview pane hides except for a new-task row, where it sits under the list (max 42% of the height); footer hints hide | real (client only) | nothing |
| palette-079 | Theme | Dark mode | Scrim, dialog, rows and preview have dark values | real (client only) | nothing |
| palette-080 | Motion | Reduced motion | No transitions; the typing preview types instantly | real (client only) | nothing |
| palette-081 | Loading | Loaded on first open | The palette's code loads the first time it opens, then stays mounted | real (client only; app only) | nothing |
| palette-082 | Data | Tasks | 14 team tasks across 6 repositories and 9 owners | real | nothing (sample tasks only in the preview states) |
| palette-083 | Data | Repositories | 6 repositories with description, language, open count, setup commands and 6-week merge history | real | nothing (sample repositories only in the preview states) |
| palette-084 | Data | People | 10 members with role, group and email | real | nothing (sample people only in the preview states) |

## Server work this page needs
- GET /workspaces/{ws}/search?q=&scope= (tasks, repos, people, settings) with per-scope counts, or full lists small enough to index in the browser
- GET /workspaces/{ws}/tasks (state, repo, branch, owner, group, agents, PR, diffstat, summary), /repos (description, language, open tasks, setup, sandbox status, weekly merges), /members (role, group, email)
- POST /workspaces/{ws}/repos/guess {text} (or client keywords from the real repo list)
- Start a task straight from the palette: POST /agent/conversations + POST /agent/runs (exist) with repo, branch and workspace_id
- Stop agents: POST /agent/runs/{id}/cancel (exists), offered only on a task page with a running run
- GET /workspaces + POST /workspaces/{id}/switch; monthly hours used vs pool for the workspace preview
- Inbox count for "Go to inbox"; open review requests for "Open the review for #N"
- Task share link (POST /tasks/{id}/share)
- Role model (workspace_members.role) to hide admin-only settings and commands
- Global key handlers for ⌘⇧O, ⌘⇧L, G I, G B, G A (client)

## Counts
real: 42 · real (client only): 37 · sample: 0 · simulated: 0 · missing: 1 · differs: 4 · total: 84
