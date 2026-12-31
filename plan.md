# lovecode plan

## Roadmap

- **Code editor:** our own, same design language as the web app, Rust core with a native macOS UI, ultra fast, with the Design option built in. First version is in `editor/` (`editor/build.sh` makes lovecode.app): the paused-session start window, files, code drawn line by line from a Rust rope, find and search, git commit and push, love's agent with the thread and live diffs, and Design mode with a canvas of drawn screens. Next: Preview and Publish from the web app, tree-sitter colors, files over 64 MB. See `editor/README.md`.
- **CLI:** `love` (backup `lovecode`), written in Rust, same server and agents. First version is in `cli/`: the "two lights" main window, one local agent on the server's own agent code, three safety modes, undo, keep and send to the cloud. It is one input line and plain rows now, with no design yet: it draws only what changed, streams answers, saves chats (`/sessions`, `love -c`) and signs in to lovecode (`love login`). Next: a look of its own on top, without slowing it. See `cli/README.md`.
- **Mobile:** native Kotlin app (answer agents, approve, review, follow tasks), on the same Rust backend.
- **Delta-style shared work:** being designed in the Design mode task first.
- **Coding agent quality:** benchmark harness, agent loop, token and latency work (see the discussion in the task thread).

Open lines: 495.
## Checklist lines still open

Every line from docs/parity whose status is not yet `real` or `real (client only)`. Lines starting with BLOCKED need a decision or something outside the code.

### 404 (1)
- [ ] **404-029** (missing) "Screen map" link: Design index only; decide whether it ships

### about (9)
- [ ] **about-006** (differs (third fact reads "Nothing merges until you say so")) Three meta facts: Restore design wording once the product decision in about-008 is made
- [ ] **about-008** (differs (built: "the tests it ran, and a pull request for you to review", because the server opens the PR itself today)) Hand-back sentence: Product rule from the design: agents stop at a branch + diff; the person presses "Open pull request". Needs new POST /agent/conversations/{id}/pull-request (human-triggered), and the agent's publish_changes tool limited to pushing the task branch without opening a PR
- [ ] **about-017** (differs (built says "sandbox" and footer "sandbox · no network")) Steps 1–5 wording: Wording follows the security model chosen in security-031
- [ ] **about-018** (differs (built: "Review PR", "You review the pull request", "Our server pushes the branch and opens the pull request")) Step 6 "Open PR": Same as about-008: human-triggered PR endpoint, then restore design copy
- [ ] **about-029** (differs (built: "every pull request waits for your review")) Belief 01 second line: Same as about-008
- [ ] **about-030** (differs (built: "sandbox … no keys inside"); link real) Belief 03: Follows security-031
- [ ] **about-031** (differs (built: "you can delete any task whenever you like")) Belief 04 retention claim: Job that deletes a task's workspace folder when the task closes or is deleted (today the folder stays on the server)
- [ ] **about-033** (differs (item 1 built "Merge into your branch without you"; item 4 built "your tests ran in the sandbox, or the agent tells you plainly why they couldn't")) Six lines we won't cross: Item 1: about-008. Item 4: dependencies available offline in the sandbox so the project's own test suite can run (see security-036)
- [ ] **about-038** (differs (built footer has no "Screen map" link)) Link columns: Add the /screens route link, or drop it from the design deliberately

### acceptable-use (7)
- [ ] **acceptable-use-028** (missing) CSAM reported to the authorities (04): BLOCKED: legal process and a reporting channel (e.g. NCMEC) decided with counsel; abuse review tooling
- [ ] **acceptable-use-029** (missing (no plans, no per-user limits)) Plan limits on concurrent tasks, run time and storage, shown on pricing (07): Plan limits table + enforcement in POST /agent/runs (concurrency, run time) and storage quota; BLOCKED with billing
- [ ] **acceptable-use-030** (missing) "We'll contact you before taking any other step" on heavy use (07): Usage report per account (GET /admin/usage exists for the operator) + email
- [ ] **acceptable-use-032** (missing) Enforcement: pause tasks, restrict features, suspend or close accounts (10): users.status (active/suspended), run blocking for suspended users, operator endpoints to pause runs and suspend accounts, audit log
- [ ] **acceptable-use-033** (missing) Notice and appeal by replying (10): Email provider + notice templates
- [ ] **acceptable-use-034** (missing) Told before material changes (11): Email broadcast + GET /notices
- [ ] **acceptable-use-037** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### agents (3)
- [ ] **agents-014** (sample) Setup and Organization links, Members 48: member count from `GET /workspaces/{id}/members`
- [ ] **agents-055** (simulated) Suggest rules: on a real workspace it starts from an outline; reading the repository to suggest rules needs a server endpoint that asks a model
- [ ] **agents-079** (missing) Agents load skills by description: runner offers skill descriptions to agents and loads steps on demand (registry)

### analytics (4)
- [ ] **analytics-001** (differs (see org-001 … org-024, listed once there)) Shared team sidebar: see org.md
- [ ] **analytics-010** (30) Range: 90)
- [ ] **analytics-045** (simulated (preview only)) "Analytics didn't load": hourly aggregation job with a status; page shows this when the latest run failed
- [ ] **analytics-046** (simulated) "Show yesterday's": GET /workspaces/{ws}/analytics?as_of=last_good (keep the last successful snapshot)

### app (9)
- [ ] **app-006** (differs) ⌘K shortcut: App's ⌘K opens the command palette (palette.html design), not New task. Decide which design wins; if both, give New task its own shortcut
- [ ] **app-007** (differs) Search tasks button: App opens the ⌘K palette, which searches tasks in memory. Server-side search for many tasks: GET /agent/conversations?q= (title + message text)
- [ ] **app-011** (differs) Running row: Spinner, title, repo and elapsed are real; "· 4 agents" is not shown (team is labels on one agent). Needs a real agent count per task once separate agents exist (runs.agents or a run_agents table)
- [ ] **app-052** (differs) Durations kept: Durations are only in memory for runs watched live; reloading loses them. Needs tool and reasoning ms stored in message parts (runner adds ms on tool-call-output-* and reasoning-end)
- [ ] **app-078** (differs) Connect more repositories: App opens GitHub's app install page (manageUrl) instead of Settings; both reach the same place
- [ ] **app-079** (differs) Repo locked in a task: App fixes repo and branch for an open task and offers "Start a new task on another repository". Intentional: a task's workspace is one repo
- [ ] **app-090** (differs) Hint line: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)
- [ ] **app-106** (sample) Thread content: Design content only; the app shows the real task's messages from GET /agent/conversations/{id}
- [ ] **app-109** (sample) Workspace switcher and team nav: Workspaces don't exist on the server: needs workspaces, members tables and endpoints (covered by the org/admin parity files)

