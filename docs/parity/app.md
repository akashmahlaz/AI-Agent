# Main window (app.html → /chat and /chat/$id)

The heart of the product: a sidebar of running, ready and finished tasks; a task thread where a "team" of four agents (Planner, Coder, Tester, Reviewer) thinks, reads files, runs tests and edits code in collapsed tool rows; a composer with repository and branch pickers; and a review side panel to check the changes before opening a pull request. The special moment is the live turn: "Thinking… 3s" shimmers, becomes "Thought for 3s", a tool row spins with a ticking timer and then turns into "Edited src/order/Success.tsx and 1 more", the reply streams in word by word with a caret, and the moment it ends the sidebar row flips from a spinner to a green dot, the team's pulses stop and "Worked for 13m 52s" closes the exchange.

**About the team.** The design draws four separate agents that split the work ("one coder on UI, one on API, a tester on country edge cases"), two of them busy at once, each signing its own turn, and a Reviewer that leaves notes on diff lines. Today the server runs ONE agent per run. `web/src/app/team.ts` credits each block of that one agent's reply to a role by what the block is (reasoning → Planner, file tools → Coder, `exec` → Tester, closing summary and `publish_changes` → Reviewer). So the letters, colors, "who" lines and the busy pulse are labels on one agent, never two at once, and "@mention an agent" cannot address anyone. The server does have `spawn_subagent` (a child agent with a label), but the web app drops its `subagent-*` events. Lines marked "team" below carry this.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| app-001 | Layout | Three-column grid | 264px sidebar, main column, review panel that slides open on the right | real (client only) | nothing |
| app-002 | Theme | Light and dark tokens | Full light and dark palettes (`html.dark`), incl. agent tag colors and diff colors | real (client only) | nothing |
| app-003 | Theme | Theme switch | Moon button in the user row toggles dark mode; saved in localStorage `lc-theme` and restored on load | real (client only) | Optional: save theme on the account (PUT /me/preferences) so it follows the user across devices |
| app-004 | Sidebar | Brand | Logo mark + product name, links to the home page | real | nothing |
| app-005 | Sidebar | New task button | "New task ⌘K" button opens the empty New task state | real (client only) | nothing (links to /chat) |
| app-006 | Sidebar | ⌘K shortcut | ⌘K / Ctrl+K anywhere opens New task | differs | App's ⌘K opens the command palette (palette.html design), not New task. Decide which design wins; if both, give New task its own shortcut |
| app-007 | Sidebar | Search tasks button | "Search tasks" row (no handler in the design) | differs | App opens the ⌘K palette, which searches tasks in memory. Server-side search for many tasks: GET /agent/conversations?q= (title + message text) |
| app-008 | Sidebar | Group "Running" with count | Header "Running 3": tasks with a run going | real | nothing (from /admin/logs run status, polled every 4s while one runs) |
| app-009 | Sidebar | Group "Ready for review" | Tasks whose work is done and not yet a PR | real | Heuristic today (repo task, no PR found, changes not known empty). Needs a stored task state: conversations.state ('running','ready','pr_open','merged','closed') set by the runner and by GitHub webhooks |
| app-010 | Sidebar | Group "Earlier" | Merged and older tasks | real | Same task state as app-009 |
| app-011 | Sidebar | Running row | Spinner (staggered animation), title, "kirana-app · 4 agents", elapsed "12m" | differs | Spinner, title, repo and elapsed are real; "· 4 agents" is not shown (team is labels on one agent). Needs a real agent count per task once separate agents exist (runs.agents or a run_agents table) |
| app-012 | Sidebar | Ready row | Green dot, title, repo, "+186 −12" in green/red | real | Counts only appear for tasks opened this visit (from cached /changes). Needs counts in the list: conversations.added/removed (updated after each run) returned by GET /agent/conversations |
| app-013 | Sidebar | Merged row | Purple merge icon, "kirana-app · merged", age "2d" | differs | App shows the merge icon whenever a PR link exists and the line says "pull request #N"; it never knows "merged". Needs PR state from GitHub (pull_request webhook or poll GET /repos/{o}/{r}/pulls/{n}) stored on the task |
| app-014 | Sidebar | Selected row | Current task highlighted (`.task.on`) | real | nothing |
| app-015 | Sidebar | Task click | Opens the task's thread; closes the phone drawer | real | nothing |
| app-016 | Sidebar | Task list data | All task titles, repos, times | real | GET /agent/conversations (exists) |
| app-017 | Sidebar | Live flip on finish | When the live run ends, the row's spinner becomes a green dot and its time becomes "now" | real | nothing (queries refetch when the run ends) |
| app-018 | Sidebar | User row | Avatar initial, name "Akashdeep", plan line "Pro · 3 agents free" | sample | Name and initial are real (GET /auth/me). Plan line is hard-coded: needs billing plan + free agent allowance (GET /billing/plan) |
| app-019 | Sidebar | Settings link | Gear in the user row opens Settings | real | nothing |
| app-020 | Sidebar | Scrolling list | Task list scrolls on its own; header and user row stay | real (client only) | nothing |
| app-021 | Top bar | Title | Task title (ellipsis when long); "New task" on the empty state | real | GET /agent/conversations/{id} title |
| app-022 | Top bar | Sub line | "kirana-app · lc/upi-checkout · Working 12m" | real | nothing (repo, workBranch, live elapsed) |
| app-023 | Top bar | State word | "Working 12m" ticks; becomes "Ready for review" when the run ends | real | App adds "Pull request #N" and "Updated …" states; fine |
| app-024 | Top bar | Team avatars (team) | P C T R stacked circles, tooltips with role names | real (client only) | Labels only; real per-task team from the server once agents are separate (GET /agent/conversations/{id} → agents[]) |
| app-025 | Top bar | Busy pulse (team) | Pulsing ring on every agent working now (Coder AND Tester at once) | differs | App pulses one role at a time (whoever the current block maps to). Two at once needs real parallel agents: runner that runs several agents per task and emits agent-start/agent-end events with an agent id |
| app-026 | Top bar | Pulses stop on finish | All pulses stop when the run ends | real (client only) | nothing |
| app-027 | Top bar | Review +412 −88 | Toggles the review panel, aria-pressed, totals in green/red | real | GET /agent/conversations/{id}/changes (exists). App shows "Files" instead when there are no changes; fine |
| app-028 | Top bar | Open PR | Dark button, goes to the full review page | real | nothing (links to /review/$id) |
| app-029 | Top bar | Hidden on New task | Team, Review and Open PR and the sub line hide on the empty state | real (client only) | nothing |
| app-030 | Thread | User bubble | Right-aligned bubble, 78% max width (88% on phones) | real | nothing |
| app-031 | Thread | Turn "who" line (team) | Colored letter tag + agent name per turn | real (client only) | Labels on one agent (team.ts roleOf). Needs agent id on every streamed part once agents are real |
| app-032 | Thread | Thinking row | "Thought for 6s" with chevron; click expands the reasoning text with a left rule | real | Duration only known for runs watched live; a stored reply says "Thought" without seconds. Needs reasoning duration saved in parts (reasoning-end with ms) |
| app-033 | Thread | Planner split of the work (team) | Reasoning that splits work across "one coder on UI, one on API, a tester" | missing | The planner cannot hand work to other agents. Needs a real planner → worker hand-off (runner spawns Coder/Tester agents with sub-tasks; spawn_subagent is a start) |
| app-034 | Thread | "Read 23 files in src/checkout" | Consecutive reads collapse into one row with count, common folder, duration "2s", 2-line tail of paths "+19 more" | real | nothing (read_file runs grouped; duration only for live runs, see app-046) |
| app-035 | Thread | Reads row expanded | Click shows the full path list, "… 13 more" | real | App lists every path (no "… N more" cut); fine |
| app-036 | Thread | Plan checklist | List with green checks: "Order methods by shipping country", …; a `.wait` style for steps not done yet (grey) | missing | No plan block in app or server. Needs an `update_plan` tool (steps with status pending/in_progress/done) emitting plan events, stored in parts, drawn as this checklist and updated live |
| app-037 | Thread | Command row | "Ran **pnpm test checkout**" with terminal icon, "38s" | real | nothing (exec tool) |
| app-038 | Thread | Command tail | Two-line tail; "✓" and "Tests 212 passed" in green | differs | App shows the tail in grey only; no green pass/fail colouring. Client-only: colour ✓/passed/failed lines |
| app-039 | Thread | Command expanded | Full output in a mono box, max 240px, scrolls | real | nothing |
| app-040 | Thread | Agent prose | Paragraphs with inline `code` | real | nothing (Markdown) |
| app-041 | Thread | Diff card | "Edited 9 files +412 −88", first three files with counts, "+6 more files", Review button | real | Built from the tools' own inputs (apply_patch); a write_file shows "written" without counts. Exact counts per turn need a per-run diff from the workspace (GET /agent/runs/{id}/changes) |
| app-042 | Thread | Diff card Review | Opens the review panel | real | App also selects that file; fine |
| app-043 | Thread | "Worked for 12m 40s" | Centered rule with the exchange's duration | real | nothing (from message times) |
| app-044 | Live turn | Thinking shimmer | "Thinking… 1s" shimmer, counts up every second | real | nothing (reasoning-start/delta) |
| app-045 | Live turn | Thinking → Thought | Shimmer stops, reads "Thought for Ns" | real | nothing |
| app-046 | Live turn | Live tool row | Spinner in place of the icon, "Editing **src/order/Success.tsx**", duration counts up | real | nothing (tool-call-start/update; Elapsed) |
| app-047 | Live turn | Live tool tail | Shows the added lines "+ <Row …>" while it edits | real | Tail appears once the patch input arrives; fine |
| app-048 | Live turn | Tool done | Spinner becomes the pencil icon; label "Edited … and 1 more"; timer stops | real | nothing (tool-call-output-available + pastTenseMessage) |
| app-049 | Live turn | Streamed text with caret | Reply types in word by word with a blinking caret; inline code rendered | real | nothing (text-delta, throttled to ~2 frames) |
| app-050 | Live turn | Auto-scroll | Thread follows the bottom while things stream | real | App stops following if the user scrolled up; fine |
| app-051 | Live turn | Finish | "Working" → "Ready for review", sidebar row flips, pulses stop, "Worked for 13m 52s" appended | real | nothing |
| app-052 | Live turn | Durations kept | Finished rows keep "2s", "38s", "Thought for 6s" | differs | Durations are only in memory for runs watched live; reloading loses them. Needs tool and reasoning ms stored in message parts (runner adds ms on tool-call-output-* and reasoning-end) |
| app-053 | Run states | Waiting for the run to start | (not drawn in app.html) | real | App shows "Thinking…" or the server's progress text ("Cloning owner/repo…") |
| app-054 | Run states | Cancel | (not drawn) Send turns into Stop while running; Escape also stops | real | POST /agent/runs/{id}/cancel (exists). Cancelled reply shows no "Stopped" marker: add a "Stopped by you" line on run-cancelled |
| app-055 | Run states | Error | (not drawn) Red error line in the turn; retry button kept in view | real | nothing (stream-error, run-failed) |
| app-056 | Run states | Warning | (not drawn) Amber line, e.g. output token limit | real | nothing (warning event) |
| app-057 | Run states | Question card / waiting for an answer | (not drawn) Card with title, message and buttons | differs | Only the server's "Continue working?" (max steps) card exists; Continue sends "Continue from where you stopped."; Stop does nothing more. The agent cannot ask the user a question mid-run. Needs an `ask_user` tool that pauses the run (status 'paused'), emits confirmation, and POST /agent/runs/{id}/respond that resumes it (events.rs already names this endpoint; it does not exist) |
| app-058 | Run states | Compaction | (not drawn) Fold button in the top bar after 12 messages; spinner while it runs; summary card "Summary of earlier messages" | real | POST /agent/conversations/{id}/compact?mode=llm (exists). Progress events are ignored (only the end result); show progress text |
| app-059 | Run states | Pull request opened | (not drawn here) Card "Pull request opened #N · View" | real | nothing (old tasks: publish_changes result; new: the server's data-pull-request note when the review page opens it) |
| app-060 | Run states | Subagent | (not drawn) | missing | Server emits subagent-start/progress/result for spawn_subagent; applyParts ignores them. Draw as a nested turn |
| app-061 | Run states | Reconnect | (not drawn) Stream resumes from last_seq after a dropped connection | real | nothing |
| app-062 | Run states | Copy and retry | (not drawn) Copy reply, Retry on the last turn | real | nothing |
| app-063 | Empty state | Headline and lead | "What should the team build today?" + lead over a blurred glow | real | App swaps the lead for "Connect a model provider to start" when none is connected; fine |
| app-064 | Empty state | Composer centred | The composer moves into the empty state; dock hides | real (client only) | nothing |
| app-065 | Empty state | Placeholder | "Describe a task for the team"; back in a task: "Ask for a change, or @mention an agent" | real (client only) | nothing |
| app-066 | Empty state | Focus | Prompt focused when New task opens | differs | App doesn't focus the box on /chat. Client-only: autofocus |
| app-067 | Empty state | Idea chips | Four ideas; click fills the prompt, focuses and grows it | real (client only) | Ideas are fixed. Optional: ideas from the chosen repo (GET /repos/{name}/suggestions) |
| app-068 | Composer | Textarea | Grows with text up to 200px | real (client only) | nothing |
| app-069 | Composer | Enter to send | Enter sends, Shift+Enter new line | real | nothing (IME composing respected) |
| app-070 | Composer | Send | Adds the user bubble and a Planner "Thinking…" turn; clears the box; scrolls down; empty text does nothing | real | POST /agent/runs (exists); new task navigates to /chat/$id?run= |
| app-071 | Composer | Send press | Button scales down on press | real (client only) | nothing |
| app-072 | Composer | Focus glow | Coloured glow fades in behind the composer on focus | real (client only) | nothing |
| app-073 | Composer | @mention an agent (team) | Placeholder invites "@mention an agent" | missing | No mention menu, and mentions mean nothing to one agent. Needs an @ menu of agents and a run option to route the message to that agent (`agent` on POST /agent/runs) once agents are real |
| app-074 | Composer | Repo chip | GitHub icon + repo name + chevron | real | GET /integrations/github/repos (exists). App shows "Connect GitHub" chip when not connected |
| app-075 | Composer | Repo menu search | "Find a repository" filters as you type; "No repository matches" | real | nothing (in memory, first 100) |
| app-076 | Composer | Repo menu rows | Name, owner on the right, check on the current one | real | App adds "· private"; fine |
| app-077 | Composer | Pick a repo | Sets the repo; branch resets to main | real | App resets to the repo's default branch; fine |
| app-078 | Composer | Connect more repositories | Last row, goes to Settings → GitHub | differs | App opens GitHub's app install page (manageUrl) instead of Settings; both reach the same place |
| app-079 | Composer | Repo locked in a task | (design lets you change repo inside a task) | differs | App fixes repo and branch for an open task and offers "Start a new task on another repository". Intentional: a task's workspace is one repo |
| app-080 | Composer | Branch chip | Branch icon + mono branch name | real | GET /integrations/github/branches (exists) |
| app-081 | Composer | Branch menu search | "Find or create a branch" filters; label "Branches in kirana-app" | real | nothing |
| app-082 | Composer | Branch rows | Check on current, "default" beside main | real | nothing |
| app-083 | Composer | Create branch | Typing a new name shows "Create branch **x** from main"; empty box shows "Type a name to create a new branch" | real | Branch is made on GitHub when the work is published (work_branch); fine |
| app-084 | Composer | Enter in branch box | Picks the create row, else the first match | real | nothing |
| app-085 | Composer | Created branch listed | A created branch joins the list | real (client only) | nothing |
| app-086 | Composer | Close menus | Click outside or Escape closes; only one menu open at a time; menus pop up with a short animation | real (client only) | nothing |
| app-087 | Composer | Team · 4 chip (team) | Chip (no handler in the design) | real (client only) | App opens a popover listing the four roles. Needs real per-task team choice (add/remove agents, pick models per agent) once agents are separate |
| app-088 | Composer | Effort chip | "Auto · High effort" (no handler in the design) | real | App opens model + effort menu; choice saved in localStorage `lc-effort`; sent as model and reasoning_level |
| app-089 | Composer | Attach | Paperclip (no handler in the design) | real | POST /uploads (exists). App adds drag-drop, paste of screenshots, upload spinner, remove |
| app-090 | Composer | Hint line | "Agents work in a private cloud workspace for each task. Nothing reaches your repository until you open the pull request." | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task) |
| app-091 | Review panel | Slide open | Width animates to min(520px,42vw) | real (client only) | nothing |
| app-092 | Review panel | Header | "Review changes · 9 files" and close | real | App adds a Files/editor button; fine |
| app-093 | Review panel | File tree | Changed files with +/− in colour; selected file highlighted; click selects | real | GET /agent/conversations/{id}/changes (exists) |
| app-094 | Review panel | "+4 more files" | Collapsed rest of the files with their totals | real | nothing (click shows all) |
| app-095 | Review panel | Diff | Mono diff with line numbers, add/del backgrounds, +/− signs | real | nothing |
| app-096 | Review panel | Reviewer note (team) | Inline note under a changed line: "Reviewer · Looks right. I checked …" | differs | App puts the last reply's first paragraph under the first changed block of the first file. A real reviewer note needs a Reviewer agent that reads the diff and saves line comments (table review_comments: conversation_id, path, line, side, body, author_agent) |
| app-097 | Review panel | Footer checks | "✓ 212 tests passed · reviewed" | differs | App reads the last `exec` output for "N passed"; "reviewed" appears when there's a summary, not a real review. Needs a check result per run (tests command, pass/fail counts) and a review status |
| app-098 | Review panel | Review and open PR | Goes to the review page | real | nothing |
| app-099 | Keyboard | Escape | Closes menus, the panel and the phone drawer | real | App: Escape also stops a running reply when nothing else uses it; fine |
| app-100 | Responsive | ≤760px main | Team avatars and Team chip hide; effort label shortens | real (client only) | nothing |
| app-101 | Responsive | ≤520px main | Effort chip hides; Review label hides (counts stay) | real (client only) | nothing |
| app-102 | Responsive | ≤1100px | Review panel becomes a fixed overlay with a shadow | real (client only) | nothing |
| app-103 | Responsive | ≤820px drawer | Sidebar becomes a drawer: menu button opens, X closes, Escape closes | real (client only) | App adds a scrim that closes it and Cmd/Ctrl+B; fine |
| app-104 | Responsive | ≤820px top bar | Branch hides from the sub line; team and Review label hide; tighter paddings | real (client only) | nothing |
| app-105 | Motion | Reduced motion | All animations and transitions off | real (client only) | nothing |
| app-106 | Sample data | Thread content | The UPI checkout story: messages, reasoning, file list, test output, diff | sample | Design content only; the app shows the real task's messages from GET /agent/conversations/{id} |
| app-107 | App extra | Delete task | (not drawn) Trash on a sidebar row with confirm; optimistic | real | DELETE /agent/conversations/{id} (exists) |
| app-108 | App extra | User menu | (not drawn) Activity, Settings, Sign out | real | nothing |
| app-109 | App extra | Workspace switcher and team nav | (from the team designs, not app.html) | sample | Workspaces don't exist on the server: needs workspaces, members tables and endpoints (covered by the org/admin parity files) |
| app-110 | App extra | Files and editor panel | (not drawn) Browse and edit the workspace files | real | GET/PUT /agent/conversations/{id}/files[/content] (exist) |
| app-111 | App extra | GitHub return | (not drawn) After Connect GitHub, refreshes status; shows an error line if it failed | real | nothing |
| app-112 | App extra | Long chats | (not drawn) Thread is virtualised | real (client only) | nothing |

