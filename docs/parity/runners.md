# Runners and data region (runners.html → /admin/runners)

The admin page for where agents' sandboxes run and where Kirana Labs' data lives: the data region, company runner pools in the company's own cloud, which repositories must run on them, and an honest list of what stays inside and what leaves. The special moment is "What crosses your wall": a replay of one real task (Hindi language menu in kirana-app) from clone to pull request on a map of GitHub, the company network (sandbox, bucket, company endpoint), lovecode and the model provider, filling two ledgers byte by byte (stayed inside / left the network) and ending on "0 B of code reached lovecode".

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| runners-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| runners-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| runners-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | real | nothing (shared sidebar: POST /workspaces/{id}/switch, then the page reads the new workspace) |
| runners-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| runners-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| runners-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| runners-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| runners-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| runners-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| runners-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| runners-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Runners and data region" | real | nothing (admin shell: the workspace name from GET /workspaces) |
| runners-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | real | nothing (admin shell: member count from the workspace) |
| runners-013 | Shell | Owners and admins only | The console is for owners and admins | real | nothing (the admin shell sends anyone else to /chat; the admin endpoints answer 403) |
| runners-014 | Top bar | Runner guide | Button linking to the docs | real (client only) | Docs page section for runners |
| runners-015 | Header | Title and intro | "Runners and data region" and how runners clone, work and push themselves | real | nothing |
| runners-016 | Header | Connect a runner pool | Opens the connect dialog | real (client only) | nothing |
| runners-017 | Banner | Runner offline | "mumbai-prod stopped reporting at 14:10. 9 tasks for company-only repositories are waiting in the queue, the oldest for 22 minutes. Nothing has run anywhere else…" with "See the pool" (jumps to #pools) | real | nothing (pool health from heartbeats; queued company-only tasks and the oldest wait) |
| runners-018 | Wall | Copy | Follow one real task from clone to pull request; in the empty state, "This is what a task looks like once a company runner is connected…" | sample | The traced task comes from a real recent run (GET /admin/runners/trace?run=) |
| runners-019 | Wall | Where model requests go | Segmented: Outside provider / Company endpoint; dims the unused node and swaps its caption; resets the ledgers; locked while tracing | real (client only) | Default from the repo's pin (Model providers rules) |
| runners-020 | Wall | Map | Nodes GitHub, sandbox on runner mum-07 (pool mumbai-prod, P C T R agents), your bucket, company endpoint, lovecode (status only), model provider; wires "code", "leaves"; vertical wires on phones; inside label "Kirana Labs network · AWS ap-south-1" ("Once connected: your network" when empty) | sample | Pool, runner, bucket and endpoint names from GET /admin/runners/pools and settings |
| runners-021 | Wall | Trace the task | Seven steps 1.25 s apart: clone, Planner reads 41 files, status to lovecode, Coder edits / Tester runs, diff to your bucket, Meera reads the diff via a signed link, push branch; active nodes light, wires animate in their direction; step text "n/7 …"; button disabled while tracing | simulated | GET /workspaces/{id}/runners/trace?run= builds the trace from a real run's events; the wall still draws the sample trace until a company runner runs tasks (the runner program isn't built) |
| runners-022 | Wall | Stayed inside ledger | Lines added per step with byte sizes ("Repository clone · straight from GitHub to mum-07 · 182 MB", "412 tests", "link"); running total | simulated | Same trace data |
| runners-023 | Wall | Left the network ledger | Model requests (only in outside-provider mode) and status updates ("64 of them · step names, timings, line counts. No code. · 18 KB"); "Nothing else." when empty | simulated | Same trace data |
| runners-024 | Wall | Verdict | "0 B of code reached lovecode." then either "no code left the Kirana Labs network at all" or "The only code that left went to Anthropic … Pin kirana-app to your endpoint…" with a Model providers button; step text "Done. Pull request #412 opened by Meera." | simulated | Same trace data; pin state from provider rules |
| runners-025 | Wall | Idle text | "Press Trace the task to replay it. Nothing is sent anywhere." and "Waiting for the trace." in both ledgers | real (client only) | nothing |
| runners-026 | Region | Copy | What the data region holds and that company runners keep their own data | real | nothing |
| runners-027 | Region | Region cards | India · Mumbai · ap-south-1 (Current), European Union · Frankfurt, United States · Virginia, Australia · Sydney; "Moving here" tag during a move | real | the current region from DATA_REGION; moving between regions is BLOCKED (one region today) |
| runners-028 | Region | Pick another region | Opens "Move Kirana Labs' data to X?" with what moves, the 24-hour / read-only / nothing-left-behind list and "We email the 5 owners and admins" | sample | Admin count from workspace members |
| runners-029 | Region | Type to confirm | Type the city name ("frankfurt"); wrong text: "That doesn't match." | real (client only) | Same check server-side |
| runners-030 | Region | Start the move | Move card with spinner "Moving to X · Y", "Started just now by Akashdeep · up to 24 hours", progress bar at 3%, "Copying the audit log first. Tasks keep running."; toast "Move started. We'll email the 5 admins when it's done." | simulated | BLOCKED: needs servers and databases in each offered region; the live page says the move isn't offered |
| runners-031 | Region | Cancel the move | Hides the card, toast "Move cancelled. Nothing changed." | simulated | BLOCKED: same as the move |
| runners-032 | Region | One move at a time | Clicking another region during a move: toast "A move is already under way. You can change again once it's done." | real (client only) | Same rule server-side (409) |
| runners-033 | Region | Multi-region data plane | Task records, audit log and cloud sandboxes/transcripts live in the chosen region | missing | BLOCKED: needs servers and databases in each offered region (today one VM and one Postgres) |
| runners-034 | Pools | Copy | "A pool is a group of runners in one place. Runners only dial out…" | real | nothing |
| runners-035 | Pools | Pool card header | Cloud mark (AWS / Google Cloud / Azure / own), pool name, Healthy / Standby / Not reporting tag, "AWS · ap-south-1 · Mumbai · Autoscales 2 to 16" | real | nothing (runner_pools) |
| runners-036 | Pools | Install command | Opens the connect dialog at the install step for this pool with a fresh join token | real | nothing (POST …/runners/pools/{id}/tokens: a single-use join token, shown once, hashed on the server, 24 h) |
| runners-037 | Pools | Drain / Resume | Drain opens a confirm ("It stops taking new tasks. The N running now finish first…"); Drain → toast "X is draining. N tasks left to finish."; Resume → toast "X takes new tasks again" | real | nothing (POST …/drain and …/resume; heartbeats tell runners to drain) |
| runners-038 | Pools | Remove pool | Confirm "Its runners are disconnected and their join token stops working… The machines themselves stay in your account; remove them there."; toast "Removed X" with Undo | real | nothing (DELETE …/runners/pools/{id} revokes tokens and disconnects runners at their next heartbeat; undo restores) |
| runners-039 | Pools | Not reporting box | "No heartbeat from any runner since 14:10. Tasks for this pool are queued, not lost… check that control.lovecode.example on port 443 is allowed." with "Check again" | real | nothing (silent after 3 missed heartbeats) |
| runners-040 | Pools | Check again | Spinner "Checking", then all runners report, queue clears; toast "All 8 runners in mumbai-prod are reporting again. The queue is clearing." | real | nothing (POST …/ping, then the page reads the pool again) |
| runners-041 | Pools | Stats | Capacity "23 of 32 slots" with bar (standby "Starts when needed"), Runners "8 online", Queued, Oldest wait (warn colour when queued) | real | nothing (slots, busy and online from heartbeats) |
| runners-042 | Pools | Show/Hide runners | Toggle "Show 8 runners" with "Added by Wei Chen, Sep 6"; keeps focus | real (client only) | nothing |
| runners-043 | Pools | Runner rows | Name, health (Healthy / Updating / Silent), CPU % and memory % bars (hot at 80%+), tasks "4 / 4", version, heartbeat "3 s ago" (columns drop on phones) | real | nothing (runners table fed by POST /runners/heartbeat every 15 s) |
| runners-044 | Pools | Standby pool | "No runners while idle. If the other pools can't take a company-only task within 5 minutes, up to 8 start here." | real | cloud autoscaling belongs to the runner program, which isn't built |
| runners-045 | Pools | Empty | "No company runners yet. Every task runs on lovecode's cloud in India · Mumbai, each in its own sandbox…" + Connect a runner pool | real (client only) | Current region from GET /admin/region |
| runners-046 | Pools | Loading | Two skeleton pool cards | real | nothing (driven by the query state) |
| runners-047 | Placement | Copy | "Company runners only" is strict: tasks wait rather than run anywhere else | real | nothing |
| runners-048 | Placement | Repo rows | Each repo with the groups that use it, and a three-way choice: Company runners only / Company first / lovecode cloud; error state shows "· 6 queued" in warn | real | nothing (the workspace's repositories with their groups) |
| runners-049 | Placement | Change placement | Toasts "X now runs only on company runners. If they're busy, its tasks wait." / "X uses company runners when one is free, otherwise lovecode's cloud." / "X runs on lovecode's cloud in Mumbai." | real | nothing (PUT …/runners/placement + audit; company-only repositories wait for a company runner at run start) |
| runners-050 | Placement | No pools | Only "lovecode cloud" enabled; others disabled with "Connect a runner pool first" | real (client only) | nothing |
| runners-051 | Stays | Stays in your network list | Repo and files, installs/builds/tests, diffs and transcripts in your bucket via 15-minute signed links, secrets from your secrets manager held in memory, branch and PR pushed by the runner | real | Runner agent must actually do each of these (see server work) |
| runners-052 | Stays | Leaves it list | Model requests (link to Model providers), task status to lovecode, runner health every 15 s, file names only if allowed | real | Runner protocol limited to these messages |
| runners-053 | Stays | Show file names in the app | Switch; toasts "File paths now show in the app. Contents never leave the runner." / "File names stay on your runners" | real | nothing on the server (PUT …/runners/settings); the runner program that sends paths isn't built |
| runners-054 | Stays | Firewall list | Outbound 443 only: github.com, api.github.com, control.lovecode.example, your model providers' API hosts | real | A control host for runners to dial |
| runners-055 | Connect | Steps | "1 Where · 2 Install · 3 First runner"; "Runners run in your account… lovecode doesn't charge extra for hours on company runners." | real (client only) | nothing |
| runners-056 | Connect | Where | AWS / Google Cloud / Azure / Your own servers; switching keeps the typed name | real (client only) | nothing |
| runners-057 | Connect | Pool name | Lowercase letters, numbers, dashes; 3–30 and not taken: "Use 3 to 30 lowercase letters, numbers and dashes, not already taken." | real (client only) | Uniqueness checked server-side |
| runners-058 | Connect | Region / Location | Four regions per cloud (two locations for own servers) | real (client only) | nothing |
| runners-059 | Connect | Sizing note | "Each runner needs 4 CPUs and 16 GB of memory per two tasks, and outbound HTTPS only." | real | nothing |
| runners-060 | Connect | Install step | "Install X" (or "Add runners to X"), tool tabs (Terraform / CloudFormation for AWS; Terraform / Helm for GCP and Azure; Docker / Linux service for own), command filled with pool, region and token | sample | Published Terraform module, CloudFormation template, Helm chart, Docker image and install script |
| runners-061 | Connect | Copy command / Copy token | Copies to the clipboard, button reads "Copied" for 1.4 s | real (client only) | nothing |
| runners-062 | Connect | Join token | Shown once with "Shown once" tag; "Copy it now. When you continue it is sealed for good. It expires in 24 hours if no runner uses it."; after "I've copied it" it shows sealed and the command masks it | real | nothing (POST …/runners/pools creates the pool and its join token) |
| runners-063 | Connect | Listen for runners | "Listening for runners in X… Most runners check in within two minutes…"; button "Waiting…" disabled; "You can close this. The pool appears as soon as a runner checks in." | real | nothing on the server (POST /runners/register with the token, the page listens for the first runner); no runner program exists yet to call it |
| runners-064 | Connect | Runner checked in | "X-01 checked in. from 10.40.12.7 · version 2.14.0 · 8 CPUs · 32 GB · 4 task slots" and the self-test "It reached GitHub, your model providers and our control host. It answered a test sandbox with no network…" | real | self-test results arrive with registration; no runner program exists yet |
| runners-065 | Connect | Done | Adds the pool (Autoscales 1 to 8, or Fixed at 1), opens its runner list, scrolls to it; toast "X is connected. Pick which repositories run there."; empty page fills | simulated | Same endpoints |
| runners-066 | Connect | Closed while waiting | Toast "Still listening. X appears when a runner checks in."; the pool appears later on its own | simulated | Same endpoints |
| runners-067 | Connect | Existing pool | From "Install command": toast "New runners will join X" when done | real | nothing |
| runners-068 | Runner | The runner itself | A program in the customer's cloud that dials out, runs sandboxes, clones from GitHub, writes diffs/transcripts to their bucket, reads their secrets manager, pushes branches | missing | BLOCKED: the runner program and its installers (Terraform module, CloudFormation template, Helm chart, Docker image, Linux service) are a separate product that isn't built; the server side (register, heartbeat, drain, placement) is ready for it |
| runners-069 | Data | Sample pools and region | mumbai-prod (8 runners), blr-datacenter (4), dr-chennai (standby), region India | real | nothing (live workspace; sample stays for the other preview states) |
| runners-070 | States | Filled | 0.6 s loading pass, then sample pools | real | nothing |
| runners-071 | States | Loading | Region skeletons, pool skeletons, placement skeletons; Trace disabled | real | nothing |
| runners-072 | States | No runners yet | Empty pools, placement locked to lovecode cloud, wall copy for "once connected" | real | nothing (a workspace with no pools) |
| runners-073 | States | Runner offline | mumbai-prod down (runners "Silent", heartbeat "22 min ago", 9 queued, 22 min wait), blr-datacenter hotter, banner | real | nothing (driven by real heartbeats) |
| runners-074 | Layout | Phones, dark mode, reduced motion | Map turns vertical with vertical wires; runner columns drop; dark theme; fast trace with reduced motion | real (client only) | nothing |

## Server work this page needs
- Runner product: a runner service that dials out to a control host, runs sandboxes, clones/pushes with the GitHub app token, stores artifacts in the customer's bucket, reads their secrets manager; heartbeats every 15 s; status-only protocol
- Installers: Terraform module, CloudFormation template, Helm chart, Docker image, Linux install script
- `runner_pools` and `runners` tables; join tokens (single use, 24 h, hashed)
- GET/POST/DELETE /admin/runners/pools, POST /admin/runners/pools/{id}/tokens, /drain, /resume, /ping; POST /runners/register; live updates (poll or WebSocket)
- Scheduler: placement modes per repo (only / first / cloud), queueing when company-only pools are busy, standby scale-up
- GET/PUT /admin/runners/placement and /admin/runners/settings (show file names)
- Per-run data-flow trace recorded by the sandbox/runner: GET /admin/runners/trace?run=
- Data region: GET /admin/region, POST/DELETE /admin/region/move with a migration job and email; BLOCKED until there is infrastructure in more than one region
- Audit events for every change; shared workspace model and role guard

## Counts
real: 41 · real (client only): 19 · sample: 4 · simulated: 8 · missing: 2 · differs: 0 · total: 74
