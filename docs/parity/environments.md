# Environments (environments.html → /environments)

The setup page for each repository's sandbox: the recipe (setup commands, services, dependency cache, base image, pinned versions, machine size), the setup-time network allowlist, and the workspace's write-only secrets. The special moment is the setup replay: a coloured timeline of every setup step and a streaming log that ends with the "Network closes" gate, where the lock snaps shut ("Sandbox sealed. Agents started with no network.") and the Planner, Coder, Tester and Reviewer start offline. A second moment is the secret "seal": the typed value turns to dots character by character and the padlock closes.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| environments-001 | Chrome | Workspace switcher button | Shows workspace mark, "Kirana Labs", plan tag "Team"; opens the workspace menu (aria-expanded) | sample | `GET /workspaces` (new tables workspaces, workspace_members; plan from billing) |
| environments-002 | Chrome | Workspace menu list | "Your workspaces": Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); picking one switches | sample | Today note: switch is client only. `GET /workspaces` with member counts and plan; `PUT /me/workspace` to remember the current one |
| environments-003 | Chrome | Create a workspace | Menu item links to workspace creation | real | nothing |
| environments-004 | Chrome | Admin console menu item | Link with "Owners and admins" note | real (client only) | hide for non-admins from workspace_members.role |
| environments-005 | Chrome | Menu dismiss | Closes on outside click and Escape | real (client only) | nothing |
| environments-006 | Chrome | New task button with ⌘K hint | Goes to a new task | real | nothing |
| environments-007 | Chrome | Search tasks | Opens the ⌘K palette | real (client only) | nothing |
| environments-008 | Chrome | Team nav: Inbox with "3 waiting" badge | Link plus unread badge | sample | Today note: badge count. `GET /inbox/count` (inbox items table) |
| environments-009 | Chrome | Team nav: Board, Automations, Analytics links | Navigate | real | nothing |
| environments-010 | Chrome | Task list: Running group | Count, spinner, title, repo, elapsed minutes | real | nothing (`/agent/conversations` + runs) |
| environments-011 | Chrome | Task list: "· 4 agents" on a running task | Shows how many agents work the task | missing | real separate agents per run (runs.agent_count or run_agents table) |
| environments-012 | Chrome | Task list: Ready for review group | Green dot, title, repo, +added −removed | real | nothing (`/agent/conversations/{id}/changes`) |
| environments-013 | Chrome | Task list: Earlier group with merged icon and age | Merged icon and "merged" label | differs (icon shows when a PR is known; merge state not checked) | PR merge state from GitHub (`GET /repos/{o}/{r}/pulls/{n}`) stored on conversations |
| environments-014 | Chrome | User row | Avatar, name, "Owner · Kirana Labs" | differs (name real; role line sample) | role from workspace_members |
| environments-015 | Chrome | Theme toggle | Toggles dark class and saves lc-theme in localStorage | real (client only) | nothing |
| environments-016 | Chrome | Settings link | Goes to settings | real | nothing |
| environments-017 | Chrome | Phone sidebar drawer | Menu button opens, X and Escape close | real (client only) | nothing |
| environments-018 | Top bar | Back to tasks | Arrow link back to the task list | real | nothing |
| environments-019 | Top bar | Title and breadcrumb | "Environments" · "Kirana Labs · Setup · <repo>"; repo name follows the selected repository | sample | Today note: workspace name. workspace name from `GET /workspaces/{id}` |
| environments-020 | Top bar | Test this environment button | Scrolls to the replay, disables itself, runs a labelled test run; on success marks the repo ready and toasts "<repo> is ready · built in <time>"; on failure marks it failed | simulated | `POST /environments/{repo}/test` that boots a real sandbox and streams steps (SSE `GET /environments/runs/{id}/sse`) |
| environments-021 | Top bar | Test with no environment | Toasts "Set up this environment first" | real (client only) | nothing |
| environments-022 | Setup nav | Setup links: Agents, Environments (current), Automations, Integrations | Navigate; current page marked | real | nothing |
| environments-023 | Setup nav | Organization links: Admin console, Members (count 48), Policies, Audit log, Settings | Navigate; members count shown | sample | Today note: count. member count from `GET /workspaces/{id}/members` |
| environments-024 | Setup nav | Phone layout | Section list becomes a row of pills | real (client only) | nothing |
| environments-025 | Header | Page heading and explainer | Explains fresh sandbox, setup allowlist, offline agents | real | nothing |
| environments-026 | Repository strip | Repository chips | One chip per repo: kirana-app, dukaan-web, billing-api, ride-share-server, design-system, data-pipelines | sample | repos from the GitHub App installation (`GET /integrations/github/repos`) joined with new environments table |
| environments-027 | Repository strip | Chip status line | "Ready · <total setup time>" / "Last test failed" (red dot) / "Suggested, not saved" / "Not set up" (grey dot) | sample | environments.status + last setup_runs row |
| environments-028 | Repository strip | Select a repository | Stops any replay, dims the body for 260ms, loads that repo's recipe and replays its last setup | real (client only) | Today note: on sample data. `GET /environments/{repo}` |
| environments-029 | Replay | Header title and subtitle | "Last setup" · "Ran for “<task>” · <when> · <duration>"; test runs say "Test run · Started by you · just now · nothing reaches the repository" | sample | last setup_runs row (task title, started_at, duration) |
| environments-030 | Replay | Network pill | "Network open · N addresses" with dot; turns to locked "Offline · agents working" at the gate | simulated | network state events in the setup run stream |
| environments-031 | Replay | Speed switch 1× / 6× | Sets replay speed (default 6×), pressed state | real (client only) | nothing |
| environments-032 | Replay | Replay button | Replays the last setup from the start | simulated | Today note: replays made-up log. stored setup log: `GET /environments/runs/{id}/log` (setup_run_lines table or object storage) |
| environments-033 | Replay | Step timeline | One coloured segment per step, width by duration, title tooltip "<step> · <time>", label and time under it; current segment animates, done ones fill, failed ones red | sample | setup_runs.steps jsonb (name, duration, status) |
| environments-034 | Replay | Steps: Start sandbox | "Starting <image> image · <size>", "Sandbox ready in /workspace/<repo>" | simulated | runner emits step events |
| environments-035 | Replay | Steps: Restore cache | Hit ("Restored 1.4 GB in 6.1s") or miss after clearing ("Miss. Cache was cleared, so this run rebuilds it"); skipped when cache off | simulated | dependency cache service keyed on lockfile hash |
| environments-036 | Replay | Steps: Services | "Starting Postgres 16" … "Services healthy"; only when services exist | simulated | service containers next to the sandbox |
| environments-037 | Replay | Steps: each setup command | "$ <cmd>" then its real output lines, warnings (yellow, e.g. "Refused telemetry.nextjs.org"), success (green) | simulated | runner streams stdout/stderr per command |
| environments-038 | Replay | Steps: Network closes gate | "→ Closing the network. N addresses allowed during setup, M refused." then "Sandbox offline. Starting Planner, Coder, Tester and Reviewer" | simulated | runner closes egress before agents start; emits gate event |
| environments-039 | Replay | Log lines with timestamps | mm:ss.s timestamps, auto-scroll, colours by kind (command, output, warn, error, ok) | simulated | log line stream with offsets |
| environments-040 | Replay | Click a timeline step to jump | Stops play, fills all steps up to it, prints their lines, shows "Paused at “<step>”. Press Replay to watch it from the start." or the done/fail footer | real (client only) | Today note: on sample data. stored log |
| environments-041 | Replay | Footer while playing | Spinner "Setting up · step i of n" | simulated | run stream |
| environments-042 | Replay | Footer done (special moment) | Lock "Sandbox sealed." "Agents started with no network." P C T R agent tags, total time and "cache hit / cache rebuilt / no cache" | simulated | run result + agents started by the run |
| environments-043 | Replay | Footer failed (billing-api) | Red callout "Setup stopped at “go mod download”. It couldn't reach proxy.golang.org, which isn't on the allowlist. No agent started, and no hours were used." | simulated | runner refuses non-allowlisted egress and reports the host |
| environments-044 | Replay | "Allow <host> and test again" | Adds the host to the allowlist, removes it from blocked, redraws network, starts a test | simulated | `POST /environments/{repo}/hosts` then `POST /environments/{repo}/test` |
| environments-045 | Replay | No setup yet | "No setup has run yet" · "Test the environment to watch it build, step by step." · "Waiting for a first run." · "Nothing is saved until you choose Save recipe." | real (client only) | nothing |
| environments-046 | Replay | Reduced motion | Waits become 0 | real (client only) | nothing |
| environments-047 | Setup commands | Ordered command list | Numbered editable inputs, one per command | sample | environments.setup_commands text[] |
| environments-048 | Setup commands | Move up / Move down | Swap with neighbour, focus follows; disabled at the ends | real (client only) | saved by Save recipe |
| environments-049 | Setup commands | Remove a command | Removes the step | real (client only) | saved by Save recipe |
| environments-050 | Setup commands | Empty list | "No commands yet. Agents will start straight after the sandbox boots." | real (client only) | nothing |
| environments-051 | Setup commands | Add a command | Adds an empty step and focuses it | real (client only) | nothing |
| environments-052 | Services | Service chips with remove | e.g. Postgres 16, Redis 7; X removes | sample | environments.services text[] |
| environments-053 | Services | Add a service select | Postgres 16, MySQL 8, Redis 7, MongoDB 7, Elasticsearch 8 minus those already added | real (client only) | list of supported service images from the runner |
| environments-054 | Setup commands | Dirty tracking | Save and Discard enabled only when commands/services differ; note "Unsaved changes. Tasks keep using the saved recipe until you save." | real (client only) | nothing |
| environments-055 | Setup commands | Default note | "Runs as a non-root user in /workspace/<repo>. Each command must finish with exit code 0." | real | runner runs as non-root and fails on non-zero exit |
| environments-056 | Setup commands | Discard | Restores the saved commands and services | real (client only) | nothing |
| environments-057 | Setup commands | Validation on save | Empty step gets red border and "Type a command, or remove this step."; note "One step is empty." | real (client only) | server validates too |
| environments-058 | Setup commands | Save recipe | Button spinner "Saving", then "Saved just now. The next task builds with this recipe.", toast "Recipe saved for <repo>", draft becomes ready, timeline redrawn | simulated | `PUT /environments/{repo}` (setup_commands, services) + audit_logs entry |
| environments-059 | Dependency cache | Keep dependencies switch | Toggles cache; toast "Cache on" / "Cache off for <repo>"; stats fade when off | simulated | `PUT /environments/{repo}` cache_enabled |
| environments-060 | Dependency cache | Cache key note | "Rebuilt when <lockfile> changes. Never shared with other repositories." | sample | detected lockfile per repo |
| environments-061 | Dependency cache | Stored size stat | e.g. "1.4 GB" · "Last rebuilt Dec 21, when the lockfile changed"; "Empty · Rebuilds on the next task" after clearing | sample | env_caches table (repo, key, size_bytes, rebuilt_at, reason) |
| environments-062 | Dependency cache | Hit rate · last 40 tasks | Percentage and 40-cell strip with misses marked | sample | per-run cache hit/miss on setup_runs |
| environments-063 | Dependency cache | Saves per task | e.g. "1m 10s" · "Time agents don't wait" | sample | computed from runs with hit vs miss durations |
| environments-064 | Dependency cache | Off footer | "Off. Every task installs dependencies from scratch, which adds a couple of minutes." | real (client only) | nothing |
| environments-065 | Dependency cache | Clear cache inline confirm | "Clear 1.4 GB? The next task rebuilds it and takes a little longer." Cancel / Clear (red) | real (client only) | nothing |
| environments-066 | Dependency cache | Clear | Marks cleared, footer "Cleared just now.", toast "Cache cleared" | simulated | `DELETE /environments/{repo}/cache` |
| environments-067 | Base image | Image radio cards | Standard (Recommended), Slim, Your Dockerfile, each with glyph and description; change toasts "Base image saved · used from the next task" | simulated | `PUT /environments/{repo}` image; runner support for OCI base images (today the sandbox uses the host /usr) |
| environments-068 | Base image | Dockerfile path field | Shown only for Your Dockerfile; default ".lovecode/Dockerfile"; "Built once, cached, and rebuilt when the file changes." | simulated | Today note: value not kept. environments.dockerfile_path + image build service (rootless BuildKit/Podman) and image cache |
| environments-069 | Base image | Pinned versions | Per language selects (Node 20/22/24 + pnpm 8/9/10; Go 1.22/1.23; Rust 1.82/1.83; Python 3.11–3.13); hidden for Dockerfile; change toasts "Version pinned for the next task" | simulated | Today note: value not kept. environments.versions jsonb; language detection from repo files; toolchain installs in the image |
| environments-070 | Machine size | Size radio cards | 2 CPU · 4 GB (½×), 4 CPU · 8 GB (1×), 8 CPU · 16 GB (2×) with CPU bars; change toasts "Machine size saved" | simulated | environments.machine_size; runner enforces CPU/memory with cgroups |
| environments-071 | Machine size | Hours note | "A one-hour task on this size uses <half a / 1 / 2> workspace hour(s). Bigger machines finish builds faster, not thinking." | real (client only) | workspace-hours metering uses the multiplier |
| environments-072 | Network | Lane: Setup can reach N addresses | Count follows the allowlist | sample | environment_hosts count |
| environments-073 | Network | Lane: Agents work offline, always | Fixed policy text | real | nothing (sandbox already has no network) |
| environments-074 | Network | Blocked requests card | "Last setup asked for N addresses that aren't allowed" with host, reason, "Probably needed" tag; hidden when none | sample | setup egress proxy logs refused hosts per run (env_blocked_hosts table) |
| environments-075 | Network | Keep blocked | Removes it from the list, toast "<host> stays blocked" | simulated | `POST /environments/{repo}/blocked/{host}/dismiss` |
| environments-076 | Network | Allow (from blocked) | Moves it to the allowlist, toast "<host> allowed during setup" | simulated | `POST /environments/{repo}/hosts` |
| environments-077 | Network | Allowlist rows | Host, reason, "N requests this week" or "Added just now" | sample | environment_hosts (host, reason, added_by) + per-host request counts from proxy logs |
| environments-078 | Network | Remove host | Removes row, toast "Setup can no longer reach <host>" | simulated | `DELETE /environments/{repo}/hosts/{host}` |
| environments-079 | Network | Empty allowlist | "Nothing allowed yet. Setup runs fully offline, which is fine if everything comes from the cache or the image." | real (client only) | nothing |
| environments-080 | Network | Allow form | Strips https:// and paths, lower-cases; Allow adds the host, clears input, toast | simulated | `POST /environments/{repo}/hosts` |
| environments-081 | Network | Validation: empty | "Type a host name, like registry.npmjs.org." | real (client only) | server repeats validation |
| environments-082 | Network | Validation: wildcard all | "Allowing every address isn't possible. Name the hosts setup needs." | real (client only) | server repeats validation |
| environments-083 | Network | Validation: private address | "Private addresses can't be reached from the sandbox…" | real (client only) | server repeats validation (net_guard) |
| environments-084 | Network | Validation: IP address | "Use a host name rather than an IP address, so certificates can be checked." | real (client only) | server repeats validation |
| environments-085 | Network | Validation: not a host | "That doesn't look like a host name. Try something like pypi.org or *.example.com." | real (client only) | server repeats validation |
| environments-086 | Network | Validation: duplicate | "<host> is already allowed." | real (client only) | unique (repo, host) |
| environments-087 | Network | Wildcard host reason | "*.example.com" gets "Every host under example.com" | real (client only) | proxy matches wildcard subdomains |
| environments-088 | Network | Error clears on typing | Error and red border go away on input | real (client only) | nothing |
| environments-089 | Network | Setup allowlist enforced | Only listed hosts, only HTTPS, only during setup; everything else refused and logged | missing | setup-phase HTTPS CONNECT proxy with per-run allowlist, then network namespace closed before agents |
| environments-090 | Empty environment | No environment card (data-pipelines) | Glyph, "No environment for data-pipelines yet", explainer | real (client only) | environments row absent |
| environments-091 | Empty environment | Suggest a recipe | Hides buttons, ticks off "Reading pyproject.toml", "Reading requirements-dev.txt", "Reading docker-compose.yml", "Working out which hosts pip needs", then fills a draft recipe (3 commands, Postgres 16, pypi.org + files.pythonhosted.org) and note "Suggested from …. Check it, then save." | simulated | `POST /environments/{repo}/suggest` reading files via GitHub contents API (agent/github.rs read_file) + a model call |
| environments-092 | Empty environment | Start from scratch | Draft with one empty command, focused | real (client only) | nothing |
| environments-093 | Secrets | Section header and Add a secret button | Opens the add dialog | real (client only) | nothing |
| environments-094 | Secrets | Write-only callout | Explains values are never readable; agents see only "Setup and agents" ones | real | nothing |
| environments-095 | Secrets | Secrets table rows | Name, dots "write-only", Available to tag (Setup only / Setup and agents warn), scope chips (All repositories / repo names mono / group names with icon), last changed by and date | sample | `GET /secrets` (new secrets table: workspace_id, name, ciphertext, exposure, scope, scope_list, updated_by, updated_at) |
| environments-096 | Secrets | Last changed column hidden on phones | hide-s | real (client only) | nothing |
| environments-097 | Secrets | Empty table | "No secrets yet. Add one when setup needs a private registry token or a test key." | real (client only) | nothing |
| environments-098 | Secrets | Delete inline confirm | "Delete? Setups that use it will fail." Keep / Delete | real (client only) | nothing |
| environments-099 | Secrets | Delete | Removes row, toast "<NAME> deleted" | simulated | `DELETE /secrets/{name}` + audit log |
| environments-100 | Secrets | Replace | Opens the dialog in replace mode | real (client only) | nothing |
| environments-101 | Secret dialog | Add mode texts | "Add a secret" · "It is encrypted the moment you save. You can replace or delete it later, never read it." Save secret | real (client only) | nothing |
| environments-102 | Secret dialog | Replace mode texts | "Replace <NAME>" · "The old value is destroyed when you save. Running tasks keep the old one until they finish." Name locked; Replace value; focus on value | real (client only) | runner snapshots secrets at task start |
| environments-103 | Secret dialog | Name field | Upper-cases and turns spaces/hyphens into _ as you type; hint text | real (client only) | nothing |
| environments-104 | Secret dialog | Name validation | "Give it a name." / "Start with a letter, then use capital letters, numbers and underscores." / "<NAME> already exists. Replace it from the list instead." | real (client only) | unique (workspace_id, name) on server |
| environments-105 | Secret dialog | Value field | Masked textarea; "Paste a value to store." when empty | real (client only) | nothing |
| environments-106 | Secret dialog | Available to radios | Setup only / Setup and agents; agents shows warning "Use test or read-only keys here…" | real (client only) | runner injects agent-visible secrets only into agent env |
| environments-107 | Secret dialog | Scope switch | All repositories / Repositories (repo checkboxes) / Groups (Payments, Storefront, Platform, Mobile, Data, Security) | sample | Today note: lists. repos from GitHub App; groups from workspace groups table |
| environments-108 | Secret dialog | Scope validation | "Choose at least one." | real (client only) | nothing |
| environments-109 | Secret dialog | Seal animation (special moment) | Fields hide; "Encrypting" spinner; first 18 characters turn to dots one by one; shackle closes; "<NAME> is sealed" + where it can be used; value cleared; Done closes | simulated | `POST /secrets` / `PUT /secrets/{name}` encrypting with tools/crypto.rs (AES-GCM) |
| environments-110 | Secret dialog | Saved row flash | New/replaced row moves to top and flashes (dark-mode variant) | real (client only) | nothing |
| environments-111 | Secret dialog | Cancel and close | Cancel / Escape close the dialog | real (client only) | nothing |
| environments-112 | Secrets | Secret delivery to runs | Setup sees all in scope; agents only "Setup and agents" ones | missing | runner decrypts scoped secrets per task and passes them as env vars (setup vs agent phase) |
| environments-113 | Page | Toasts | Bottom status toast, 2.6s | real (client only) | nothing |
| environments-114 | Page | Dark mode | All parts have dark variants | real (client only) | nothing |
| environments-115 | Page | Phone layout (≤820px) | Sidebar becomes a drawer, layout stacks | real (client only) | nothing |

