# Security and trust center (security.html → /security)

The trust center: how tasks are isolated, how secrets and data are handled, GitHub permissions, compliance, responsible disclosure, and a request form for policy documents. The special moment is "Go on, try to get out": a diagram of the isolation model next to a terminal "inside the workspace", where you pick five escape attempts (reach the internet, read the GitHub token, push to main, read a model key, look at another task), watch the probe fly at its target, the window shake as each command is refused, and end on "5 attempts, 0 escapes".

The built page rewrote much of the copy to describe what is true today (a bubblewrap sandbox on one shared server) instead of the design's per-task virtual machines and control plane. Every such line is marked `differs`, and Needs says what must exist for the design's words to be true.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| security-001 | Header | Site header | Logo, menu, Log in, Start building | real | nothing |
| security-002 | Header (phone) | Burger menu | Mobile drawer toggle | real (client only) | nothing |
| security-003 | Hero | Pill and headline | "Trust center", "Your code works in a room with no doors." | real | nothing |
| security-004 | Hero | Lead | "Every task runs in its own sealed workspace… nothing reaches your repository until you open the pull request yourself." | differs (built: "your code leaves only as a branch our server pushes for a pull request you review") | Human-triggered PR: new POST /agent/conversations/{id}/pull-request; agent may only push its own task branch |
| security-005 | Hero | Four facts | One isolated workspace per task; No network inside; Tokens never enter the workspace; Never trained on your code | differs (built: "One sandbox per task", "Keys never enter the sandbox") | security-031 (per-task machine) for fact 1; others true today |
| security-006 | Lab | Intro copy | "Go on, try to get out" + explanation | differs (says "sandbox" for "workspace") | Wording follows security-031 |
| security-007 | Lab diagram | Outside nodes | Your GitHub ("Reached only by the control plane"), Model providers ("Called with your key, from outside"), The internet ("Not reachable from a task") | differs (GitHub node says "Reached only by our server") | Wording follows security-031 |
| security-008 | Lab diagram | Wires | "token stays here", "your key, used here", a blocked wire to the internet | real (client only) | nothing |
| security-009 | Lab diagram | Control plane box | "Control plane" with vault chips: GitHub token · 1 h, Model keys, Diff gate | differs ("Our server"; third chip "Push and PR" instead of "Diff gate") | Diff gate = security-004 (diff out, person opens PR) |
| security-010 | Lab diagram | Workspace window | "Workspace · T-48213", "sealed · no network" seal, file tree with node_modules (read-only), four-agent crew | differs (titled "Sandbox · T-48213") | node_modules read-only mount needs security-036; title follows security-031 |
| security-011 | Lab diagram | Egress labels | "↓ Code snapshot in, at the start", "↑ A diff out, for your review" | differs ("Your branch cloned in", "Commits out, pushed by the server") | security-004 |
| security-012 | Lab diagram | Every other workspace | "Separate machine, kernel and disk" behind a blocked wire | differs ("Every other task · Not mounted in this sandbox") | security-031 |
| security-013 | Lab terminal | Five attempt buttons | Reach the internet, Read the GitHub token, Push to main, Read a model key, Look at another task; aria-pressed on the last one | real (client only) | nothing |
| security-014 | Lab terminal | One at a time | Clicks are ignored while an attempt is still typing | real (client only) | nothing |
| security-015 | Lab terminal | First attempt clears intro | The two intro comment lines are cleared on the first attempt | real (client only) | nothing |
| security-016 | Lab terminal | Attempts counter | "Attempts N / 5" counts distinct attempts; "Escapes 0" | real (client only) | nothing |
| security-017 | Lab terminal | Probe | A dot flies from the workspace toward the target (per-attempt dx/dy); skipped with reduced motion | real (client only) | nothing |
| security-018 | Lab terminal | Targets light up | Diagram nodes and vault chips for that attempt glow (.hit); previous glow cleared | real (client only) | nothing |
| security-019 | Lab terminal | Typed log | Command and refusal lines appear 380 ms apart (instant with reduced motion); log scrolls to bottom; text escaped | real (client only) | nothing |
| security-020 | Lab terminal | Shake | Workspace window shakes on every refused line | real (client only) | nothing |
| security-021 | Lab terminal | Scripted outputs | curl/ping fail; env and ~/.git-credentials empty; git push has no remote; printenv and /run/secrets empty; /workspaces missing, /proc/1/cmdline shows task-runner | simulated (scripted; built outputs were edited toward the real sandbox, e.g. "Could not resolve host: github.com", "ls .." showing only T-48213) | Optional: a server test that runs the same commands in the real sandbox and asserts the page's outputs, so the demo never lies |
| security-022 | Lab terminal | Explanations | Bold verdict + reason after each attempt, e.g. "Blocked. … Packages from your lockfile were fetched before the task started and mounted read-only." | differs (built explanations describe namespaces and say agents can't install packages yet) | security-036 for the package claim; security-031 for "own virtual machine" |
| security-023 | Lab terminal | Finale line | After all five: "# 5 attempts, 0 escapes. That is the point." | real (client only) | nothing |
| security-024 | Lab | Responsive | ≤1060 px diagram and terminal stack | real (client only) | nothing |
| security-025 | Contents | Table of contents | 11 anchor links in a sticky side list | real (client only) | nothing |
| security-026 | Contents | Scroll spy | The link for the section in view is highlighted | real (client only) | nothing |
| security-027 | Contents (phone) | Chips | ≤900 px the contents become wrapping pill chips above the body | real (client only) | nothing |
| security-028 | 01 Isolation | Section lede | "a lightweight virtual machine with its own kernel… destroyed when the task closes" | differs (built: own folder on one Linux server, bubblewrap per command; "Planned: a machine per task") | security-031 |
| security-029 | 01 Isolation | "One task, one machine" | No two tasks share a kernel, disk or memory | missing | security-031 |
| security-030 | 01 Isolation | "Fresh every time" | Clean image + snapshot of the chosen branch | differs (fresh clone into a folder; no image) | security-031 |
| security-031 | 01 Isolation | Per-task virtual machine | The design's whole isolation model: microVM per task, own kernel and disk | missing | Runner service that boots one microVM (e.g. Firecracker) per task from a base image, mounts the branch snapshot, runs the agent's commands inside, and destroys it on close; scheduler + quotas |
| security-032 | 01 Isolation | "Survives restarts" | Long tasks checkpointed and resumed on a new machine | missing | VM/disk snapshotting and resume in the runner service |
| security-033 | 01 Isolation | "Limited by design" | CPU, memory, disk and run time capped per task | differs (no explicit CPU/disk/time caps; only "the task goes first" under memory pressure) | cgroup limits (cpu.max, memory.max, pids.max), disk quota and a run-time limit per task, enforced by the runner |
| security-034 | 01 Isolation | "No privileged access" | Unprivileged user; system calls filtered | differs (unprivileged namespaces; no seccomp filter) | Seccomp profile for sandboxed commands |
| security-035 | 01 Isolation | "Gone when done" | Workspace disks deleted 7 days after close, or straight away on task delete | missing (task folders stay) | Cleanup job (7 days after close) + delete on conversation delete |
| security-036 | 02 Network | "Dependencies prepared in advance" | Control plane fetches lockfile packages from public registries and mounts them read-only | missing (built: "No downloads, for now") | Pre-task dependency fetch outside the sandbox (npm/pnpm/cargo/go/pip lockfiles), read-only mount or offline cache into the sandbox |
| security-037 | 02 Network | No route out | No route to internet, internal services or other workspaces | real (network namespace with no interfaces) | nothing |
| security-038 | 02 Network | "Model calls happen outside" | Control plane calls the model with your key and returns only the reply | real | nothing |
| security-039 | 02 Network | "Two narrow doors" | Snapshot in, diff out, nothing else | differs (clone in, commits pushed out by the server) | security-004 |
| security-040 | 02 Network | "Everything is logged" | Each model call, command and file change recorded in the task thread | differs (commands and file changes show; model calls are not listed) | security-055 |
| security-041 | 03 Secrets | Short-lived GitHub tokens | Installation token under 1 h, used by the control plane; push "when you choose" | differs (token real; the PR opens when you press, but the agent can push the task's own branch earlier) | security-004 |
| security-042 | 03 Secrets | "Model keys are sealed" | Encrypted with a key unique to your account, decrypted only in memory | differs (AES-256-GCM with one server key, not per account) | security-048 |
| security-043 | 03 Secrets | "Keys are write-only to you" | Saved keys can be replaced or deleted but never shown again | real (GET /providers returns no key) | nothing |
| security-044 | 03 Secrets | "Secrets are kept out of transcripts" | Values that look like keys or tokens are masked in threads and logs | missing (built says "Planned") | Redaction pass on stored messages, tool output and /logs (patterns for sk-, ghp_, github_pat_, AKIA, PEM blocks, high-entropy strings) |
| security-045 | 04 Encryption | In transit | TLS 1.2+, 1.3 preferred, HSTS on all domains | differs (HTTPS via Cloudflare; the server sends no HSTS header) | Strict-Transport-Security header (server or Cloudflare setting) |
| security-046 | 04 Encryption | At rest | AES-256 for databases, backups, workspace disks, transcripts | missing (only model keys encrypted) | Encrypted Postgres volume/backups and encrypted task disks (cloud disk encryption or LUKS) |
| security-047 | 04 Encryption | Key management | Managed key service, yearly rotation, keys apart from data | missing | KMS (e.g. AWS KMS) holding the key-encryption key; rotation job |
| security-048 | 04 Encryption | Per-account keys | Envelope encryption, a data key per account | missing | users.data_key_ciphertext (wrapped by KMS); re-encrypt provider keys per account |
| security-049 | 05 Retention | Workspace disk row | 7 days after close; delete any time by deleting the task | missing | security-035 |
| security-050 | 05 Retention | Task threads row | While account open; delete per task or all at once | differs (per chat delete exists via DELETE /agent/conversations/{id}; no "delete all") | New DELETE /agent/conversations (all of mine) |
| security-051 | 05 Retention | Model keys row | Until removed, in Settings | real (DELETE /providers/{provider}/profiles/{id}) | nothing |
| security-052 | 05 Retention | Logs, backups, closed accounts rows | Ops logs 30 days; backups 35 days rolling; account data deleted within 30 days of closing | missing (built shows one "Planned" row) | Log purge job (30 d) over logs/run_events/audit_logs; backup policy with 35-day expiry; DELETE /account + 30-day purge job |
| security-053 | 06 GitHub | Permissions table | Contents rw (write only when you open a PR), Pull requests rw, Metadata r, Checks and statuses r, Issues r (optional) | differs (built: Issues rw "granted today… planned to drop"; "Checks and Actions" read) | Change the GitHub App's permissions to the design's set (Issues read only, add Checks/Statuses read) in the app settings |
| security-054 | 06 GitHub | Never requested list | Administration, Repository secrets, Workflows, Organization members, Deployments, Webhooks | real (matches the app today, per built page) | Keep the app's permission set in sync |
| security-055 | 06 GitHub | Callout | "The app never pushes to an existing branch and never merges." | real | nothing (server guard: a push goes only to the task's own branch, never the default branch, the starting branch or a branch that existed before the task; the agent has no merge or file-write tools) |
| security-056 | 06 GitHub | Show CI results next to the task | Checks permission "Show your CI results next to the task" | missing | GET /agent/conversations/{id}/checks reading check runs for the task branch |
| security-057 | 06 GitHub | Start a task from an issue | Issues permission "Lets you start a task from an issue" | missing | Issue picker in the composer + GET /integrations/github/issues |
| security-058 | 07 Models | Copy and four specs | Never train; you pick where it goes; minimal context; visible in thread | real (content) | nothing |
| security-059 | 07 Models | Restrict providers per organization | "You can restrict which providers an organization may use." | missing (built drops the sentence) | Org policy table + enforcement in run creation (shared with org-providers.html) |
| security-060 | 07 Models | Every model call listed in the task, with its files | Model-call list per task | missing | Store each model request (provider, model, files included, tokens) per run and show it in the thread |
| security-061 | 08 People | "Only with your permission" | Support sees a task only when you share it from the app, for a time you choose | missing (built: "only when you ask us to") | "Share with support" action: POST /agent/conversations/{id}/support-access {until} + staff read path gated by it |
| security-062 | 08 People | Least privilege, strong sign-in, recorded access | Per-session prod access, hardware keys + SSO, access logged and reviewed weekly | missing (built marks the last two "Planned") | BLOCKED: operational practice for the team (bastion/just-in-time access, audit log of production access) |
| security-063 | 09 Compliance | Status list | SOC 2 Type II in progress; pen test completed Nov 2026; GDPR DPA available; SCCs in the DPA; questionnaires answered | differs (built: SOC 2 and pen test "Planned, not started"; DPA "in draft") | BLOCKED: SOC 2 audit, a real pen test and a counsel-reviewed DPA are business engagements |
| security-064 | 09 Compliance | DPA link | "Read the data processing agreement" → /dpa | real | nothing |
| security-065 | 10 Disclosure | Lede, four steps, do / don't lists | Acknowledge 2 d, assess 5 d, fix critical 30 d, credit | real (content) | Business: a security inbox staffed to those times |
| security-066 | 10 Disclosure | "We credit you" by name on this page | Hall of thanks | missing (no credits list) | Static list on this page once there are reports |
| security-067 | 10 Disclosure | Report a vulnerability button | Goes to contact #support; hint "Choose Support, then Security report" | real | Optional: preselect topic=security via /contact#support?topic=security |
| security-068 | 11 Policies | Lede | "available to customers… Choose the documents you need and we'll send them." | differs (built: "being written for launch… as soon as it's ready") | BLOCKED: the documents must be written |
| security-069 | 11 Policies | Document list | Nine documents with title, description, "PDF · N pages" (incl. isolation whitepaper, pen test summary, continuity plan) | differs (built: eight, "PDF · in writing", pen test summary removed, whitepaper renamed "Sandbox design note") | BLOCKED: real PDFs |
| security-070 | 11 Policies | Checkboxes and count | Picking updates "N documents selected"; clears any sent message | real (client only) | nothing |
| security-071 | 11 Policies | No selection error | "Choose at least one document above." in red; focus first box | real (client only) | nothing |
| security-072 | 11 Policies | Work email | "Enter a work email like name@company.com."; clears on input | real (client only) | nothing |
| security-073 | 11 Policies | Request documents | Sends the request | real | nothing for the request (POST /trust/document-requests, to OPERON_INBOX_TRUST or the security inbox, with a receipt). The NDA e-sign step stays BLOCKED on a signing provider |
| security-074 | 11 Policies | Received message | "We'll send N documents to <email> within one business day. Some need a signed NDA first"; focus moves to it | differs (built says "as soon as it is ready") and simulated | security-073 |
| security-075 | Footer | Link columns | Four columns incl. "Screen map" | differs (no "Screen map" link) | Add /screens link or drop |
| security-076 | Footer | Status pill | "All systems working" | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| security-077 | Layout | Responsive | ≤900 px body single column, disclosure steps 2×2 | real (client only) | nothing |
| security-078 | Meta | Title | "Security and trust center · lovecode" | real | nothing |

## Server work this page needs
- Per-task microVM runner (create from base image, mount snapshot, destroy on close), checkpoint/resume, cgroup and run-time caps, seccomp
- Offline dependency prefetch mounted read-only into the sandbox
- Done Dec 26: human-triggered PR endpoint; publish_changes limited to the task's own new branch (never default or existing branches)
- Workspace cleanup job (7 days after close, immediate on delete); log purge (30 d); backup policy (35 d); DELETE /account + 30-day purge; DELETE all chats
- Secret redaction in messages, tool output and logs
- Per-account envelope encryption with KMS; encryption at rest for DB, backups, disks; HSTS header
- GitHub App permission change (Issues read, Checks/Statuses read); CI checks per task; start-from-issue
- Model-call log per run shown in the thread; org provider restrictions
- Share-with-support time-boxed access
- POST /trust/document-requests + email; GET /status
- Business/BLOCKED: SOC 2, pen test, counsel-reviewed DPA, written policy PDFs, staffed security inbox, operational access controls

## Counts
real: 15 · real (client only): 19 · sample: 0 · simulated: 1 · missing: 18 · differs: 25 · total: 78
