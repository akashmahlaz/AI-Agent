# Docs (docs.html → /docs)

One long documentation page with a left nav, a right "On this page" list and a searchable index. The special moment is the interactive quickstart: four step tabs (Connect GitHub, Pick repo and branch, Write the task, Review and open a PR) each show a small mock screen; moving to step 2 flips the install button to "✓ Installed", step 3 types the task out, step 4 has an "Open pull request" button that shows a preview line, and "Next step" walks through and restarts. Around it: agents, workspaces, providers with Auto/Fast/Deep, and an API reference with code tabs and copy buttons. The page itself works in the browser; much of what it documents (the /v1 API, API tokens, pause, limits, Auto/Fast/Deep, plan editing) is not on the server yet.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| docs-001 | Header | Shared site header, solid style | Solid header (not transparent) with current-page mark on Docs | real | nothing |
| docs-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| docs-003 | Nav | Search box | "Search the docs" with a / key hint | real (client only) | nothing |
| docs-004 | Nav | Search filters links | Typing hides links whose label, keywords or group title don't match; whole groups hide when empty | real (client only) | nothing |
| docs-005 | Nav | Match highlight | The matching part of each label is wrapped in a mark (not inside agent badges or the "5 min / POST / GET" tags) | real (client only) | nothing |
| docs-006 | Nav | No results | "No pages match. Try "branch", "keys" or "events"." | real (client only) | nothing |
| docs-007 | Nav | Enter in search | Opens the first visible result | real (client only) | nothing |
| docs-008 | Nav | Escape in search | Clears the search, shows all links, leaves the box | real (client only) | nothing |
| docs-009 | Nav | / shortcut | Anywhere outside a text field, / opens the nav on phones and focuses the search | real (client only) | nothing |
| docs-010 | Nav | Get started group | Overview, Quickstart (5 min), Connect GitHub, Pick a repository and branch, Write your first task, Review and open a PR | real | nothing |
| docs-011 | Nav | Agents group | How the team works, Planner, Coder, Tester, Reviewer (with letter badges), Steer a running task | real | nothing |
| docs-012 | Nav | Workspaces group | What a workspace is, Lifecycle and restarts, Limits | real | nothing |
| docs-013 | Nav | Model providers group | Bring your own keys, Auto Fast and Deep, Usage and spend limits | real | nothing |
| docs-014 | Nav | API reference group | Authentication, Endpoints, Create a task (POST), Stream events (GET), Errors | real | nothing |
| docs-015 | Nav | More group | Changelog, System status, Security, Contact support (other pages) | real | nothing |
| docs-016 | Nav | Current link | Scroll spy marks the first link of the section in view; the nav scrolls itself to keep it visible | real (client only) | nothing |
| docs-017 | Nav | Phone toggle | "Browse docs" button with the current section name; opens/closes the nav; picking a link closes it | real (client only) | nothing |
| docs-018 | Main | Breadcrumbs | Docs / Get started | real | nothing |
| docs-019 | Overview | Pill "Docs, updated 18 Dec 2026" | Date of last docs update | sample | Fixed date. Needs the date from the docs content's last change (build-time from git, or a docs_updated_at in the content file) |
| docs-020 | Overview | Headline, lead, Start the quickstart, Go to the API | Anchors to #quickstart and #api | real | nothing |
| docs-021 | Overview | Four path cards | Quickstart (with 4 mini steps), The four agents, Workspaces, API | real | nothing |
| docs-022 | Quickstart | Step tabs | 4 tabs; click selects; arrow keys move and focus, wrapping; earlier steps get "done" | real (client only) | nothing |
| docs-023 | Quickstart | Step 1 mock | GitHub App permissions (contents read and write, pull requests write, checks read, metadata read), "Selected repositories only", Install on 1 repository | real | nothing (illustration; must match the real App's permissions) |
| docs-024 | Quickstart | Install button flips | Moving to step 2 turns it into "✓ Installed" | real (client only) | nothing |
| docs-025 | Quickstart | Step 2 mock | 3 repositories with languages, main "start from here", "+ agents/fix-login-race new branch" | real | nothing (illustration) |
| docs-026 | Quickstart | Step 3 typing | Task types itself with a caret (instant with reduced motion); chips repo, branch, Team · 4 agents, Auto | real (client only) | nothing |
| docs-027 | Quickstart | Step 4 mock | Ready for review, Edited 4 files +96 −31, 200 of 200 runs, 2 files, Reviewer note | real | nothing (illustration) |
| docs-028 | Quickstart | Open pull request (preview) | Press: "Pull request opened" + line "Pull request #142 opened… This is a preview; nothing was sent." | real (client only) | nothing |
| docs-029 | Quickstart | Next step / Start again | Advances; on the last step reads "Start again" and resets the PR button and the install button | real (client only) | nothing |
| docs-030 | Quickstart | Progress dots | 4 dots, current one on | real (client only) | nothing |
| docs-031 | Quickstart | Intro promise | "Nothing reaches your repository until the last step, and only when you press the button" | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task) |
| docs-032 | Connect GitHub | Text + onboarding link | Link to onboarding | real | nothing |
| docs-033 | Connect GitHub | Note "We never ask for a personal access token… short-lived tokens per task, scoped to one repository" |  | differs (the first half is now true: GitHub is connected only through the GitHub App, nobody is asked for a personal access token; "short-lived tokens … for each task, scoped to the one repository the task works on" is not: tokens are short-lived installation tokens for the whole installation) | installation tokens requested with repositories: [the task's repo] for task runs (the GitHub API's access-token body takes a repositories list) |
| docs-034 | Pick | Text: type a new name, "Create branch"; branch exists only in the workspace until you open the PR | | differs | New branch from base exists (work_branch); "only in the workspace" fails because the agent pushes, see docs-031 |
| docs-035 | First task | Good task advice (problem, finish line, edges) | | real | nothing |
| docs-036 | First task | ⌘ Enter to send | | real (client only) | nothing (the app composer's own checklist confirms it) |
| docs-037 | First task | "The Planner replies first with a plan you can edit" | | missing | Needs a planner step that posts an editable plan and waits (plan message type + edit/approve endpoint) |
| docs-038 | Review | Ready for review state + phone notification + review view link | Link goes to the review view (design review.html; built goes to /chat) | differs | No "ready for review" task state or notification. Needs task status ready_for_review on conversations and push notifications; link should open /review/$id of a real task |
| docs-039 | Agents | Intro: four roles share one workspace and thread; @mention any | | differs | One agent per run today; @mentions not routed. Needs role agents + mention routing |
| docs-040 | Agents | Role cards (Planner, Coder, Tester, Reviewer) with handles and two paragraphs each; Reviewer links to the blog post | | differs | Same as docs-039; formatter/linter run and repo test commands "set in settings" need a test-command setting (new field in repo settings) |
| docs-041 | Agents | Steer a running task | Message picked up at the next safe point; @role goes to that agent; Pause keeps state, resume from any device | missing | Runs can be cancelled (POST /agent/runs/{id}/cancel) but not paused or steered mid-run. Needs POST /agent/runs/{id}/pause, /resume, and mid-run message injection |
| docs-042 | Workspaces | Intro: fresh machine, toolchain, no network | | differs | Shell has no network (bubblewrap). It is a folder on one server, not a fresh machine; toolchain is whatever the server has |
| docs-043 | Workspaces | Note: dependencies installed before agents start; Planner asks before new packages | | missing | Needs a prepare step (install from lockfile with network, then cut network) |
| docs-044 | Workspaces | Lifecycle text: work saved continuously, comes back after restart | | differs | Restart marks runs failed (recovery.rs). Needs resume |
| docs-045 | Workspaces | Lifecycle diagram | Prepared → Running → Paused → Ready → Cleaned up (14 days after the last change) | missing | Needs workspace states and a cleanup job deleting workspaces 14 days after last change |
| docs-046 | Workspaces | Limits table | 4 vCPU / 8 GB, 30 GB disk, no network, 6 hours active per run, parallel 3 on Pro / 10 on Team, kept 14 days | differs (content now agrees with pricing: "3 on Pro, 6 per member on Team") | None of these limits is set (no cgroups, no disk quota, no run timeout, no parallel cap) |
| docs-047 | Workspaces | Pricing link | To /pricing | real | nothing |
| docs-048 | Providers | Intro with Settings → Providers link | Link opens /settings?section=providers | real | nothing (/providers exists) |
| docs-049 | Providers | "Keys are encrypted at rest and never visible inside a workspace" | | differs | provider_profiles.api_key_ciphertext is written with the plain key. Needs AES-GCM on write |
| docs-050 | Providers | .agents/providers.yml example + Copy | Per-repo defaults, base_url, secrets, per-role modes | missing | The server doesn't read .agents/providers.yml. Needs repo config loading at run start + secrets references to Settings |
| docs-051 | Providers | Auto, Fast and Deep table | Three choices mapped to the best model per provider, per role override | missing | Needs mode → model/reasoning mapping per provider (reasoning_effort exists) and per-role override |
| docs-052 | Providers | Usage and spend limits | Per-task usage shown, monthly limit per provider, per-task cap pauses and asks | missing | Token usage is recorded per run (usage events, /admin/usage). Needs spend limits per provider and per task + pause-and-ask |
| docs-053 | API | "Preview" tag and intro | Create a token in Settings → API (built links /settings?section=keys) | missing | No API tokens. Needs api_tokens table (hashed, prefix tok_live_), POST/GET/DELETE /api-tokens, bearer auth accepting them |
| docs-054 | API | Auth snippet + Copy | export API_URL and API_TOKEN | real (client only) | nothing (copy works); depends on docs-053 |
| docs-055 | API | Endpoint list | POST /v1/tasks, GET /v1/tasks/{id}, GET /v1/tasks/{id}/events, POST /v1/tasks/{id}/messages, POST /v1/tasks/{id}/pull-request, DELETE /v1/tasks/{id} | missing | None exist. Needs a /v1 public API over conversations + runs: create task (repo, branch base/create, prompt, team, mode), get, events, messages, pull-request, delete |
| docs-056 | API | Create a task code tabs | curl / TypeScript / Python; click or arrow keys switch | real (client only) | nothing |
| docs-057 | API | Copy active tab | Copies the visible pane; "Copied" for 1.4s; selects text where the clipboard isn't available | real (client only) | nothing |
| docs-058 | API | Response 201 example + Copy | id task_…, status, workspace network none, agents, pull_request null | real (client only) | nothing; the real response shape needs docs-055 |
| docs-059 | API | Stream events text + SSE example + Copy | agent.message, test.run, task.status events; reconnect with Last-Event-ID | differs | GET /agent/runs/{id}/sse exists but resumes with ?last_seq, not Last-Event-ID, and has no agent.message / test.run / task.status event names. Needs the /v1 event names and Last-Event-ID support |
| docs-060 | API | Errors table | 401 invalid_token, 403 repo_not_installed, 409 branch_exists, 429 rate_limited (Retry-After), 402 spend_limit | missing | Needs these error codes in the /v1 API, rate limiting with Retry-After, spend limits |
| docs-061 | Footer of article | Was this page helpful? Yes / Not yet | Buttons disappear and a thanks line shows (two texts) | real | nothing (POST /docs/feedback into docs_feedback; one vote per visitor per page a day, no address kept) |
| docs-062 | Footer of article | Next links | Changelog; "Why we gave our agents a reviewer" blog post | real | nothing |
| docs-063 | TOC | On this page | Overview, Quickstart, Agents, Workspaces, Model providers, API reference; current section marked by scroll spy | real (client only) | nothing |
| docs-064 | TOC | Stuck on something? Talk to a person | Link to /contact | real | nothing |
| docs-065 | Page | Responsive | Nav becomes the toggle drawer, TOC hides on narrow screens | real (client only) | nothing |
| docs-066 | Page | Reduced motion | Typing is instant | real (client only) | nothing |
| docs-067 | Footer | Shared footer | Columns and copyright | real | nothing |
| docs-068 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| docs-069 | Footer | "All systems working" | Fixed text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- Public /v1 API: POST /v1/tasks, GET /v1/tasks/{id}, GET /v1/tasks/{id}/events (SSE with Last-Event-ID and named events agent.message / test.run / task.status), POST /v1/tasks/{id}/messages, POST /v1/tasks/{id}/pull-request, DELETE /v1/tasks/{id}; error codes incl. 402/403/409/429 with Retry-After.
- API tokens: api_tokens table (hashed), create/list/revoke endpoints, bearer auth accepting them.
- User-pressed pull request; per-task GitHub installation tokens scoped to one repo; POST /integrations/github/token removed Dec 26.
- Planner plan edit/approve; role agents with @mention routing; pause / resume / mid-run steering.
- Workspace prepare step (deps with network, then none), states, resume after restart, 14-day cleanup job, resource limits (CPU, memory, disk, 6h, parallel).
- Auto/Fast/Deep mode mapping with per-role override; .agents/providers.yml loading; spend limits per provider and per task.
- Provider keys encrypted on write.
- Task status ready_for_review + notifications.
- POST /docs/feedback.
- Docs "updated" date from content.
- GET /status/summary for the footer.

## Counts
real: 22 · real (client only): 24 · sample: 1 · simulated: 0 · missing: 11 · differs: 11 · total: 69
