# Enterprise (enterprise.html → /enterprise)

The page for engineering leaders and their security teams. The special moment is the example admin console in the hero: flip a policy (data region, approved providers, second approval, parallel limit, history, audit stream) and the policy.yaml beside it rewrites itself with the changed line flashing, a "what your developers notice" sentence explains the effect, and a live audit tail logs the change with a timestamp. Below: four security rings you can select, identity and roles, a filterable audit log, a region picker that moves the workspace city, scale figures, a rollout plan, the security pack and a talk-to-sales close. The console and tables are examples by design; most server work here is making the promises true (organizations, SSO, SCIM, regions, audit streaming).

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| enterprise-001 | Header | Shared site header with current-page mark | Logo, 6 menu links, Log in, Start building | real | nothing |
| enterprise-002 | Header | Phone burger menu | Toggles the drop-down menu | real (client only) | nothing |
| enterprise-003 | Page head | Pill, headline, lead | "Agents for every team. Control stays with you." | real | nothing |
| enterprise-004 | Page head | Talk to sales button | To the contact page | real | nothing (contact page's own form is its own checklist) |
| enterprise-005 | Page head | Read the security overview button | To /security | real | nothing |
| enterprise-006 | Console | Admin nav (example) | Your organization; Policies (current), Members, Repositories, Model providers, Audit log, Billing; "Admin console · example" | real | nothing (illustration; items are not links in the design) |
| enterprise-007 | Console | Locked policy "A person opens every pull request" | "Always on" lock badge; text says agents can never push, open a PR or merge on their own | differs | The agent's publish_changes tool pushes a branch and opens the PR itself today. Needs PR opening moved to a user action (new POST /agent/conversations/{id}/pull-request) and the agent tool limited to the workspace |
| enterprise-008 | Console | Data region segmented control | United States / EU (default) / India; pressing one updates YAML, developer note, audit tail, and the residency section below | real (client only) | nothing for the example. Real version: org policy region (see enterprise-061) |
| enterprise-009 | Console | Approved model providers only switch | On by default; toggles YAML, developer note, audit line | real (client only) | nothing for the example |
| enterprise-010 | Console | Second approval before a pull request switch | Off by default | real (client only) | nothing for the example |
| enterprise-011 | Console | Parallel tasks per member slider | 1–20, default 6, number shown live; audit line logs 400ms after you stop | real (client only) | nothing for the example |
| enterprise-012 | Console | Keep task history segmented control | 30 days / 90 days (default) / 1 year | real (client only) | nothing for the example |
| enterprise-013 | Console | Stream audit events switch | On by default | real (client only) | nothing for the example |
| enterprise-014 | Console | policy.yaml preview | "Saved · versioned" header; YAML with pull_requests, data, models, limits, audit; the changed line flashes | real (client only) | nothing for the example. Real version: versioned org policy (see enterprise-062) |
| enterprise-015 | Console | "What your developers notice" | Sentence per last-changed setting (region, providers on/off, approval on/off, parallel n with plural, history 30/90/one year, stream on/off) | real (client only) | nothing |
| enterprise-016 | Console | Live audit tail | Starts with 3 example lines; each change adds "HH:MM:SS policy.updated key → value" in UTC; keeps last 5 | real (client only) | nothing for the example |
| enterprise-017 | Console | Hint line | "An example console. Every change becomes a versioned policy and an audit event." | differs | The real admin policies page (/admin/policies) is sample; no policy table or audit event on change. Needs org_policies table (versioned) + PUT /orgs/{id}/policy writing audit_logs |
| enterprise-018 | Security | Section heading | "Your code sits inside four walls" | real | nothing |
| enterprise-019 | Security | Rings picture | 4 rings: human gate, repository boundary, key custody, sealed workspace; the selected one lights up | real (client only) | nothing |
| enterprise-020 | Security | Layer list buttons | 4 buttons; click or hover selects a layer and lights its ring | real (client only) | nothing |
| enterprise-021 | Security | Layer 1 Sealed workspace claim | No network, no view of other tasks, customers or host; deleted when the task closes | differs | Shell has no network (bubblewrap --unshare-all), but workspaces are not deleted when a task closes. Needs workspace cleanup on close/delete/merge |
| enterprise-022 | Security | Layer 2 Key custody claim | Keys encrypted at rest, never shown again, never inside a workspace, calls go through a narrow proxy that knows only approved endpoints | differs | provider_profiles.api_key_ciphertext is written with the plain key (settings.rs update_provider binds it unencrypted). Needs AES-GCM encryption on write (tools/crypto.rs has decrypt only) and an egress proxy limited to approved endpoints |
| enterprise-023 | Security | Layer 3 Repository boundary claim | GitHub App reads only selected repos; workspace gets one branch; can't reach the repo directly | differs | GitHub App with selected repos is real. The agent holds a GitHub token and can call the GitHub API and push. Needs the token kept out of the agent's reach except for the user-pressed PR |
| enterprise-024 | Security | Layer 4 Human gate claim | Only a person opens a PR under their own name; agents never push to the default branch or merge | differs | Same as enterprise-007; also the branch may be main today |
| enterprise-025 | Identity | Section heading | "Your identity provider decides who's in" | real | nothing |
| enterprise-026 | Identity | Single sign-on claim | SAML 2.0 or OpenID Connect from any IdP | missing | Needs SAML 2.0 SP + OIDC login per organization (new /auth/sso/{org}/start, /auth/sso/{org}/callback, ACS endpoint), sso_connections table |
| enterprise-027 | Identity | SCIM provisioning claim | Creates, updates, removes members and groups | missing | Needs SCIM 2.0 server: /scim/v2/Users, /scim/v2/Groups with bearer token per org |
| enterprise-028 | Identity | Verified domains claim | Company email lands in your org | missing | Needs org_domains table + DNS TXT verification job |
| enterprise-029 | Identity | Enforced sign-in claim | Turns off other log-in methods for members | missing | Needs org policy flag checked in /auth/login, /auth/oauth/* |
| enterprise-030 | Identity | Example SSO sign-in card | "Sign in to lovecode · Your organization uses single sign-on", email box, Continue with SSO | real | nothing (illustration; real flow is enterprise-026) |
| enterprise-031 | Identity | Roles table | Owner / Admin / Member / Viewer against 7 abilities | differs | No organizations, members or roles exist on the server (users only). Needs organizations, memberships(role) tables and role checks on every endpoint |
| enterprise-032 | Identity | Group-limited repositories note | Repo access limited by group | missing | Needs groups + group_repositories tables and checks when starting a run |
| enterprise-033 | Audit | Section heading and lead | "Every action, written down" | real | nothing |
| enterprise-034 | Audit | Filter chips | All / Tasks / Pull requests / Access / Policy; filters the table | real (client only) | nothing for the example |
| enterprise-035 | Audit | CSV · JSON export mark | Shown as a label with a download icon (not a button in the design) | real | nothing for the example. Real export: GET /orgs/{id}/audit/export?format=csv or json |
| enterprise-036 | Audit | Example audit table | 9 rows: time UTC, kind badge, event, actor, detail; actor and detail move under the event on phones | sample | Example by design. The real log (admin/audit page) needs GET /orgs/{id}/audit with filters from audit_logs |
| enterprise-037 | Audit | Stream or export claim | Signed webhook or CSV/JSON | missing | Needs audit stream sinks (signed webhook, retries) + export endpoint |
| enterprise-038 | Audit | Tamper-evident claim | Append-only, chained entries | missing | audit_logs has no hash chain. Needs prev_hash/hash columns and a verify job |
| enterprise-039 | Audit | Agent actions logged claim | Commands and file changes per task | differs | run_events records tool calls per run, but not in audit_logs and not searchable by an admin. Needs workspace.command / file.changed audit events |
| enterprise-040 | Residency | Heading and lead | "Pick where the work happens" | real | nothing |
| enterprise-041 | Residency | Region buttons | US (Virginia and Oregon), EU (Frankfurt and Dublin, default), India (Mumbai and Hyderabad); pick moves the tick, the zone name and workspace city, and syncs the console's region control + YAML + audit tail | real (client only) | nothing for the example |
| enterprise-042 | Residency | Route picture | Your branch → Workspace (city) → Task history; "Leaves the region only for your model provider" | real (client only) | nothing |
| enterprise-043 | Residency | Region claim itself | Workspaces and data in the chosen region | missing | BLOCKED: one VM today. Needs runner hosts and databases per region and an org region setting routing runs |
| enterprise-044 | Scale | 500 parallel workspaces | Figure | differs | No per-org parallel limits or runner pool. Needs runner pool and a per-org cap |
| enterprise-045 | Scale | ~8s workspace start | Figure | differs | Not measured. Needs start-time metric per run (clone + ready) |
| enterprise-046 | Scale | 99.9% monthly uptime | Figure | differs | BLOCKED: contract term; needs uptime measurement (status page history) |
| enterprise-047 | Scale | 1 hour urgent response | Figure | differs | BLOCKED: support rota and agreement |
| enterprise-048 | Scale | Fine print + status page link | Link to /status | real | nothing |
| enterprise-049 | Rollout | 3 phases | Pilot (weeks 1–2), Expand (3–6), Organization (7 on), each with 3 bullets | real | nothing |
| enterprise-050 | Pack | Security documents links | Security overview, Data processing agreement, Privacy policy, Acceptable use | real | nothing (legal drafts have unchecked claims, separate checklists) |
| enterprise-051 | Pack | Next steps after contact | 4 numbered steps | real | nothing |
| enterprise-052 | Pack | Talk to sales, Compare plans buttons | To /contact and /pricing | real | nothing |
| enterprise-053 | Close | Headline, lead, Talk to sales, See how it works | To /contact and /product | real | nothing |
| enterprise-054 | Page | Fade-in on scroll | .reveal blocks | real (client only) | nothing |
| enterprise-055 | Page | Responsive | Console, rings and grids stack on narrow screens; audit columns hide on phones | real (client only) | nothing |
| enterprise-056 | Footer | Shared footer columns | Product / Resources / Company / Legal | real | nothing |
| enterprise-057 | Footer | "Screen map" link | screens.html in Resources | missing | Design index only; decide whether it ships |
| enterprise-058 | Footer | "All systems working" | Fixed green text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |
| enterprise-059 | Data | Approved-providers policy (real) | Members can only use admin-added keys | real | nothing (the policy's key rule and the company providers' personal-keys switch refuse a person's own key when a task starts; the gateway checks the allowed providers on every model call) |
| enterprise-060 | Data | Parallel limit (real) | Extra tasks wait in a queue | missing | Needs a per-member running-run count check in POST /agent/runs and a queue |
| enterprise-061 | Data | History retention (real) | Threads and diffs deleted after N days | missing | Needs a nightly retention job deleting conversations/messages/run_events older than the org's history_days |
| enterprise-062 | Data | Versioned policy (real) | policy.yaml "Saved · versioned" | missing | Needs org_policy_versions table and GET/PUT /orgs/{id}/policy |
| enterprise-063 | Data | Second approval (real) | PR button waits for a teammate | missing | Needs review approvals table and a check before the user-pressed PR |

## Server work this page needs
- Organizations, memberships with roles (owner/admin/member/viewer), groups, group repositories; role checks on all endpoints.
- Versioned org policy: GET/PUT /orgs/{id}/policy, every change written to audit_logs.
- Policy enforcement: approved providers only, parallel limit + queue in POST /agent/runs, retention job, second approval before PR.
- User-pressed PR (POST /agent/conversations/{id}/pull-request); agent cannot push or open PRs; default branch refused.
- Provider keys actually encrypted at rest (AES-GCM on write) and an egress proxy to approved endpoints.
- Workspace deletion when a task closes / is deleted / PR merged.
- SSO: SAML 2.0 + OIDC per org, sso_connections table; enforced sign-in flag; verified domains with DNS TXT check.
- SCIM 2.0 /scim/v2/Users and /scim/v2/Groups.
- Audit: GET /orgs/{id}/audit with filters, export CSV/JSON, signed webhook stream, hash-chained rows, agent command/file events.
- BLOCKED: data regions (needs runners and databases per region), uptime and support terms (contract).
- GET /status/summary for the footer.

## Counts
real: 20 · real (client only): 17 · sample: 1 · simulated: 0 · missing: 13 · differs: 12 · total: 63
