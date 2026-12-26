# Agents (agents.html → /agents)

Where the team that works every task is set up: the four built-in agents in hand-off order (Planner → Coder → Tester → Reviewer) with their model route, effort and one guard each; custom specialist agents that join when files match, always, or when mentioned; skills agents load when a task fits; and each repository's AGENTS.md rules. The special moment is the AGENTS.md editor: as you type, the preview parses each rule, tags which agents read it (by section), adds the locked workspace policy, flags vague or too-short rules, counts rules per agent, and hovering a rule lights the agents that read it (and hovering an agent lights its rules). Saving opens a pull request instead of changing anything directly.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| agents-001 | Chrome | Workspace switcher button and menu | Kirana Labs · Team; Kirana Labs (48 members) and Personal | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| agents-002 | Chrome | Create a workspace / Admin console items | Links; "Owners and admins" | real | hide admin item by workspace_members.role |
| agents-003 | Chrome | Menu dismiss | Outside click and Escape | real (client only) | nothing |
| agents-004 | Chrome | New task ⌘K and Search tasks | Link and ⌘K palette | real | nothing |
| agents-005 | Chrome | Inbox badge "3" | Unread count | real | nothing (GET /workspaces/{id}/inbox/count, live) |
| agents-006 | Chrome | Board, Automations, Analytics links | Navigate | real | nothing |
| agents-007 | Chrome | Task list groups | Running / Ready for review / Earlier | real | nothing |
| agents-008 | Chrome | "· 4 agents" and "merged" state | Agent count; merged label | real | nothing (sidebar: how many agents worked a running task, from its team state; merged from the GitHub webhook and poll) |
| agents-009 | Chrome | User row role line | "Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| agents-010 | Chrome | Theme toggle, Settings link, phone drawer | Theme in localStorage; drawer | real (client only) | nothing |
| agents-011 | Top bar | Back to tasks | Link | real | nothing |
| agents-012 | Top bar | Breadcrumb "Kirana Labs · Setup · 6 agents" | Count of built-in + custom, updates live | real | nothing |
| agents-013 | Top bar | New agent button | Opens the new agent dialog | real (client only) | nothing |
| agents-014 | Setup nav | Setup and Organization links, Members 48 | Navigate; count | sample | member count from `GET /workspaces/{id}/members` |
| agents-015 | Header | Heading and explainer | "Every task is worked by a small team that hands the work along…" | real | nothing |
| agents-016 | Team | Relay cards P C T R | Big letter in agent colour, name, role sentence, route (bold) · effort; in hand-off order | real | nothing (GET /agents; the role sentences are the design's words) |
| agents-017 | Team | Select / deselect a card | Toggles selection (aria-pressed), opens or closes the settings panel and scrolls it into view | real (client only) | nothing |
| agents-018 | Team | "Join when needed" row | Custom agents with letter, name (· paused, dimmed when off) and when-text ("Joins when changes touch **/auth/**, **/payments/**…" / "Joins every task" / "Joins when someone writes @accessibility-checker"); hidden with no customs | real | nothing |
| agents-019 | Team | Agents really are separate | Each task worked by Planner, Coder, Tester, Reviewer handing work along | real | nothing (the Planner hands parts to the Coder, Tester and Reviewer as their own runs, several at once) |
| agents-020 | Settings panel | Header (built-in) | Letter, name, "Built in · 312 tasks this month · Hands the plan to the Coder."; close X | real | nothing (tasks this month from runs.agent_key) |
| agents-021 | Settings panel | Header (custom) | "Reviews changes · added by Aisha Bello · 46 tasks this month", On/Paused switch, Remove | real | nothing |
| agents-022 | Settings panel | Route select | Auto (recommended), Deep, Balanced, Fast, Your provider key; note under it changes with the choice | real | Auto keeps the task's model at the agent's effort; Deep, Balanced and Fast set its reasoning effort; an agent wired to a provider thinks with that provider's model. No per-step model picking yet |
| agents-023 | Settings panel | Effort switch + meter | Low / Medium / High; meter fills 2/4/6 bars; notes "About 0.6× the workspace hours of Medium" / "Balanced depth and speed." / "Thinks longer… About 1.5× the hours of Medium." | real | nothing (sent to the provider as reasoning effort) |
| agents-024 | Settings panel | Planner guard | "Ask a person to approve the plan when a change is over [400] lines" · "The task pauses and the plan shows in that person's inbox." | real | nothing (over the limit, the Planner is told to get the plan approved with ask_user; POST …/plan/approve answers it) |
| agents-025 | Settings panel | Coder guard | "Stop and ask when a change touches more than [40] files" · "Big changes are easier to review in smaller pull requests." | real | nothing (after the Coder, a change over the limit tells the Planner to ask the person) |
| agents-026 | Settings panel | Tester guard | "Run the full test suite, not only tests near the change" switch (off) · "Slower, but catches breakage far from the change." | real | nothing (the Tester's instructions run the whole suite) |
| agents-027 | Settings panel | Reviewer guard | "Must approve before a person can open the pull request" switch (on) · "When off, a person can open the pull request even if the Reviewer has concerns." | real | nothing (POST …/pull-request refuses until the Reviewer approved) |
| agents-028 | Settings panel | Number guard validation | Number below 1 gets a red border and blocks Save | real (client only) | server repeats validation |
| agents-029 | Settings panel | Custom when/where row | When-text, repos in mono, kind tag | real | nothing |
| agents-030 | Settings panel | Extra instructions / Instructions | Built-in: "Extra instructions for every repository" (e.g. Coder: "Prefer editing existing modules over adding new ones.") · custom: "Instructions" | real | nothing |
| agents-031 | Settings panel | Custom instructions validation | "A custom agent needs instructions (20 characters or more)." | real (client only) | server repeats validation |
| agents-032 | Settings panel | Dirty tracking, Discard | Save/Discard enable only when something differs; Discard redraws from saved | real (client only) | nothing |
| agents-033 | Settings panel | Footer note | "Changes apply to new tasks. Running tasks keep their settings." / custom: "Changes apply to the next task it joins." | real | runner snapshots agent config at task start |
| agents-034 | Settings panel | Save | Toast "<Agent> saved. New tasks use it from now on." | real | nothing (PUT /agents/{key}, audited) |
| agents-035 | Settings panel | Custom On/Paused switch | Toast "<Agent> is on." / "<Agent> is paused. It won't join new tasks."; dims join chip; rules preview drops its reads | real | nothing (PUT /agents/{key} {on}) |
| agents-036 | Settings panel | Remove (custom) | Opens confirm dialog | real (client only) | nothing |
| agents-037 | Remove dialog | Confirm and Remove | "Remove <Agent>? It leaves the team at once. Tasks it is part of now finish without it. Its past reviews stay in each task." → toast "<Agent> was removed." | real | nothing (DELETE /agents/{key}) |
| agents-038 | Rules | Repository tabs | kirana-app, billing-api, dukaan-web, ride-share-server, design-system, data-pipelines; dot and tooltip: "Matches main" / "A pull request with changes is open" / "No AGENTS.md yet" | real | nothing (the workspace's repositories; a personal workspace shows its first GitHub repositories) |
| agents-039 | Rules | Switch tab with unsaved edits | Discards with toast "Unsaved edits were discarded." | real (client only) | nothing |
| agents-040 | Rules | Editor | Path "<repo>/AGENTS.md", state "Matches main" / "Edited, not saved" / "Pull request open", monospace textarea | real | nothing (GET /repos/{owner}/{name}/agents-md through GitHub) |
| agents-041 | Rules | Live preview (special moment) | Re-renders 90ms after typing: headings, paragraphs, inline code, list items as rules | real (client only) | nothing |
| agents-042 | Rules | Section readers | "## All agents" → P C T R + active customs; Planning → P; Code → C; Tests → T; Review → R + review customs; Security → R + security customs; other → everyone; tags on headings and each rule | real (client only) | runner gives each agent only its sections |
| agents-043 | Rules | Workspace policy block | Locked rules "Never commit secrets…", "Every change needs a test…" with lock icon, read by all, link to Policies | real | nothing (the workspace policy from GET /agents) |
| agents-044 | Rules | Rule linting | "Too short to act on. Say what to do and where." (<4 words) / "Vague: say what that means in this repository, so it can be checked." (clean, good, properly, nice, best practices, well written, correctly) | real (client only) | nothing |
| agents-045 | Rules | Rule count | "N rules · M to sharpen" | real (client only) | nothing |
| agents-046 | Rules | Readers strip | "Reads" + each agent with its rule count | real (client only) | nothing |
| agents-047 | Rules | Hover a rule | Lights the agents that read it in the relay, joins and readers strip; dims the rest | real (client only) | nothing |
| agents-048 | Rules | Hover / focus an agent | Lights that agent's rules in the preview, dims the rest (relay, joins, readers strip) | real (client only) | nothing |
| agents-049 | Rules | Draft repo note | ride-share-server: "A pull request with these rules is open: #433 Add AGENTS.md. Agents use them once it is merged." with link to the review | real | nothing (the pull request opened from here, with its real number and link) |
| agents-050 | Rules | Default note | "Saving opens a pull request that changes AGENTS.md. Nothing changes for the agents until someone merges it." | real | nothing |
| agents-051 | Rules | Discard | Restores the saved text | real (client only) | nothing |
| agents-052 | Rules | Save validation | "Add at least one rule as a list item that starts with “- ”." in red | real (client only) | nothing |
| agents-053 | Rules | Open a pull request | Spinner "Opening" 1s; "Opened #NNN Update AGENTS.md in <repo>. Agents use the new rules once it is merged." (link); tab becomes draft; toast "Pull request opened. Nothing changes until it is merged." | real | nothing (POST /repos/{owner}/{name}/agents-md: branch, commit and pull request through the GitHub API) |
| agents-054 | Rules | No AGENTS.md (data-pipelines) | "data-pipelines has no AGENTS.md yet" + explainer + Suggest rules / Start blank | real | nothing |
| agents-055 | Rules | Suggest rules | Ticks "Reading pyproject.toml and Makefile", "Reading the last 50 merged pull requests", "Reading review comments for repeated asks", then fills a suggested file and note "Suggested from pyproject.toml, the Makefile and review comments. Edit it, then open a pull request." | simulated | on a real workspace it starts from an outline; reading the repository to suggest rules needs a server endpoint that asks a model |
| agents-056 | Rules | Start blank | Opens editor with "# data-pipelines / ## All agents / - " and focuses | real (client only) | nothing |
| agents-057 | Rules | Agents follow AGENTS.md | Rules apply in every task in that repo | real | nothing (each agent reads All agents and its own section when it starts) |
| agents-058 | Custom agents | Section header + New agent button | Opens the dialog | real (client only) | nothing |
| agents-059 | Custom agents | Rows | Letter, name with On/Paused tag, instructions, tags (kind, when, repos, route · effort), "N tasks this month", Edit (selects it and scrolls to the panel) | real | nothing |
| agents-060 | Custom agents | Empty | "No custom agents" + explainer + New agent | real (client only) | nothing |
| agents-061 | New agent dialog | Name | Max 28 chars; colour swatches show its first letter as you type | real (client only) | nothing |
| agents-062 | New agent dialog | Name validation | "Give it a name your team will recognise." / "There is already an agent called <name>." | real (client only) | unique (workspace_id, lower(name)) |
| agents-063 | New agent dialog | Colour | Six swatches, pressed state | real (client only) | stored colour |
| agents-064 | New agent dialog | What it does | Reviews changes / Writes code / Tests / Plans, each with its note | real (client only) | runner places it in the relay by kind |
| agents-065 | New agent dialog | When it joins | When changed files match (shows pattern field) / Every task / Only when someone mentions it (@name) | real (client only) | runner matches globs on changed files; @mention parsing in the task box |
| agents-066 | New agent dialog | Pattern validation | "Add at least one file pattern, separated by commas." | real (client only) | nothing |
| agents-067 | New agent dialog | Repositories | Checkboxes for six repos; "Choose at least one repository." | real | nothing (the workspace's repositories) |
| agents-068 | New agent dialog | Instructions | Placeholder security example; "Write at least a sentence or two (20 characters or more)…" | real (client only) | nothing |
| agents-069 | New agent dialog | Route and Effort | Route select (default Auto), effort switch (default High) | real (client only) | nothing |
| agents-070 | New agent dialog | First error focus | Focuses the first invalid field | real (client only) | nothing |
| agents-071 | New agent dialog | Add to the team | Picks a free letter from the name, adds it on, selects it, opens its panel; toast "<name> joined the team. Mention @handle in a task to bring it in." or "It joins the next matching task." | real | nothing (POST /agents picks the free letter) |
| agents-072 | Skills | Section header + Add a skill | Opens the skill dialog | real (client only) | nothing |
| agents-073 | Skills | Table rows | Name + description, Used by (agent tags), From ("Workspace" or "<repo>/.lovecode/skills/<file>.md"), This month count, On switch; off rows dim | sample | existing `GET /agent-skills` (agent_skills table with invocation_count) + repo skill files from GitHub |
| agents-074 | Skills | Columns hidden on phones | Used by, From, This month hidden | real (client only) | nothing |
| agents-075 | Skills | On/off switch | Toasts "Agents can use “<skill>” again." / "Agents won't load “<skill>”." | simulated | `PATCH /agent-skills/{id}` {enabled} (add enabled column) |
| agents-076 | Skill dialog | Fields | Name, When to use it, Steps (mono, one per line), Who can use it (checkboxes, Coder checked) | real (client only) | nothing |
| agents-077 | Skill dialog | Validation | "Give it a short name." / "Say when an agent should reach for it." / "Add the steps, one per line." | real (client only) | nothing |
| agents-078 | Skill dialog | Add skill | Adds at the top (flash), toast "“<name>” is ready. Agents load it when a task fits its description." | simulated | `POST /agent-skills` (name, trigger, steps, agents) |
| agents-079 | Skills | Agents load skills by description | Skills loaded when a task fits | missing | runner offers skill descriptions to agents and loads steps on demand (registry) |
| agents-080 | Page | Toasts, dark mode, reduced motion, phone layout | 2.6s toast; dark variants; no smooth scroll; stacked | real (client only) | nothing |

## Server work this page needs
- Real multi-agent runner (Planner, Coder, Tester, Reviewer handing off; custom agents joining by glob/always/@mention; per-agent route + effort; guards: plan approval over N lines, stop over N files, full suite, Reviewer must approve)
- `GET /agents`, `PUT /agents/{key}`, `PATCH /agents/{key}`, `POST /agents`, `DELETE /agents/{key}` on the agents table (add workspace_id, kind, letter, colour, when, globs, repos, route, effort, guard settings); replace the stub `/admin/agents` handlers
- AGENTS.md: `GET /repos/{name}/agents-md`, `POST /repos/{name}/agents-md` (branch + commit + PR via agent/github.rs), `POST /repos/{name}/agents-md/suggest`; runner reads AGENTS.md per section
- Skills: existing `GET /agent-skills`; new `POST /agent-skills`, `PATCH /agent-skills/{id}` (enabled, agents); repo skill files from `.lovecode/skills/`
- Workspace policies `GET /admin/policies`; per-agent task counts (run_agents table)
- Inbox approvals for plan approval; audit_logs entries
- workspaces / members; `GET /inbox/count`

## Counts
real: 39 · real (client only): 35 · sample: 2 · simulated: 3 · missing: 1 · differs: 0 · total: 80