## Server work this page needs
- New tables: workspaces, workspace_members (role), workspace_groups; environments (workspace_id, repo, status, setup_commands, services, cache_enabled, image, dockerfile_path, versions, machine_size); environment_hosts; env_blocked_hosts; env_caches; setup_runs (+ steps jsonb, log lines); secrets (ciphertext, exposure, scope, scope_list, updated_by)
- `GET /workspaces`, `GET /workspaces/{id}/members` (counts), `GET /inbox/count`
- `GET /environments`, `GET /environments/{repo}`, `PUT /environments/{repo}`
- `POST /environments/{repo}/test` + `GET /environments/runs/{id}/sse` + `GET /environments/runs/{id}/log`
- `POST /environments/{repo}/suggest` (GitHub contents API + model)
- `DELETE /environments/{repo}/cache`
- `POST /environments/{repo}/hosts`, `DELETE /environments/{repo}/hosts/{host}`, `POST /environments/{repo}/blocked/{host}/dismiss`
- `GET /secrets`, `POST /secrets`, `PUT /secrets/{name}`, `DELETE /secrets/{name}` (encrypted with tools/crypto.rs)
- Runner: setup phase before agents; setup-only HTTPS egress proxy with allowlist and refusal log, then network closed; service containers (Postgres, MySQL, Redis, MongoDB, Elasticsearch); OCI base images and Dockerfile builds; pinned toolchains; per-repo dependency cache keyed on lockfile hash; cgroup CPU/memory per machine size; workspace-hours metering; scoped secret injection
- PR merge state for the sidebar; real multi-agent runs (agent count)
- audit_logs entries for recipe, host, cache and secret changes

## Counts
real: 12 · real (client only): 51 · sample: 20 · simulated: 27 · missing: 3 · differs: 2 · total: 115