## Server work this page needs
- Stored task state on conversations (running / ready / pr_open / merged / closed) and change totals (added, removed), returned by GET /agent/conversations
- GitHub PR state for each task's PR (pull_request webhook from the GitHub App, or poll) so "merged" is known
- Real separate agents per task (team): runner that runs Planner, Coder, Tester, Reviewer as their own agents, several at once, with agent-start/agent-end events and an agent id on every part; per-task team in GET /agent/conversations/{id}; `agent` option on POST /agent/runs for @mentions
- `update_plan` tool and plan events, stored in parts, for the live plan checklist
- `ask_user` tool + paused run + POST /agent/runs/{id}/respond to resume (confirm today only stores a system message)
- Tool and reasoning durations (ms) saved in message parts
- Reviewer line comments: review_comments table + Reviewer agent that writes them
- Per-run check result (test command, passed/failed counts) and review status
- Per-run diff: GET /agent/runs/{id}/changes
- Server task search: GET /agent/conversations?q=
- Billing plan + free agent allowance: GET /billing/plan
- Done Dec 26: publish_changes pushes only the task's own branch, never the default, starting or a pre-existing branch
- Web only: draw subagent-* events; green/red test tails; "Stopped by you" on cancel; compaction progress text; autofocus on New task; resolve ⌘K (palette vs New task)

## Counts
real: 65 · real (client only): 26 · sample: 3 · simulated: 0 · missing: 4 · differs: 14 · total: 112