### audit (2)
- [ ] **audit-041** (missing) Everything is recorded: Written today: sign-ins, sessions, people, invites, groups, roles, tasks, runs, pull requests, pushes, provider keys, workspace, audit exports and destinations, API tokens. Still to write: SCIM, policies and exceptions, Reviewer sign-off, inbox approvals, GitHub webhooks, budgets, billing (those features don't exist yet)
- [ ] **audit-043** (missing) Location and device: IP and device are captured on every row; the city needs a GeoIP database (none chosen)

### automations (9)
- [ ] **automations-016** (sample) Setup and Organization links, Members count 48: member count from `GET /workspaces/{id}/members`
- [ ] **automations-021** (sample) Workspace hours used "23.4 of 12,000": workspace-hours metering + plan pool from billing
- [ ] **automations-039** (differs (the card shows Needs attention when the tool is disconnected; events that arrive meanwhile aren't queued)) Jira stopped callout: token health checks and a queue of events replayed on reconnect
- [ ] **automations-040** (differs (Reconnect goes to Integrations, where the tool's OAuth reconnects it)) Reconnect Jira: replay queued events on reconnect
- [ ] **automations-060** (sample) Start branch menu: branches from `GET /integrations/github/branches`
- [ ] **automations-061** (differs (Planner alone works the event alone; the other presets run the whole team)) Agents menu: team presets in the run starter
- [ ] **automations-062** (differs (the workspace's members are real; on-call and a group's lead fall back to the task's owner)) Approver menu: PagerDuty on-call lookup; group leads
- [ ] **automations-070** (simulated) Steps animation (special moment): estimates from past runs of similar tasks; branch naming rule
- [ ] **automations-079** (differs (starts on the comment, on the pull request's branch; the work goes to the task's own branch, not a commit on that pull request, and no reply is posted)) PR comment trigger: push to the pull request's branch and reply

### blog-post (7)
- [ ] **blog-post-003** (differs) One page per slug: Built route /blog/$slug loads the post by slug; unknown slug → the 404 page. Matches the design for the reviewer post; others see blog-post-040
- [ ] **blog-post-018** (differs) Section 3 claim: Not true yet: one agent per run. Needs role agents
- [ ] **blog-post-021** (missing) Section 4 claim: Needs the reviewer run built with exactly that context
- [ ] **blog-post-023** (missing) Section 5 claim with link to changelog #v2-4: Needs blocking reviews, an overrule action, comments posted on the GitHub PR
- [ ] **blog-post-034** (differs) Section 7 takeaways: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)
- [ ] **blog-post-040** (differs) "This post is being written" page: Built shows title, a note "We publish a story when it is finished… next post in about two weeks", and a link to the lead post. Needs the 10 articles written, then this state goes away
- [ ] **blog-post-043** (missing) "Screen map" link: Design index only; decide whether it ships

### blog (5)
- [ ] **blog-006** (sample) Stat: "2 wks between posts": Compute from post dates (median gap) or drop
- [ ] **blog-013** (differs) Filter in the address: Built uses ?topic=engineering (validated search param; unknown topics dropped). Same behaviour, different URL form; decide which
- [ ] **blog-016** (differs) Post links: Built: each row opens its own /blog/$slug; 10 of 11 show a "This post is being written" page. Needs the 10 articles written
- [ ] **blog-024** (sample) 11 posts: Several posts describe features that are not built (reviewer blocking, phone steering, restore in 9s, Auto/Fast/Deep, Tasks API, "nothing ships until you press the button"). Content must match the product when published
- [ ] **blog-031** (missing) "Screen map" link: Design index only; decide whether it ships

### board (1)
- [ ] **board-001** (differs (see org-001 … org-024, listed once there)) Shared team sidebar: see org.md

### careers (6)
- [ ] **careers-020** (sample (benefits are not company policy yet)) Four benefit groups: BLOCKED: needs the user's real benefits package before launch
- [ ] **careers-024** (sample (six invented roles)) Role rows: careers-030
- [ ] **careers-025** (sample) Role body: careers-030
- [ ] **careers-026** (sample) Role side facts: careers-030
- [ ] **careers-030** (sample (hard-coded in careers.data.ts)) Source of roles: BLOCKED: the user's real openings. Then either a static roles file edited by the team, or new GET /careers/roles from a roles table (id, title, team, location, type, about, do[], bring[], nice[], open)
- [ ] **careers-045** (differs (no "Screen map" link)) Link columns: Add /screens link or drop from design

### changelog (19)
- [ ] **changelog-015** (sample) Entry: Reviewer reads every line and can say no: Release not shipped: blocking line-level reviews don't exist. Needs reviewer agent with line comments and a blocking state
- [ ] **changelog-017** (sample) New / Better / Fixed list: Not built: needs review comments posted to the GitHub PR (pulls review comments API)
- [ ] **changelog-018** (sample) Entry: Steer from your phone from the notification: Release not shipped: no phone app or actionable notifications
- [ ] **changelog-020** (sample) New / Better / Fixed list: Needs phone apps, push, pause, notification grouping
- [ ] **changelog-021** (sample) Entry: Workspaces that shrug off a restart: Not true today: restart marks runs failed. Needs resume + snapshots
- [ ] **changelog-023** (sample) New / Better / Fixed list: Needs snapshots, cached dependency layers; the incident link points at sample status data
- [ ] **changelog-024** (sample) Entry: Bring your own keys, then Auto / Fast / Deep: Own keys and self-hosted endpoint are real (/providers with base_url); Auto/Fast/Deep routing per task and per role is not
- [ ] **changelog-026** (sample) New / Better list: Not built / not true: needs spend caps; keys are stored unencrypted in api_key_ciphertext
- [ ] **changelog-027** (sample) Entry: Agents now work as a team (Major): Not true yet: one agent per run, team is labels. Needs role agents
- [ ] **changelog-029** (sample) New / Better list: Needs mention routing, plan edit, parallel coders
- [ ] **changelog-030** (differs) Entry: Create a new branch from the composer: Partly real: a new work branch from a base exists; "lives only inside the workspace until you open the PR" isn't, because the agent pushes
- [ ] **changelog-032** (differs) New / Fixed list: Composer branch picker real (/integrations/github/branches); API part needs the /v1 API; 1,000+ branches needs paging in github_branches
- [ ] **changelog-033** (sample) Entry: Tasks API (Preview), link to docs #api: Not built: needs /v1 API
- [ ] **changelog-035** (differs) New list: SSE exists for runs (GET /agent/runs/{id}/sse); API tokens don't. Needs api_tokens + /v1 events
- [ ] **changelog-036** (sample) Entry: The Tester tries to break things on purpose: Not built: needs tester role with repeated runs and flaky detection
- [ ] **changelog-040** (sample) New / Better list: Not built
- [ ] **changelog-041** (differs) "Before August 2026" box with Open the docs link: No docs archive exists; link goes to /docs. Needs either an archive section or different copy
- [ ] **changelog-046** (sample) Releases content: Releases should be one content file written when real releases ship (and later an RSS feed); today's entries describe features that don't exist
- [ ] **changelog-050** (missing) "Screen map" link: Design index only; decide whether it ships

### compliance (1)
- [ ] **compliance-064** (simulated) Nothing open: Driven by real data

### contact (2)
- [ ] **contact-045** (sample (no staffed support or on-call exists)) Reply-time table: BLOCKED: staffing and an on-call rota are business decisions; plan tier lookup if Enterprise routing should be automatic
- [ ] **contact-046** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### cookies (3)
- [ ] **cookies-039** (missing (Settings has no cookie choices)) In short: change choices "below or in your settings": A privacy row in Settings reusing the same panel
- [ ] **cookies-041** (missing) Ask for consent again when a cookie changes (06): Version the consent value; show a consent prompt when the version changes
- [ ] **cookies-044** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### customers (1)
- [ ] **customers-040** (missing) "Screen map" link: Design index only; decide whether it ships

### docs (18)
- [ ] **docs-019** (sample) Pill "Docs, updated 18 Dec 2026": Fixed date. Needs the date from the docs content's last change (build-time from git, or a docs_updated_at in the content file)
- [ ] **docs-031** (differs) Intro promise: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)
- [ ] **docs-034** (differs) Text: type a new name, "Create branch"; branch exists only in the workspace until you open the PR: New branch from base exists (work_branch); "only in the workspace" fails because the agent pushes, see docs-031
- [ ] **docs-037** (missing) "The Planner replies first with a plan you can edit": Needs a planner step that posts an editable plan and waits (plan message type + edit/approve endpoint)
- [ ] **docs-038** (differs) Ready for review state + phone notification + review view link: No "ready for review" task state or notification. Needs task status ready_for_review on conversations and push notifications; link should open /review/$id of a real task
- [ ] **docs-039** (differs) Intro: four roles share one workspace and thread; @mention any: One agent per run today; @mentions not routed. Needs role agents + mention routing
- [ ] **docs-040** (differs) Role cards (Planner, Coder, Tester, Reviewer) with handles and two paragraphs each; Reviewer links to the blog post: Same as docs-039; formatter/linter run and repo test commands "set in settings" need a test-command setting (new field in repo settings)
- [ ] **docs-041** (missing) Steer a running task: Runs can be cancelled (POST /agent/runs/{id}/cancel) but not paused or steered mid-run. Needs POST /agent/runs/{id}/pause, /resume, and mid-run message injection
- [ ] **docs-042** (differs) Intro: fresh machine, toolchain, no network: Shell has no network (bubblewrap). It is a folder on one server, not a fresh machine; toolchain is whatever the server has
- [ ] **docs-043** (missing) Note: dependencies installed before agents start; Planner asks before new packages: Needs a prepare step (install from lockfile with network, then cut network)
- [ ] **docs-044** (differs) Lifecycle text: work saved continuously, comes back after restart: Restart marks runs failed (recovery.rs). Needs resume
- [ ] **docs-046** (differs (all set but disk: CPU and memory by machine size, 4 CPU · 8 GB by default, in a cgroup per task; no network; 6 hours of active time per run, paused time not counted; tasks at once by plan; kept 14 days)) Limits table: 30 GB disk cap: needs filesystem project quotas (XFS/ext4 prjquota) or a disk image per task on the VM
- [ ] **docs-049** (differs) "Keys are encrypted at rest and never visible inside a workspace": provider_profiles.api_key_ciphertext is written with the plain key. Needs AES-GCM on write
- [ ] **docs-050** (missing) .agents/providers.yml example + Copy: The server doesn't read .agents/providers.yml. Needs repo config loading at run start + secrets references to Settings
- [ ] **docs-051** (missing) Auto, Fast and Deep table: Needs mode → model/reasoning mapping per provider (reasoning_effort exists) and per-role override
- [ ] **docs-052** (missing) Usage and spend limits: Token usage is recorded per run (usage events, /admin/usage). Needs spend limits per provider and per task + pause-and-ask
- [ ] **docs-060** (missing) Errors table: 401 invalid_token and 403 repo_not_installed are answered by /v1; still needs 409 branch_exists, 429 with Retry-After on /v1 and 402 spend_limit
- [ ] **docs-068** (missing) "Screen map" link: Design index only; decide whether it ships

### download (4)
- [ ] **download-017** (missing) Copy and 4 bullets: The Mac app doesn't exist. Needs the native Mac app (menu bar, global shortcut, notifications) on the existing API; quiet notifications need a "task ready / has a question" event feed (new GET /events/stream or push)
- [ ] **download-019** (missing) Copy and 4 bullets: Phone apps don't exist. Needs iOS and Android apps, push notifications (APNs/FCM, new device_tokens table + POST /devices), actionable answers (agent questions with choices, see product checklist), voice input
- [ ] **download-038** (differs) 4 answers: "Until you open the pull request" is not true today, see product checklist (agent opens it)
- [ ] **download-043** (missing) "Screen map" link: Design index only; decide whether it ships

### dpa (19)
- [ ] **dpa-034** (missing (no way to accept or sign the DPA)) Accepting the DPA as a business customer (01): Org-level acceptance record (org_id, dpa_version, accepted_by, accepted_at) and an accept action in org settings; BLOCKED: counsel-approved text
- [ ] **dpa-035** (missing) Personnel can't read task content unless a task is shared with support (04): security-061 time-boxed support access
- [ ] **dpa-036** (missing) 30 days' notice before adding or replacing a subprocessor; objection (06): Subscriber list for subprocessor changes (email provider) + notice process
- [ ] **dpa-038** (differs (self-serve export of the account and of a workspace, closing the account, per-chat and all-chats delete; no search across data)) Find, export and delete features for data subject requests (07, 10): Search across chats for data subject requests
- [ ] **dpa-039** (missing) Breach notice within 48 hours of confirming (08): Incident runbook + email to org admins (email provider + org admin list)
- [ ] **dpa-040** (missing) Delete within 30 days after the agreement ends, backups within a further 35; written confirmation on request (10): Org/account deletion job + backup expiry; confirmation template
- [ ] **dpa-041** (missing) Third-party audit reports and pen test summaries under confidentiality (11): BLOCKED: SOC 2 and pen test not done
- [ ] **dpa-042** (missing) Enterprise region choice (12, Annex 3): BLOCKED: single region; needs per-org region routing
- [ ] **dpa-043** (differs (bubblewrap sandbox per command on a shared server)) Annex 2: per-task virtual machine, destroyed afterwards: security-031
- [ ] **dpa-044** (missing (no prefetch; agents can't install packages)) Annex 2: dependencies prepared in advance, mounted read-only: security-036
- [ ] **dpa-046** (differs (HTTPS; only model keys encrypted, one server key)) Annex 2: TLS 1.2+, AES-256 at rest, managed key service with yearly rotation, per-account envelope encryption: security-045 to security-048
- [ ] **dpa-047** (missing) Annex 2: SSO and hardware keys for personnel, time-limited prod access, weekly reviews: BLOCKED: operational practice
- [ ] **dpa-048** (differs (audit_logs table exists; no alerts; no 30-day purge)) Annex 2: admin actions and production access logged; alerts; logs kept 30 days: Audit logging of admin actions, alerting, 30-day purge job
- [ ] **dpa-049** (missing) Annex 2: peer review, dependency and secret scanning, annual pen test: CI dependency and secret scanning; BLOCKED: pen test
- [ ] **dpa-050** (missing) Annex 2: encrypted backups 35 days, tested restores, recovery procedures: Backup + restore drill
- [ ] **dpa-051** (missing) Annex 2: incident response plan practised yearly; vendor reviews: BLOCKED: business process documents
- [ ] **dpa-052** (missing (server sends no email at all; sign-in uses passwords and codes, not links)) Annex 3: email provider sends "sign-in links and service notifications": Choose an email provider; align wording with the actual sign-in method (see verify.md)
- [ ] **dpa-053** (missing) Annex 3: payment processor, support platform, error monitoring (task content excluded): BLOCKED: vendors not chosen
- [ ] **dpa-056** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### emails (7)
- [ ] **emails-026** (missing) Verify with one click: signed one-click link `GET /auth/verify?token=` that marks the email verified
- [ ] **emails-037** (missing) Reply by email: reply by email needs inbound mail (Resend inbound or SES) on a domain with MX records: the user's step; the sent email says to open the task instead
- [ ] **emails-049** (differs) Options line and buttons: extra hours at a price are left out while payments are BLOCKED
- [ ] **emails-054** (sample) Buttons and yearly note: invoice PDF (BLOCKED with payments)
- [ ] **emails-055** (missing) Real send: BLOCKED: needs the payment provider the user hasn't chosen (its invoice.paid webhook and PDF)
- [ ] **emails-064** (differs (opens /account/restore/{token}, a signed link good until the deletion day, which restores the account; the purge job deletes it after)) Restore my account: nothing
- [ ] **emails-065** (missing) Reply line: Reply-To a monitored inbox

### enterprise (26)
- [ ] **enterprise-007** (differs) Locked policy "A person opens every pull request": The agent's publish_changes tool pushes a branch and opens the PR itself today. Needs PR opening moved to a user action (new POST /agent/conversations/{id}/pull-request) and the agent tool limited to the workspace
- [ ] **enterprise-017** (differs) Hint line: The real admin policies page (/admin/policies) is sample; no policy table or audit event on change. Needs org_policies table (versioned) + PUT /orgs/{id}/policy writing audit_logs
- [ ] **enterprise-021** (differs) Layer 1 Sealed workspace claim: Shell has no network (bubblewrap --unshare-all), but workspaces are not deleted when a task closes. Needs workspace cleanup on close/delete/merge
- [ ] **enterprise-022** (differs) Layer 2 Key custody claim: provider_profiles.api_key_ciphertext is written with the plain key (settings.rs update_provider binds it unencrypted). Needs AES-GCM encryption on write (tools/crypto.rs has decrypt only) and an egress proxy limited to approved endpoints
- [ ] **enterprise-023** (differs) Layer 3 Repository boundary claim: GitHub App with selected repos is real. The agent holds a GitHub token and can call the GitHub API and push. Needs the token kept out of the agent's reach except for the user-pressed PR
- [ ] **enterprise-024** (differs) Layer 4 Human gate claim: Same as enterprise-007; also the branch may be main today
- [ ] **enterprise-026** (missing) Single sign-on claim: Needs SAML 2.0 SP + OIDC login per organization (new /auth/sso/{org}/start, /auth/sso/{org}/callback, ACS endpoint), sso_connections table
- [ ] **enterprise-027** (missing) SCIM provisioning claim: Needs SCIM 2.0 server: /scim/v2/Users, /scim/v2/Groups with bearer token per org
- [ ] **enterprise-028** (missing) Verified domains claim: Needs org_domains table + DNS TXT verification job
- [ ] **enterprise-029** (missing) Enforced sign-in claim: Needs org policy flag checked in /auth/login, /auth/oauth/*
- [ ] **enterprise-031** (differs) Roles table: No organizations, members or roles exist on the server (users only). Needs organizations, memberships(role) tables and role checks on every endpoint
- [ ] **enterprise-032** (missing) Group-limited repositories note: Needs groups + group_repositories tables and checks when starting a run
- [ ] **enterprise-036** (sample) Example audit table: Example by design. The real log (admin/audit page) needs GET /orgs/{id}/audit with filters from audit_logs
- [ ] **enterprise-037** (missing) Stream or export claim: Needs audit stream sinks (signed webhook, retries) + export endpoint
- [ ] **enterprise-038** (missing) Tamper-evident claim: audit_logs has no hash chain. Needs prev_hash/hash columns and a verify job
- [ ] **enterprise-039** (differs) Agent actions logged claim: run_events records tool calls per run, but not in audit_logs and not searchable by an admin. Needs workspace.command / file.changed audit events
- [ ] **enterprise-043** (missing) Region claim itself: BLOCKED: one VM today. Needs runner hosts and databases per region and an org region setting routing runs
- [ ] **enterprise-044** (differs) 500 parallel workspaces: No per-org parallel limits or runner pool. Needs runner pool and a per-org cap
- [ ] **enterprise-045** (differs) ~8s workspace start: Not measured. Needs start-time metric per run (clone + ready)
- [ ] **enterprise-046** (differs) 99.9% monthly uptime: BLOCKED: contract term; needs uptime measurement (status page history)
- [ ] **enterprise-047** (differs) 1 hour urgent response: BLOCKED: support rota and agreement
- [ ] **enterprise-057** (missing) "Screen map" link: Design index only; decide whether it ships
- [ ] **enterprise-060** (missing) Parallel limit (real): Needs a per-member running-run count check in POST /agent/runs and a queue
- [ ] **enterprise-061** (missing) History retention (real): Needs a nightly retention job deleting conversations/messages/run_events older than the org's history_days
- [ ] **enterprise-062** (missing) Versioned policy (real): Needs org_policy_versions table and GET/PUT /orgs/{id}/policy
- [ ] **enterprise-063** (missing) Second approval (real): Needs review approvals table and a check before the user-pressed PR

### environments (5)
- [ ] **environments-023** (sample) Organization links: Admin console, Members (count 48), Policies, Audit log, Settings: Today note: count. member count from `GET /workspaces/{id}/members`
- [ ] **environments-036** (differs (setup says each service wasn't started: the runner has no container runtime yet)) Steps: Services: service containers next to the sandbox (a container runtime on the runner)
- [ ] **environments-067** (differs (saved; every image runs on the runner's own standard toolchain)) Image radio cards: runner support for OCI base images (the sandbox uses the host /usr)
- [ ] **environments-068** (differs (the path is saved; nothing builds it yet)) Dockerfile path field: image build service (rootless BuildKit/Podman) and image cache
- [ ] **environments-069** (differs (pins are saved; the runner's installed versions are used)) Pinned versions: toolchain installs per pinned version in the image

### forgot (1)
- [ ] **forgot-013** (sample (fixed task names; the visitor isn't signed in)) Team keeps working: Keep as illustration, or drop the task names; there's no signed-in user to read before reset

### inbox (2)
- [ ] **inbox-001** (differs (see org-001 … org-024, listed once there)) Shared team sidebar: see org.md
- [ ] **inbox-057** (sample) Empty inbox version: answered-today count, agents resumed and time spent from GET /workspaces/{ws}/inbox/stats?since=today

### index (6)
- [ ] **index-007** (differs) Narrow screens: Built header adds a burger and a drop-down menu on every page (the other designs have it, the home design does not). Decide which; no server work
- [ ] **index-008** (differs) Signed-in visitor: Built route redirects anyone with a token to /chat. Keep or drop by decision; no server work
- [ ] **index-041** (differs) Row 2 copy: Copy promises separate planner / coder / tester / reviewer agents; today the team is labels on one agent run. Needs real role agents in the runner (child runs per role, parent_run_id already exists in runs)
- [ ] **index-043** (differs) Row 3 copy: Runs do continue server-side, but a server restart marks running runs failed (recovery.rs) instead of resuming. Needs run resume from run_events after restart
- [ ] **index-045** (differs) Row 4 copy: Reviewer comments and test results are not produced as data today. Needs run output: summary, checks, review notes stored per run
- [ ] **index-052** (differs) Resources column: Built footer has no "Screen map" (screens.html, the design index). Decide whether it ships; no server work

### integrations (12)
- [ ] **integrations-014** (sample) Setup and Organization links, Members 48: member count from `GET /workspaces/{id}/members`
- [ ] **integrations-019** (sample) Sandbox node: current running task from runs
- [ ] **integrations-021** (sample) Tool nodes: connected integrations
- [ ] **integrations-036** (sample) Microsoft Teams (not connected): Microsoft Teams bot / Graph app registration
- [ ] **integrations-039** (differs (shown as not connected)) Sentry, PagerDuty (connected): Sentry integration platform app; PagerDuty OAuth app (user steps) and their server side
- [ ] **integrations-040** (sample) Datadog (not connected): Datadog OAuth app with site selection
- [ ] **integrations-044** (sample) Jira revoked callout: health check detecting revoked token; queued automation events
- [ ] **integrations-045** (simulated) Reconnect: Atlassian OAuth reconnect + replay queued events
- [ ] **integrations-052** (differs (GitHub's repositories are real; other tools' lists aren't read from their APIs)) Scope chips: conversations.list, Linear teams, Jira projects
- [ ] **integrations-067** (simulated) Teams admin-consent failure (first try): detect AADSTS65001 / admin_consent_required from Microsoft identity platform
- [ ] **integrations-068** (simulated) Copy approval link: build the tenant admin-consent URL and copy it to the clipboard
- [ ] **integrations-070** (differs (after the tool's OAuth page the browser comes back to /integrations?connected=…; the dialog's connected step isn't shown)) Connected result: show the connected step on return

### invite (4)
- [ ] **invite-019** (sample (fixed lists)) Detail for a usable repository: the workspace's agent policies for that group/repo (policies: push rules, network, secrets) so the lists say what is actually enforced
- [ ] **invite-022** (sample) "You're in, Neha.": live: name, group and repositories are real; the group’s running task count and the inviter’s note need live runs and the inbox
- [ ] **invite-033** (differs (shown in the preview only; hidden on live invites)) "Sign in with Okta instead": SSO just-in-time membership: join a workspace from a verified domain without an invite (a policy setting in Admin → SSO)
- [ ] **invite-034** (differs (shown in the preview only; hidden on live invites)) Verified domain note: as invite-033

### login (5)
- [ ] **login-005** (differs (shown only when GET /auth/methods says it's set up; real sign-in via GET /auth/oauth/github/login → /auth/callback → /chat)) Continue with GitHub: nothing for sign-in; see signup.md for new-account routing
- [ ] **login-022** (missing (login works for accounts whose email was never verified)) Unverified accounts: Decide whether unverified accounts may log in, or are sent to /verify
- [ ] **login-028** (sample (illustration before sign-in)) Timeline events: Keep as illustration: before sign-in there is no user to read. Optional: after sign-in, a real "while you were away" summary from GET /activity/since?ts= (runs finished, questions waiting)
- [ ] **login-029** (sample) Card header: Same as above
- [ ] **login-030** (sample (tags), real (client only) for the label switch) Footer tags: Same as above

### members (4)
- [ ] **members-060** (simulated) Ownership (owner only): POST /workspaces/{id}/ownership/transfer {to} with email confirmation link
- [ ] **members-071** (missing (design shows no delete)) Delete a group: nothing — list only; confirm whether a delete is wanted
- [ ] **members-072** (missing) Lead approves first: approval routing in the review/PR flow using groups.lead
- [ ] **members-082** (sample) Capability matrix: GET /workspaces/{id}/roles (capabilities) + counts; every capability enforced server-side

### mobile (44)
- [ ] **mobile-011** (differs) Kind: web push shows these on Android, desktop and an iPhone with the web app on its Home Screen (iOS 16.4+); a native app (APNs/FCM) is out of scope
- [ ] **mobile-012** (sample) Status bar, date and time: device
- [ ] **mobile-019** (missing) Kind: native app screen (or mobile web view of /chat)
- [ ] **mobile-020** (sample) Header: `GET /auth/me` + `GET /workspaces`
- [ ] **mobile-021** (sample) Headline: counts of tasks needing the user and running tasks
- [ ] **mobile-022** (sample) Hours line: workspace-hours metering
- [ ] **mobile-023** (sample) Needs you cards: `GET /inbox?needs_me=1` (questions, ready-for-review)
- [ ] **mobile-024** (sample) Running list: `/agent/conversations` + runs (exist) + per-agent activity + automation source
- [ ] **mobile-025** (sample) Start a task composer: `POST /agent/conversations` + `POST /agent/runs` (exist)
- [ ] **mobile-026** (sample) Tab bar: native tab bar; badge from `GET /inbox/count`
- [ ] **mobile-027** (missing) Kind: native app screen (or mobile web view of /chat/$id)
- [ ] **mobile-028** (sample) Top bar: conversation + run + per-agent state
- [ ] **mobile-029** (sample) Thread: `GET /agent/conversations/{id}` (exists)
- [ ] **mobile-030** (simulated) Live steps (special moment): run SSE stream `GET /agent/runs/{id}/sse` (exists) with multi-agent events
- [ ] **mobile-031** (sample) Composer: `POST /agent/conversations/{id}/messages` (exists)
- [ ] **mobile-032** (missing) Kind: native app screen opened from the notification deep link
- [ ] **mobile-033** (sample) Thread behind: conversation
- [ ] **mobile-034** (sample) Sheet: pending question from the run
- [ ] **mobile-035** (sample) Options: answer options in the question event
- [ ] **mobile-037** (simulated) Send answer: answer endpoint + resume from checkpoint
- [ ] **mobile-038** (simulated) Saved note: run checkpoints
- [ ] **mobile-039** (missing) Kind: native app screen (mobile web view possible)
- [ ] **mobile-040** (sample) Header and chips: `GET /agent/conversations/{id}/changes` (exists) + test results
- [ ] **mobile-041** (sample) File tabs: changes diff per file
- [ ] **mobile-042** (sample) Diff with Reviewer notes: Reviewer notes attached to files/lines
- [ ] **mobile-043** (sample) Checks line: run status
- [ ] **mobile-045** (simulated) Pull request opened: open PR via agent/github.rs create_pull_request (the web review page's Open PR) + request reviewer
- [ ] **mobile-046** (missing) Face ID before opening (from settings): LocalAuthentication / BiometricPrompt in the native app before the call
- [ ] **mobile-047** (missing) Kind: native app screen (or mobile web view of /inbox)
- [ ] **mobile-048** (sample) Segments: `GET /inbox?filter=`
- [ ] **mobile-049** (sample) Policy approval card: approvals inbox item
- [ ] **mobile-050** (simulated) Approve / Decline: `POST /approvals/{id}/approve` / `decline`
- [ ] **mobile-051** (sample) Review request card: review request inbox item
- [ ] **mobile-052** (simulated) Review later / Pass to Meera: `POST /inbox/{id}/snooze`, `POST /reviews/{id}/reassign`
- [ ] **mobile-053** (sample) Budget card: budget alert inbox item
- [ ] **mobile-054** (simulated) Add 300 hours / Dismiss: `PUT /billing/groups/{id}/hours` (BLOCKED if it adds paid overage before a payment provider is chosen); dismiss inbox item
- [ ] **mobile-057** (missing) Kind: native app screen (notification and device settings)
- [ ] **mobile-058** (sample) Profile: `GET /auth/me` + role
- [ ] **mobile-060** (simulated) Notify when switches: notification_prefs per user and channel (push), `PUT /me/notifications`
- [ ] **mobile-061** (simulated) Answer from the lock screen: device setting: include/omit notification actions
- [ ] **mobile-062** (simulated) Face ID to open pull requests: stored on the device
- [ ] **mobile-063** (sample) Quiet hours: the push job holds notifications in Settings' quiet hours (questions still come when 'urgent' is on); this phone mockup's line is sample
- [ ] **mobile-065** (sample) Sign out of this phone: `POST /push/unsubscribe` and `DELETE /push/subscriptions/{id}` stop push for a browser; the mockup's button isn't wired
- [ ] **mobile-066** (missing) The phone app itself: web push is real (`/push/*`, /sw.js); native iOS and Android apps are out of scope (lock-screen answers on iPhone and Face ID need them)

### onboarding (4)
- [ ] **onboarding-012** (differs (copy matches the design, but the app also has Issues write, the agent opens the PR itself, and publish_changes can push to any branch including the default one)) What the app asks for: GitHub App permission change (security.md security-053); publish_changes refuses default/existing branches; person-triggered PR endpoint
- [ ] **onboarding-016** (differs (the GitHub tab ends on /chat?github=connected, a second copy of the app)) Return from GitHub: Let the link state carry a return target, and land the GitHub tab on a small "Connected, you can close this tab" page
- [ ] **onboarding-043** (differs (no plans or usage metering; the server's own OpenAI key is used only when the person has no OpenAI key)) Included vs own key: Included models: platform keys per provider, per-user usage metering (tokens per run), plan quotas (BLOCKED: billing)
- [ ] **onboarding-068** (differs ("Nothing reaches your repository until you open the pull request": the Reviewer's publish_changes pushes the task's own branch to the repository before any pull request)) Hint: copy to say the work arrives on its own branch and nothing reaches the default branch until you merge, or hold the push until the person opens the pull request

### org-billing (11)
- [ ] **org-billing-016** (simulated) Payment failed: BLOCKED: needs a payment provider account (e.g. Stripe Billing) the user hasn't chosen; then invoice.payment_failed webhook → billing status + grace period
- [ ] **org-billing-017** (simulated) Update card: BLOCKED: payment provider's hosted card form + retry charge
- [ ] **org-billing-022** (sample) Switch to yearly dialog: BLOCKED: switching to yearly needs payments connected
- [ ] **org-billing-023** (simulated) Switch on January 1: BLOCKED: switching to yearly needs payments connected
- [ ] **org-billing-024** (simulated) Keep monthly: BLOCKED: switching to yearly needs payments connected
- [ ] **org-billing-060** (simulated) Update: BLOCKED: payment provider's hosted card form
- [ ] **org-billing-064** (simulated) PDF: PDF invoices not generated yet; the invoice is kept as a record (GET /workspaces/{id}/billing/invoices/{id})
- [ ] **org-billing-066** (simulated) Download PDF (dialog): PDF invoices not generated yet
- [ ] **org-billing-070** (missing) They get invoices and alerts: Email sending to billing contacts for invoices, receipts, payment failures and budget alerts
- [ ] **org-billing-080** (simulated) New workspace: preview state; a new live workspace shows its own figures in Filled
- [ ] **org-billing-081** (simulated) Payment failed: Driven by the payment provider's status

### org-providers (1)
- [ ] **org-providers-078** (simulated) No keys yet: Driven by real data

### org-security (3)
- [ ] **org-security-037** (simulated) Only managed devices: LEFT: no device trust signal yet; the server refuses turning it on until single sign-on provides one
- [ ] **org-security-038** (simulated) Unmanaged devices can view, not download: LEFT: same as org-security-037; download endpoints would check it
- [ ] **org-security-065** (sample) Defaults: real workspace defaults

### org (8)
- [ ] **org-010** (differs (built adds a home link at the bottom of the menu)) Extra "lovecode home" item: remove, or accept as a deliberate addition
- [ ] **org-012** (differs (built shows no ⌘K on New task; the hint sits on Search)) "New task" button with ⌘K hint: nothing (decide which control owns ⌘K)
- [ ] **org-013** (differs (built label is "Search", opens the ⌘K palette)) "Search tasks": nothing
- [ ] **org-024** (differs (built adds a menu on the name)) Account menu (Activity, Settings, Sign out): nothing (deliberate addition; keep or remove)
- [ ] **org-046** (sample) Spend tile: billing: current period spend, workspace budget (`budgets` table), next invoice date — BLOCKED: real money needs the payment provider the user hasn't chosen yet
- [ ] **org-076** (sample) GitHub-only sign-ins: members whose last sign-in went around single sign-on while it's on; still needs an enforcement date and reminder emails (sso enforcement)
- [ ] **org-083** (sample) Single sign-on card: provider and whether single sign-on is on; no SCIM yet, so no last sync time
- [ ] **org-086** (sample) Billing card: next invoice amount/date — BLOCKED: payment provider not chosen

### palette (5)
- [ ] **palette-001** (differs (the palette opens over whatever signed-in page is showing; the main window is covered by app.md)) Window behind the palette: nothing
- [ ] **palette-002** (differs (see org-001 … org-024, listed once there)) Shared team sidebar: see org.md
- [ ] **palette-042** (differs (the four agents are real separate runs; "Nothing reaches <repo> until you open the pull request" is not: the Reviewer pushes the task's own branch first)) The four agents: as onboarding-068
- [ ] **palette-058** (differs (design opens onboarding.html; built opens /workspace/new)) "Create a workspace": nothing
- [ ] **palette-067** (missing (shown as hints only, in the design and the app; pressing them outside the palette does nothing)) Shortcut hints work as shortcuts: global key handlers in the app layout for each shown shortcut

### policies (1)
- [ ] **policies-097** (simulated) New workspace preview: Driven by real data (workspace with no groups)

### pricing (13)
- [ ] **pricing-011** (differs) Pro: Start with Pro: Goes to plain sign-up; nothing records that Pro was chosen and there is no checkout. Needs /signup?plan=pro carried into a checkout after sign-up (see pricing-052)
- [ ] **pricing-017** (differs) Plan limits (parallel tasks 1/3/6, workspace hours 20/150/250 pooled, history 7/30/90 days, phone and Mac apps): Enforced when a task starts (plans.rs, GET /plans): tasks at once 1 / 3 / 6 per member (more wait in line), Free's 20 hours then new tasks wait for the 1st, Team's pooled 250 per member, a trial's 10 members; an ended trial counts as Free. Left: history isn't deleted after 7/30/90 days (a retention job would delete every Free workspace's older tasks while no one can move to Pro, since payments are BLOCKED); phone and Mac apps don't exist
- [ ] **pricing-037** (differs) Agents and tasks group: Content is fine; Auto/Fast/Deep naming and phone app don't exist yet (reasoning_effort exists). Needs the modes in the composer and the phone app
- [ ] **pricing-038** (differs) Workspaces group: See pricing-017, pricing-060
- [ ] **pricing-039** (differs) GitHub group: App and branch per task are real; shared repos/instructions and group access need organizations (see enterprise checklist)
- [ ] **pricing-040** (differs) Models group: Own keys and base_url endpoint are real for everyone (no plan gate); approved-only needs org policy
- [ ] **pricing-041** (missing) Admin and security group: Needs organizations, roles, SSO, SCIM, audit, regions (see enterprise checklist)
- [ ] **pricing-046** (missing) Workspace hour answer: Needs workspace-hour metering that pauses while a run waits for the user (pricing-060)
- [ ] **pricing-047** (missing) Running out of hours answer: Needs overage billing, a spend cap setting, usage emails (email service), Free-plan queue
- [ ] **pricing-048** (missing) Change plans or cancel answer: Needs billing provider subscriptions with proration and cancel-at-period-end
- [ ] **pricing-052** (missing) How can we pay answer: BLOCKED: needs a payment company the user hasn't chosen (Stripe or similar) for cards, invoices and tax
- [ ] **pricing-057** (missing) "Screen map" link: Design index only; decide whether it ships
- [ ] **pricing-059** (sample) Prices themselves: Sample prices (memory: Pro $24, Team $40/member). When billing exists, read from GET /billing/plans so the page and checkout never disagree

### privacy (14)
- [ ] **privacy-032** (missing (no organization or role fields)) Account details include organization and role (02): Organizations and memberships (shared with org screens)
- [ ] **privacy-034** (missing (no billing)) Billing details via a payment processor, last four digits only (02): BLOCKED: payment provider not chosen
- [ ] **privacy-036** (missing (no usage events or IP logging today)) Usage and device data incl. IP and approximate location (02): Decide what to log; if kept, an events table with IP and 30-day purge
- [ ] **privacy-037** (missing) Product news only if you opt in, unsubscribe any time (03): users.marketing_opt_in + unsubscribe link endpoint GET /email/unsubscribe?token=
- [ ] **privacy-040** (missing) Enterprise customers choose the region (07): BLOCKED: one server today; needs a second region and per-org region routing
- [ ] **privacy-041** (missing (task folders stay)) Retention: workspace 7 days after close or at once on delete (08): Workspace cleanup job + delete on chat delete
- [ ] **privacy-044** (missing) Retention: operational logs 30 days (08): Purge job over logs, run_events, audit_logs
- [ ] **privacy-045** (missing (no backup policy documented in the repo)) Retention: encrypted backups 35 days rolling (08): Database backups with encryption and 35-day expiry
- [ ] **privacy-047** (missing) Retention: billing records per tax law (08): BLOCKED with billing
- [ ] **privacy-049** (differs (only keys encrypted; no share-with-support control)) Protection claims: encryption at rest, staff can't read without a share (09): security-046 to security-048, security-061
- [ ] **privacy-050** (missing) Breach notice to you and authorities as law requires (09): Incident process + email provider to notify affected users
- [ ] **privacy-052** (missing) Reply to requests within 30 days (10): Business: someone answers contact messages with topic "Account and sign-in" (needs contact-033 delivery)
- [ ] **privacy-055** (missing) Material changes notified by email or in app (13): Email broadcast + in-app notice (GET /notices)
- [ ] **privacy-058** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### product (11)
- [ ] **product-009** (differs) Chapter 01 copy: The app has reasoning effort (none/auto/low/medium/high in RunRequest) but no Auto/Fast/Deep choice by that name. Needs the composer to offer Auto/Fast/Deep mapped to reasoning_effort, and screenshot/log attach (POST /uploads exists)
- [ ] **product-014** (differs) Chapter 06 copy: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)
- [ ] **product-022** (differs) Branch note: Branch creation from main exists (work_branch), but the push happens at publish without a press, see product-014
- [ ] **product-034** (differs (the default branch is refused for every push and there is no merge tool; "Tester never skips tests" and "Reviewer never approves unread" have no enforcement)) Promises in "Never" lines: Enforcement for the Tester and Reviewer promises
- [ ] **product-039** (differs) "Cannot reach" list: Shell runs under bubblewrap --unshare-all (no network), but the agent's own tools (web_search, GitHub API) do reach out. Decide wording or move those tools out of the workspace
- [ ] **product-041** (differs) Fact: survives restarts: Server restart marks running runs failed with "press retry" (recovery.rs). Needs resume from run_events
- [ ] **product-042** (differs) Fact: can't leak: See product-039
- [ ] **product-043** (missing) Fact: thrown away when done: Needs workspace folder deleted on conversation delete/close and on PR merge (GitHub webhook pull_request closed)
- [ ] **product-053** (differs) Gate line: Same as product-014
- [ ] **product-060** (differs) Step 3 Bring your model keys: Keys and custom endpoints exist (/providers, base_url). Auto/Fast/Deep naming does not, see product-009
- [ ] **product-065** (missing) "Screen map" link: Design index page only; decide whether it ships

### repos (7)
- [ ] **repos-039** (sample) Review rule note: default review rule from policies
- [ ] **repos-050** (missing) Gate 1 Agent branch: the text is shown, but nothing deletes lc/ branches: cleanup job 7 days after PR close
- [ ] **repos-052** (sample) Gate 3 Agent review: custom agents per repo; review notes block opening
- [ ] **repos-053** (sample) Gate 4 People: review rules + approvals records
- [ ] **repos-058** (sample) Dot tooltip: task stage text from runs/approvals
- [ ] **repos-060** (differs) Replay #PR: hidden on live pages: the server keeps a task's start and end, not each gate's time
- [ ] **repos-061** (differs) Replay end: as repos-060

### review (10)
- [ ] **review-016** (differs) Lead: Real task shows the first paragraph of the user's request. Needs an agent-written hand-off summary saved at run end (runs.summary or a `handoff` part)
- [ ] **review-030** (missing) Test mosaic: Real task: "The agent has not reported test results…". Needs per-test results: test_results (run_id, suite, name, status, duration_ms, written_by_agent, broke_first) from a JUnit/Vitest JSON reporter run in the sandbox
- [ ] **review-037** (differs) Split disabled when narrow: App falls back to Unified; check the disabled state and tooltip match
- [ ] **review-056** (differs) Ask agents to change: Real task sends a prompt into the conversation (POST /agent/runs) and shows one "Agent" reply in the note; no live per-step lines, no commit hash, no re-run result. Needs: stream run progress into the note (follow the run's SSE), commit per change (workspace git commit, return sha), checks re-run result (run_checks)
- [ ] **review-065** (differs) Description: Real task fills it from the request, the file list, the Reviewer's summary bullets, the recorded checks and the last reply; no written Why/How yet
- [ ] **review-069** (differs) Ask for review on GitHub: Real task starts empty with a "Add a GitHub username" box. Needs suggested reviewers: GET /integrations/github/collaborators?repo= (repo collaborators / CODEOWNERS / recent reviewers)
- [ ] **review-086** (differs) Comments posted: Same: not confirmed from GitHub (review-071)
- [ ] **review-097** (simulated) /review/sample: Keep as a demo; it is not a real task
- [ ] **review-098** (sample) Sample diff and story: Design content; real tasks use their own data
- [ ] **review-099** (differs) Nothing reached GitHub until you press: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task). Fully true needs publish_changes to stop pushing

### roles (8)
- [ ] **roles-018** (sample) Permissions: enforcement in environments, secrets and repo-connect endpoints
- [ ] **roles-019** (sample) Permissions: enforcement in publish_changes / PR flow (branch rules, approval)
- [ ] **roles-021** (sample) Permissions: enforcement on billing endpoints
- [ ] **roles-022** (sample) Permissions: enforcement on policies and SSO endpoints
- [ ] **roles-023** (sample) Permissions: enforcement on audit endpoints
- [ ] **roles-026** (simulated) Access ends: the reminder email a week before (stored now: each assignment gets expires_at and the role stops counting then)
- [ ] **roles-027** (simulated) Must sign in with: role.sign_in honoured by the SSO enforcement (allow GitHub sign-in for this role)
- [ ] **roles-047** (missing (design has no delete)) Delete a custom role: nothing — confirm whether wanted

### runners (14)
- [ ] **runners-018** (sample) Copy: The traced task comes from a real recent run (GET /admin/runners/trace?run=)
- [ ] **runners-020** (sample) Map: Pool, runner, bucket and endpoint names from GET /admin/runners/pools and settings
- [ ] **runners-021** (simulated) Trace the task: GET /workspaces/{id}/runners/trace?run= builds the trace from a real run's events; the wall still draws the sample trace until a company runner runs tasks (the runner program isn't built)
- [ ] **runners-022** (simulated) Stayed inside ledger: Same trace data
- [ ] **runners-023** (simulated) Left the network ledger: Same trace data
- [ ] **runners-024** (simulated) Verdict: Same trace data; pin state from provider rules
- [ ] **runners-028** (sample) Pick another region: Admin count from workspace members
- [ ] **runners-030** (simulated) Start the move: BLOCKED: needs servers and databases in each offered region; the live page says the move isn't offered
- [ ] **runners-031** (simulated) Cancel the move: BLOCKED: same as the move
- [ ] **runners-033** (missing) Multi-region data plane: BLOCKED: needs servers and databases in each offered region (today one VM and one Postgres)
- [ ] **runners-060** (sample) Install step: Published Terraform module, CloudFormation template, Helm chart, Docker image and install script
- [ ] **runners-065** (simulated) Done: Same endpoints
- [ ] **runners-066** (simulated) Closed while waiting: Same endpoints
- [ ] **runners-068** (missing) The runner itself: BLOCKED: the runner program and its installers (Terraform module, CloudFormation template, Helm chart, Docker image, Linux service) are a separate product that isn't built; the server side (register, heartbeat, drain, placement) is ready for it

### security (40)
- [ ] **security-004** (differs (built: "your code leaves only as a branch our server pushes for a pull request you review")) Lead: Human-triggered PR: new POST /agent/conversations/{id}/pull-request; agent may only push its own task branch
- [ ] **security-005** (differs (built: "One sandbox per task", "Keys never enter the sandbox")) Four facts: security-031 (per-task machine) for fact 1; others true today
- [ ] **security-006** (differs (says "sandbox" for "workspace")) Intro copy: Wording follows security-031
- [ ] **security-007** (differs (GitHub node says "Reached only by our server")) Outside nodes: Wording follows security-031
- [ ] **security-009** (differs ("Our server"; third chip "Push and PR" instead of "Diff gate")) Control plane box: Diff gate = security-004 (diff out, person opens PR)
- [ ] **security-010** (differs (titled "Sandbox · T-48213")) Workspace window: node_modules read-only mount needs security-036; title follows security-031
- [ ] **security-011** (differs ("Your branch cloned in", "Commits out, pushed by the server")) Egress labels: security-004
- [ ] **security-012** (differs ("Every other task · Not mounted in this sandbox")) Every other workspace: security-031
- [ ] **security-021** (simulated (scripted; built outputs were edited toward the real sandbox, e.g. "Could not resolve host: github.com", "ls .." showing only T-48213)) Scripted outputs: Optional: a server test that runs the same commands in the real sandbox and asserts the page's outputs, so the demo never lies
- [ ] **security-022** (differs (built explanations describe namespaces and say agents can't install packages yet)) Explanations: security-036 for the package claim; security-031 for "own virtual machine"
- [ ] **security-028** (differs (built: own folder on one Linux server, bubblewrap per command; "Planned: a machine per task")) Section lede: security-031
- [ ] **security-029** (missing) "One task, one machine": security-031
- [ ] **security-030** (differs (fresh clone into a folder; no image)) "Fresh every time": security-031
- [ ] **security-031** (missing) Per-task virtual machine: Runner service that boots one microVM (e.g. Firecracker) per task from a base image, mounts the branch snapshot, runs the agent's commands inside, and destroys it on close; scheduler + quotas
- [ ] **security-032** (missing) "Survives restarts": VM/disk snapshotting and resume in the runner service
- [ ] **security-033** (differs (CPU, memory and processes capped per task by a cgroup, 6 hours of active time per run; no disk cap)) "Limited by design": Disk quota per task (filesystem project quotas or a disk image per task)
- [ ] **security-034** (differs (unprivileged namespaces; no seccomp filter)) "No privileged access": Seccomp profile for sandboxed commands
- [ ] **security-035** (missing (task folders stay)) "Gone when done": Cleanup job (7 days after close) + delete on conversation delete
- [ ] **security-036** (missing (built: "No downloads, for now")) "Dependencies prepared in advance": Pre-task dependency fetch outside the sandbox (npm/pnpm/cargo/go/pip lockfiles), read-only mount or offline cache into the sandbox
- [ ] **security-039** (differs (clone in, commits pushed out by the server)) "Two narrow doors": security-004
- [ ] **security-040** (differs (commands and file changes show; model calls are not listed)) "Everything is logged": security-055
- [ ] **security-041** (differs (token real; the PR opens when you press, but the agent can push the task's own branch earlier)) Short-lived GitHub tokens: security-004
- [ ] **security-042** (differs (AES-256-GCM with one server key, not per account)) "Model keys are sealed": security-048
- [ ] **security-046** (missing (only model keys encrypted)) At rest: Encrypted Postgres volume/backups and encrypted task disks (cloud disk encryption or LUKS)
- [ ] **security-047** (missing) Key management: KMS (e.g. AWS KMS) holding the key-encryption key; rotation job
- [ ] **security-048** (missing) Per-account keys: users.data_key_ciphertext (wrapped by KMS); re-encrypt provider keys per account
- [ ] **security-049** (missing) Workspace disk row: security-035
- [ ] **security-052** (missing (built shows one "Planned" row)) Logs, backups, closed accounts rows: Log purge job (30 d) over logs/run_events/audit_logs; backup policy with 35-day expiry; DELETE /account + 30-day purge job
- [ ] **security-053** (differs (built: Issues rw "granted today… planned to drop"; "Checks and Actions" read)) Permissions table: Change the GitHub App's permissions to the design's set (Issues read only, add Checks/Statuses read) in the app settings
- [ ] **security-056** (missing) Show CI results next to the task: GET /agent/conversations/{id}/checks reading check runs for the task branch
- [ ] **security-057** (missing) Start a task from an issue: Issue picker in the composer + GET /integrations/github/issues
- [ ] **security-060** (missing) Every model call listed in the task, with its files: Store each model request (provider, model, files included, tokens) per run and show it in the thread
- [ ] **security-061** (missing (built: "only when you ask us to")) "Only with your permission": "Share with support" action: POST /agent/conversations/{id}/support-access {until} + staff read path gated by it
- [ ] **security-062** (missing (built marks the last two "Planned")) Least privilege, strong sign-in, recorded access: BLOCKED: operational practice for the team (bastion/just-in-time access, audit log of production access)
- [ ] **security-063** (differs (built: SOC 2 and pen test "Planned, not started"; DPA "in draft")) Status list: BLOCKED: SOC 2 audit, a real pen test and a counsel-reviewed DPA are business engagements
- [ ] **security-066** (missing (no credits list)) "We credit you" by name on this page: Static list on this page once there are reports
- [ ] **security-068** (differs (built: "being written for launch… as soon as it's ready")) Lede: BLOCKED: the documents must be written
- [ ] **security-069** (differs (built: eight, "PDF · in writing", pen test summary removed, whitepaper renamed "Sandbox design note")) Document list: BLOCKED: real PDFs
- [ ] **security-074** (differs (built says "as soon as it is ready") and simulated) Received message: security-073
- [ ] **security-075** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### settings (11)
- [ ] **settings-001** (differs) Sidebar: Sidebar is shared and real; its plan line says "Pro · 3 agents free" (see app-018), not the plan line from this page. Needs GET /billing/plan
- [ ] **settings-026** (missing) Signing in: Google: Server has Google OAuth; the row isn't shown. Needs GET /auth/methods per user (linked identities)
- [ ] **settings-034** (differs (this device's web push: "<device> · notifications on", or a "Turn on notifications here" button that subscribes it)) Paired phone: pairing from a phone app waits for the mobile app
- [ ] **settings-036** (differs (dialog "Turn off notifications here?"; POST /push/unsubscribe forgets this browser, then the row offers to turn them on again)) Unpair: nothing
- [ ] **settings-073** (differs) Add repositories: GitHub's API only shows a GitHub App the repositories it can already see, so a list of the ones it can't isn't possible; Add repositories opens GitHub's install page
- [ ] **settings-074** (differs) Permissions list: Shown as content. Check against the real GitHub App manifest's permissions; Checks and Issues read are needed for review-072 and must be in the manifest
- [ ] **settings-085** (sample) Current plan card: BLOCKED: no payment provider chosen yet. Needs plans + subscriptions tables and a payment provider (Stripe or Razorpay) with GET /billing/plan
- [ ] **settings-090** (simulated) Switch plan: BLOCKED: payment provider. POST /billing/subscription {plan} with proration
- [ ] **settings-091** (sample) Payment method: BLOCKED: payment provider (saved payment method)
- [ ] **settings-092** (simulated) Update card: BLOCKED: payment provider hosted page (Checkout / customer portal)
- [ ] **settings-098** (sample) Tile: projected / extra: Same + plan's extra-hour rate

### share (1)
- [ ] **share-055** (simulated) "Ask to join Kirana Labs": POST /workspaces/{ws}/join-requests → inbox item for owners/admins (approval)

### signup (5)
- [ ] **signup-012** (differs (no workspace is created; the built page sends the first word as the user's display_name instead)) Workspace actually named: Decide: create a personal workspace/organization at sign-up named "<Name>'s workspace" (organizations table, shared with workspace-new and org screens), and ask for the real name later
- [ ] **signup-026** (differs (built: "Setting up the workspace for <email>.")) Composer line while creating: Restore once codes are sent
- [ ] **signup-032** (differs (the server runs one agent; the four roles are labels in the app)) Four agents: Real separate agent roles on the server (planner, coder(s), tester, reviewer runs) as the product promises everywhere
- [ ] **signup-034** (differs (shared server, per-task sandbox)) Promise: own private cloud workspace: Per-task microVM runner (security.md security-031)
- [ ] **signup-035** (differs) Promise: nothing reaches your repo until you open the PR: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)

### sso (7)
- [ ] **sso-035** (simulated) SAML: metadata URL: LEFT: SAML isn't built. Checked Dec 27: the one pure-Rust SAML SP crate, saml-rs 0.12.0 (released Dec 26, 2026), is pre-1.0 with no external security audit and its own docs say the examples track main, not the release; samael needs native xmlsec. Writing XML-DSig with exclusive C14N by hand can't be done safely without tests, so sign-in signatures shouldn't rest on either yet. The server refuses protocol saml; OpenID Connect works
- [ ] **sso-044** (simulated) Failure: certificate changed: LEFT: certificate checks are SAML's (see sso-035); OIDC failures come back as the test's error
- [ ] **sso-058** (differs) "Sync now": SCIM is pushed by the provider, so "Sync now" reads the latest log again rather than asking the provider
- [ ] **sso-076** (differs) "Test it": "Test it" checks the owner's two-step sign-in and codes left (GET /me/two-step); a security-key test waits for passkeys (settings-027)
- [ ] **sso-078** (missing) Company sign-in on the login page: LEFT: a Company sign-in entry on the log-in page (the server's GET /sso/{slug}/oidc/start is ready; the log-in design has no place for it)
- [ ] **sso-079** (sample) Fresh: from real SSO state
- [ ] **sso-080** (sample) Errors: real failure data

### states (44)
- [ ] **states-005** (sample) Sidebar per state: real sidebar should take these marks from run status (paused, needs_you, held)
- [ ] **states-007** (sample) Sidebar as a Viewer: roles from workspace_members; task visibility by group
- [ ] **states-008** (sample) Workspace menu, New task ⌘N, Search ⌘K, Inbox 3, team nav, theme, settings, phone drawer: `GET /workspaces`, `GET /inbox/count`; the rest is real
- [ ] **states-009** (sample) Top bar: run status vocabulary + per-agent state from a real multi-agent runner
- [ ] **states-010** (sample) Composer: the real composer exists; needs team and effort chips wired to agents
- [ ] **states-012** (sample) Thread: real run events (exist)
- [ ] **states-021** (simulated) Branch graph: branch graph in the real card (commits behind from the compare)
- [ ] **states-022** (differs (the real card lists the conflicting files; no side-by-side hunks)) Conflicting files: conflict hunks per file
- [ ] **states-026** (simulated) Card: workspace-hours metering per run, pool = members × 250, pause runs at zero
- [ ] **states-027** (sample) Pool bar and key: `GET /workspaces/{id}/hours?by=group`
- [ ] **states-029** (simulated) Allow extra hours and resume: BLOCKED: overage billing needs a payment provider the user hasn't chosen; then `PUT /billing/extra-hours` {cap}, 80% email, resume paused runs
- [ ] **states-030** (sample) Kept note and wait option: pause/resume with saved sandbox; pool reset date
- [ ] **states-031** (missing) Member variant note: role-aware button: `POST /billing/hours-requests` to admins
- [ ] **states-032** (missing) Real flow: hours pool enforcement in the runner + paused status + resume
- [ ] **states-036** (simulated) Link diagram: nothing beyond the event
- [ ] **states-037** (simulated) Affected tasks: tasks paused by the disconnect
- [ ] **states-039** (differs (affected tasks show the card; a run's push or pull request step stops into it rather than pausing)) Real flow: pause and resume running steps on disconnect
- [ ] **states-043** (simulated) Routing diagram: per-agent provider routing
- [ ] **states-044** (simulated) Move Coder and Reviewer to the backup: `POST /agent/runs/{id}/reroute` {agents, profile}; automatic fallback setting in `/providers`
- [ ] **states-045** (differs (the card shows when the run stops; other agents stop too)) Real flow: per-agent failover (w4: company providers and failover)
- [ ] **states-049** (simulated) Use 2 agents at a time: `PATCH /agent/runs/{id}` {max_parallel_agents: 2}
- [ ] **states-051** (missing) Banner: browser offline detection (navigator.onLine / SSE error) in the real app
- [ ] **states-052** (simulated) Relay diagram: elapsed time from the run
- [ ] **states-053** (missing) Queued message: client outbox for messages typed offline, sent on reconnect
- [ ] **states-054** (differs (the run stream resumes from the last event id, `?last_seq=` or Last-Event-ID; no catch-up summary)) Reconnect now: catch-up summary endpoint and a client outbox
- [ ] **states-055** (missing) Real flow: as 051–054
- [ ] **states-062** (simulated) Held change: policy engine on changed paths (policies table: path globs → approving group)
- [ ] **states-063** (sample) Card: policy row (paths, group, created_by, created_at)
- [ ] **states-064** (simulated) Locked diff: held hunk from the work branch diff
- [ ] **states-065** (simulated) Ask Platform to approve: `POST /approvals` {conversation, file, group} → inbox items for the group, `POST /approvals/{id}/approve` + audit_logs; typical response time from history
- [ ] **states-067** (missing) Real flow: path-policy hold in the runner + approval flow
- [ ] **states-068** (sample) Read-only task: role check on Open PR and messages
- [ ] **states-069** (missing) Lock bar: role-aware composer in the real thread
- [ ] **states-071** (simulated) Send request: `POST /access-requests` {role or conversation} + inbox item + email to the group admin
- [ ] **states-072** (missing) Real flow: roles (workspace_members.role), task visibility, access requests
- [ ] **states-073** (sample) Page: repo count from connected repos
- [ ] **states-074** (simulated) Idea chips: split preview could come from a quick Planner call; static examples are fine
- [ ] **states-076** (differs (real empty state shows "What should the team build today?" with 4 ideas that fill the composer; no crew cards or split preview)) Real flow: build the crew + split preview into app/empty-state.tsx
- [ ] **states-079** (simulated) Install the GitHub app: existing `GET /integrations/github/connect` + callback + `GET /integrations/github/repos`
- [ ] **states-081** (differs (real app lets you start a chat without a repository; repo picker shows a connect action instead of this page)) Real flow: show this state when `/integrations/github/status` is disconnected and the workspace expects repos
- [ ] **states-084** (simulated) Empty result: `GET /agent/conversations/search?q=&filters=` returning counts per dropped filter
- [ ] **states-085** (simulated) What each filter hides: same, counts per filter
- [ ] **states-086** (simulated) Results after removing a filter: search results with highlights
- [ ] **states-088** (differs (palette searches tasks in memory; no filter chips or per-filter counts)) Real flow: server-side task search with filters and counts

### status (1)
- [ ] **status-039** (missing) "Screen map" link: Design index only; decide whether it ships

### support (4)
- [ ] **support-014** (sample) Status: GET /status (current overall state from the status page source)
- [ ] **support-044** (sample) First reply targets: Targets by plan from GET /admin/support/promise
- [ ] **support-046** (sample) Status link: GET /status (state + last incident)
- [ ] **support-051** (simulated) No tickets: Driven by real data

### terms (12)
- [ ] **terms-017** (differs) In short: repository promise: Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task)
- [ ] **terms-018** (missing (no paid plans, no billing)) In short: renewal and cancel: See terms-045
- [ ] **terms-039** (missing (single-user accounts; org admin pages show sample data)) Organization admins manage members, repos, keys, settings (02): Organizations, memberships and roles tables + endpoints (shared with org.html, members.html, roles.html)
- [ ] **terms-040** (differs (per-task folder + bubblewrap sandbox on one shared server)) Private isolated cloud workspace per task (03, 12): Per-task microVM runner (security-031)
- [ ] **terms-042** (differs (chat delete removes the chat; task folders and logs stay)) Licence ends when content is deleted, as the Privacy Policy describes (04): Workspace cleanup on delete; log purge; DELETE /account
- [ ] **terms-045** (missing) Billing: advance billing, auto-renew, cancel in Settings, end-of-period access (09): BLOCKED: no payment provider chosen. Then: plans/subscriptions tables, checkout, webhooks, POST /billing/cancel, period-end downgrade job
- [ ] **terms-046** (missing) 30 days' notice before price changes; notice before limiting on failed payment (09): Email provider + billing events (BLOCKED with terms-045)
- [ ] **terms-047** (missing) Told before a trial converts, and how to cancel (10): Trial tracking + reminder email job (BLOCKED with terms-045)
- [ ] **terms-048** (differs (only model keys encrypted at rest)) Encryption at rest and strict internal access controls (12): security-046 to security-048
- [ ] **terms-051** (missing (no email sending, no in-app notice)) Material changes announced by email or in the app 30 days ahead (14, 19): Email provider + broadcast job; in-app notice banner fed by GET /notices
- [ ] **terms-053** (missing (no check at sign-up)) Age 16+ (02): Decide: an age confirmation on sign-up, or rely on the terms alone
- [ ] **terms-056** (differs (no "Screen map" link)) Link columns: Add /screens link or drop

### verify (1)
- [ ] **verify-027** (missing (email_verified_at exists in users but is never set or read)) What unverified means: Decide which features wait for verification (e.g. GitHub linking by email, inviting teammates)

### workspace-new (10)
- [ ] **workspace-new-030** (simulated (preview "GitHub error")) Needs an org owner: GitHub App installation_request webhook → pending state on the workspace with the org and the owner GitHub names; "Check again" re-reads the installation
- [ ] **workspace-new-031** (simulated) "Check again": GET installation status for the pending request
- [ ] **workspace-new-038** (sample (prices are the design's sample prices)) Monthly / Yearly: price list from billing (plan catalogue)
- [ ] **workspace-new-039** (missing (no payment form follows)) "Company card": BLOCKED: needs a payment company chosen by the user (none set up for this product); then a subscription + hosted card form
- [ ] **workspace-new-041** (simulated) "Try it for 14 days first": workspaces.plan = 'trial', trial_ends_at, limits (10 people, 500 hours) enforced by metering; day-12 reminder job
- [ ] **workspace-new-046** (simulated (kept in the page)) Teammate approval switch: policies row (require_human_review) enforced before the PR step
- [ ] **workspace-new-047** (simulated) Tasks at once: policies (max_parallel_tasks per person) enforced by the run queue
- [ ] **workspace-new-048** (simulated) Network switch: sandbox egress policy with a registry allowlist (sandbox has no network at all today)
- [ ] **workspace-new-049** (simulated) Model route: policies.default_route; route resolution in the runner; provider keys from providers
- [ ] **workspace-new-050** (simulated) Budget warning: workspace budget + 80% alert job (inbox alert)

### workspaces (3)
- [ ] **workspaces-050** (missing (the error box says it but moves are not blocked)) Paused for an unreachable workspace: BLOCKED: second region (every workspace is in one database today, so none can be unreachable; refuse moves when a region doesn't answer once there are two)
- [ ] **workspaces-052** (simulated (nothing downloads)) "Download last invoice": GET /enterprise/invoices/{id}.pdf — BLOCKED: needs the payment/invoicing provider
- [ ] **workspaces-065** (simulated) A workspace didn't answer: BLOCKED: second region (one database today, so every workspace answers; the error box shows when the page's read fails and Retry reads again)

