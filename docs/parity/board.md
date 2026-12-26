# Team board (board.html → /board)

The shared board of one team workspace (Kirana Labs): every task anyone in the workspace started this week, in four columns (Running, Needs you, Ready for review, Merged) that the agents move themselves, with filters by person, group, repository and agent, an "Only mine" toggle, a text filter, a list view, and a side panel for one task (agents, thread summary, files, comments with @mentions, reassignment, answering an agent's question). The special moment is the live board: each running card's step line ticks over every couple of seconds, minutes count up, and on their own a card glides (FLIP animation) from Running to Ready for review ("Tester finished Fix the flaky login test") and another drops into Needs you with a glow ("Planner on Retry failed webhooks has a question for Priya"), each with a toast. Answering a question in the panel sends the card back to Running the same way.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| board-001 | Sidebar | Shared team sidebar | Workspace switcher and its menu, New task, Search, team nav (Inbox badge, Board, Automations, Analytics), the user's task list, me row with theme and settings | differs (see org-001 … org-024, listed once there) | see org.md |
| board-002 | Sidebar | Board marked current | "Board" nav item highlighted with aria-current=page | real (client only) | nothing |
| board-003 | Top bar · phone | Menu button | On ≤820 px opens the sidebar drawer | real (client only) | nothing |
| board-004 | Top bar | Title "Board" | Page title | real | nothing |
| board-005 | Top bar | Subtitle, no filters | "Kirana Labs · 19 tasks this week across 6 groups": workspace name, task count, group count | real | nothing (workspace name, task count and group count from GET /workspaces/{id}/tasks) |
| board-006 | Top bar | Subtitle, filtered | "Showing N of M tasks" while any filter is on | real (client only) | nothing |
| board-007 | Top bar | Subtitle, loading / empty | "Loading everyone's tasks…" during the skeleton; "Kirana Labs · no tasks yet" when empty | real (client only) | nothing |
| board-008 | Top bar | "Live · cards move when the agents do" pill | Breathing green dot; tooltip "The board updates itself as agents work"; text hidden on phones | real | nothing (the live channel GET /workspaces/{id}/events; the banner shows when it drops) |
| board-009 | Top bar | Board / List view switch | Segmented control; switches the stage between columns and the grouped table; keeps filters | real (client only) | nothing (optionally remember the choice in user_preferences) |
| board-010 | Top bar | "Preview a state" menu (⋯) | Lists Live board, Loading, No tasks yet, Filters match nothing, Live updates lost; also opens a state from the URL (#state in design, ?state= in the app) | real (client only) | nothing (design-review tool; keep behind a dev flag or remove at launch) |
| board-011 | Filters | Person filter | Dashed button "Person ▾"; popover "Owner" with a checkbox per member (avatar, name, "you" on self) and a count of tasks each; selected count badge on the button; button turns solid when active | real | nothing |
| board-012 | Filters | Group filter | Popover "Group": Payments, Storefront, Platform, Mobile, Data, Security with task counts | real | nothing (a task's group is its owner's first group) |
| board-013 | Filters | Repository filter | Popover "Repository": the six repositories (mono font) with task counts | real | nothing (workspace_repos) |
| board-014 | Filters | Agent filter | Popover "Agent working on it": Planner, Coder, Tester, Reviewer "working now" with counts; keeps tasks where that agent is busy now | real | nothing (team_state per task, kept by the runner) |
| board-015 | Filters | Popover behaviour | One popover at a time; click outside or Escape closes; clicks inside don't close it; on phones it pins full width under the bar | real (client only) | nothing |
| board-016 | Filters | "Only mine" toggle | Pressed state; keeps tasks owned by the signed-in person | real | nothing |
| board-017 | Filters | Text filter | "Filter by title or branch" box: matches title, branch and repository as you type; hidden on phones | real (client only) | nothing (filters the loaded week; GET …/tasks?q= exists for more) |
| board-018 | Filters | "Clear filters" link | Shows only while any filter is on; clears all filters, the toggle and the text box | real (client only) | nothing |
| board-019 | Filters · phone | Filter bar scrolls sideways | On ≤820 px the bar doesn't wrap; scrolls horizontally with the scrollbar hidden | real (client only) | nothing |
| board-020 | Columns | Four columns | Running ("Agents are working on these"), Needs you ("An agent is waiting on a person"), Ready for review ("Tests passed. Waiting on a reviewer"), Merged ("Last 7 days"); each with its icon (spinner, orange dot, green dot, merge icon) and a count | real | nothing (stored task state: running, needs_you, ready_for_review/pr_open, merged) |
| board-021 | Columns | Needs you column tint | Warm gradient behind the Needs you column (light and dark versions) | real (client only) | nothing |
| board-022 | Columns | Empty column | Dashed box "Nothing here"; in Needs you "Nobody is blocking an agent right now" | real (client only) | nothing |
| board-023 | Card | Title | Task title, 2 lines max | real | nothing |
| board-024 | Card | Repository · branch · age | "kirana-app  lc/upi-checkout  12m" in mono, branch ellipsised | real | nothing |
| board-025 | Card · Running | Live step line | Spinner + "Coder · editing src/order/Success.tsx"; ticks to the next step every 2.2 s (45% chance per card) with a slide-in | real | nothing (the current step line, updated live from the runner; the design cycles through sample steps) |
| board-026 | Card · Needs you | Agent's question | Warm box with the asking agent's badge (P/C/T/R) and its question text | real | nothing |
| board-027 | Card · Ready for review | Checks line | Green tick + "212 tests · Reviewer approved · #248" (or "review requested from you", "2 Reviewer notes") | real | nothing (Tester's recorded checks and the Reviewer's verdict) |
| board-028 | Card | Owner | Avatar + first name | real | nothing |
| board-029 | Card | Agent team stack | Overlapping P/C/T/R badges for the agents on the task; busy ones pulse with a ring; hidden on Merged cards | real | nothing |
| board-030 | Card | Changes | "+412 −88" in green/red; "no changes yet" when none; "#239" on Merged cards | real | nothing |
| board-031 | Card | Hover and selected | Hover lifts the border and shadow; the open card has a dark outline (picked) | real (client only) | nothing |
| board-032 | Card | Open by click or Enter | Click or Enter on a focused card opens the side panel; cards are focusable buttons | real (client only) | nothing |
| board-033 | Card | Minutes count up | Every 60 s each non-merged card's age goes up by a minute | real (client only) | nothing (from server timestamps) |
| board-034 | Live | Card moves Running → Ready for review | After 6.5 s "Fix the flaky login test" becomes ready (PR #252, "64 tests, 5 runs in a row · Reviewer approved", all agents done, a summary line added), glides to its new column with FLIP and glows on arrival; toast with green dot "Tester finished Fix the flaky login test. It moved to Ready for review." | real | nothing (cards glide and toast when the live channel reports the move) |
| board-035 | Live | Card moves Running → Needs you | After 15 s "Retry failed webhooks" gets a Planner question with two options and drops into Needs you with the glow; toast "Planner on Retry failed webhooks has a question for Priya." | real | nothing |
| board-036 | Live | Open panel follows a move | If the moved card's panel is open it re-renders with the new state | real (client only) | nothing |
| board-037 | Live | Reduced motion | No FLIP glide, no glow; scripted moves come 3× sooner; smooth scrolls become instant | real (client only) | nothing |
| board-038 | List view | Grouped table | Columns Task (title + repo · branch), Owner (avatar + name), Group, Now, Agents, Changes, Updated; one header row per state with icon and count; empty states skipped | real | nothing |
| board-039 | List view | "Now" column | Running: spinner + current step; Needs you: orange dot + "Planner asked a question"; Ready: "PR #248 · 212 tests · Reviewer approved"; Merged: "Merged · #239" | real | nothing |
| board-040 | List view | Row open / selected | Click or Enter opens the panel; selected row is tinted; header row sticks while scrolling | real (client only) | nothing |
| board-041 | List view · phone | Columns trimmed | On phones Group, Now, Agents and the owner's name are hidden; titles cut at 200 px | real (client only) | nothing |
| board-042 | Phone | Column tabs | Pill tabs above the stage, one per column with its count; tapping scrolls to that column (or to that group's header in list view) | real (client only) | nothing |
| board-043 | Phone | Swipe between columns | Columns are 86 vw wide with scroll snap; swiping updates which tab is on | real (client only) | nothing |
| board-044 | Panel | Open and close | Slides in from the right (full screen on phones); close button, Escape closes, closing clears the selection | real (client only) | nothing |
| board-045 | Panel | State tag | "Running" (spinner), "Needs you", "Ready for review", "Merged" | real | nothing |
| board-046 | Panel | Title | Task title | real | nothing |
| board-047 | Panel | "Review PR #N" button | Only for Ready for review; opens the review | real | nothing (opens /review/{task}) |
| board-048 | Panel | "Open task" button | Opens the task's thread | real | nothing (opens /chat/{task}) |
| board-049 | Panel | "Share" / "View summary" | "Share" on open tasks, "View summary" on merged ones; opens the shared page | real | nothing (makes a 7-day share link, POST /workspaces/{id}/tasks/{tid}/shares, and opens it) |
| board-050 | Panel · Needs you | "Waiting on a person" box | Agent badge, "Reviewer asked 25m ago", the question, one button per option | real | nothing |
| board-051 | Panel · Needs you | Answer an option | Adds your answer and the agent's "Thanks. Carrying on with that." to comments; the task goes back to Running with "Agent · picking the task back up" as its step; the card glides back (FLIP); toast "Reviewer got your answer and is working again" | real | nothing (POST /agent/runs/{id}/respond resumes the agent; the design's canned "Thanks" comment is not added) |
| board-052 | Panel · details | Owner with Reassign select | Avatar + select of every member ("(you)" on self); changing it updates the card, adds activity "You reassigned it from Aiko Tanaka to Leila Haddad · now", toast "Reassigned to Leila Haddad. It's in their inbox now." | real | nothing (PATCH /workspaces/{id}/tasks/{tid}, activity row, inbox item for the new owner) |
| board-053 | Panel · details | Group | Task's group | real | nothing |
| board-054 | Panel · details | Repository and branch | Mono text | real | nothing |
| board-055 | Panel · details | Changes | "+412 −88" or "no changes yet" | real | nothing |
| board-056 | Panel · details | Pull request | "#248 · open" or "· merged" when the task has one | real | nothing (PR number and state kept current from GitHub: webhook, else a poll every 2 minutes) |
| board-057 | Panel | Agents section | One row per Planner, Coder, Tester, Reviewer: badge, name, status ("Not on this task", "Done" with tick, "Working · editing src/order/Success.tsx" with spinner, "Waiting for your answer"); rows not on the task are faded | real | nothing |
| board-058 | Panel | Thread summary | Bullet list of what each agent did; "Read the thread" link | real | nothing (the Reviewer's summary bullets) |
| board-059 | Panel | "Read the thread" link | Opens the task thread | real | nothing |
| board-060 | Panel | Files changed | Up to four rows "path +added −removed", last row "+6 more files" | real | nothing |
| board-061 | Panel | Comments and activity timeline | Activity lines (start, reassign) with an icon and time, then comments with avatar or agent badge, name, time and text; @mentions shown in blue | real | nothing |
| board-062 | Panel | Comment box | Auto-growing textarea (max 140 px), placeholder "Comment, or @mention a teammate or an agent", hint "Agents read comments that mention them", Comment button; ⌘/Ctrl+Enter sends; an empty send just refocuses | real | nothing |
| board-063 | Panel | @mention autocomplete | Typing "@" opens a "Mention" list (agents and members, up to 6, matched on name start or any word), each with badge or avatar and "agent" or the person's group; ArrowUp/Down move, Enter or Tab picks, Escape closes the list without closing the panel; click picks | real | nothing (members from the server) |
| board-064 | Panel | New comment appears | The comment slides into the timeline at once | real (client only) | nothing beyond board-062 |
| board-065 | Panel | @agent mention gets a reply | Mentioning @Coder (etc.) adds the agent's reply "On it. I'll reply here when it's done." after about a second | real | nothing (the agent works the comment in the task; its reply is posted back as a comment) |
| board-066 | Panel | @person mention notifies | Mentioning a person shows toast "Leila Haddad will see this in their inbox" | real | nothing (inbox item for the person) |
| board-067 | State · loading | Skeleton | Four columns of 2–3 shimmering card skeletons; shown for 0.45 s on first load | real (client only) | shown while GET /workspaces/{ws}/tasks loads |
| board-068 | State · empty | "Your team's work will show up here" | Glow statebox with board icon, explanation of the four columns, buttons "Start the first task" and "Invite your team"; tabs hidden; live updates stop | real | nothing (shown when the workspace has no tasks) |
| board-069 | State · empty | "Start the first task" | Opens a new task | real (link to /chat) | nothing |
| board-070 | State · empty | "Invite your team" | Opens members | real (link to /admin/members) | nothing |
| board-071 | State · no match | "No tasks match these filters" | Statebox with search icon, "Try fewer filters, or look at a longer time range in Analytics.", "Clear filters" button; preview sets the text filter to "kubernetes" | real (client only) | nothing |
| board-072 | State · error | "Live updates lost" banner | Warning banner "Live updates stopped 2 minutes ago. Cards may be out of date. Agents keep working while we reconnect." with Reconnect; cards fade to 60% and spinners pause; live ticking stops | real | the banner's "2 minutes ago" is fixed text |
| board-073 | State · error | Reconnect | Button shows "Reconnecting…", after 1.2 s the banner goes, cards return, live resumes, toast "Live again. 2 cards moved while you were away." | real | the toast's "2 cards moved" is fixed text |
| board-074 | Toasts | Toast | Bottom-centre toast, plain or with a green/orange dot, 2.6 s (3.6 s for moves) | real (client only) | nothing |
| board-075 | Theme | Dark mode | Every colour has a dark value (cards, tints, tags, agent badges); follows lc-theme | real (client only) | nothing |
| board-076 | Data | Week of team tasks | 19 tasks across 11 people, 6 groups and 6 repositories, with steps, questions, summaries and files | real | nothing |
| board-077 | Data | Who can see the board | Everyone in the workspace sees everyone's tasks | real | nothing (members only; non-admins see their own and their groups' tasks; the live channel follows the same rule) |

## Server work this page needs
- `workspaces`, `workspace_members` (role, group), `groups`, `group_members` tables; GET /workspaces/{ws}, /members, /groups, /repos
- Workspace scope on tasks: conversations.workspace_id, owner_id, group_id, state, merged_at, pr_number, diffstat, checks summary, summary bullets
- GET /workspaces/{ws}/tasks?since=7d&q= (board list, with filters) and ?changed_since= (catch-up after reconnect)
- Real separate agents per task (Planner, Coder, Tester, Reviewer) with status and current step: run_agents or agent field on run_events
- Live channel GET /workspaces/{ws}/events (WebSocket or SSE): task.moved, task.step, task.needs_person, comment.created
- Agent questions as workspace items: pending_confirmations + options + asking agent; POST /workspaces/{ws}/tasks/{id}/answer that resumes the run
- PATCH /workspaces/{ws}/tasks/{id} {owner_id} with permission check, activity row and inbox item
- `task_comments`, `task_activity` tables; GET/POST /workspaces/{ws}/tasks/{id}/comments; mentions → inbox_items; @agent mention → POST /agent/conversations/{id}/messages and reply posted as a comment
- Task share links (see share.md)
- GitHub: PR number, state and merged_at per task (GitHub App webhook)
- Test results (passed/failed count) and Reviewer outcome stored per task

## Counts
real: 49 · real (client only): 27 · sample: 0 · simulated: 0 · missing: 0 · differs: 1 · total: 77
