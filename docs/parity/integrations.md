# Integrations (integrations.html → /integrations)

The directory of tools the team works in (GitHub, GitLab, Slack, Microsoft Teams, Linear, Jira, Sentry, PagerDuty, Datadog, Okta, Google Workspace, Microsoft Entra ID, Webhooks), with a manage sheet for each connected one that shows exactly which permissions cross from the offline agents to the tool. The special moment is "Every request passes one gate": a live, slowed-down animation where an agent's request (e.g. "Coder → GitHub: Push to main") travels from the offline task sandbox to the lovecode gate, gets a verdict ("Never allowed. Only lc/ branches."), and either continues to the tool or bounces back, while an allowed/refused log ticks underneath.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| integrations-001 | Chrome | Workspace switcher button and menu | Kirana Labs · Team; menu with Kirana Labs (48 members) and Personal | sample | `GET /workspaces` (new workspaces, workspace_members tables) |
| integrations-002 | Chrome | Create a workspace / Admin console items | Links; "Owners and admins" | real | hide admin item by workspace_members.role |
| integrations-003 | Chrome | Menu dismiss | Outside click and Escape | real (client only) | nothing |
| integrations-004 | Chrome | New task ⌘K and Search tasks | Link and ⌘K palette | real | nothing |
| integrations-005 | Chrome | Inbox badge "3" | Unread count | sample | `GET /inbox/count` |
| integrations-006 | Chrome | Board, Automations, Analytics links | Navigate | real | nothing |
| integrations-007 | Chrome | Task list groups | Running / Ready for review / Earlier with spinner, repo, time, +/− | real | nothing |
| integrations-008 | Chrome | "· 4 agents" and "merged" state | Agent count; merged label | missing | multi-agent runs; PR merge state from GitHub |
| integrations-009 | Chrome | User row role line | "Owner · Kirana Labs" | sample | workspace_members.role |
| integrations-010 | Chrome | Theme toggle, Settings link, phone drawer | Theme saved in localStorage; drawer open/close/Escape | real (client only) | nothing |
| integrations-011 | Top bar | Back to tasks | Link | real | nothing |
| integrations-012 | Top bar | Breadcrumb "Kirana Labs · Setup · 6 connected" | Count of connected + needs-attention, updates on connect/disconnect | sample | `GET /integrations` |
| integrations-013 | Top bar | Ask for an integration button | Opens the request dialog empty | real (client only) | nothing |
| integrations-014 | Setup nav | Setup and Organization links, Members 48 | Navigate; count | sample | member count from `GET /workspaces/{id}/members` |
| integrations-015 | Header | Heading and explainer | Agents never reach tools from the offline sandbox; lovecode acts within your permissions; every request audited | real | nothing |
| integrations-016 | Gate | Gate card header | "Every request passes one gate" · "Live from Kirana Labs, slowed down so you can follow it." | sample | live feed of gate decisions: `GET /integrations/gate/stream` (SSE) from gate_requests |
| integrations-017 | Gate | Pause / Play | Toggles the animation; label and icon swap; aria-pressed; starts paused under reduced motion | real (client only) | nothing |
| integrations-018 | Gate | Audit log link | Opens /admin/audit | real | nothing |
| integrations-019 | Gate | Sandbox node | "Task sandbox · Offline. “Add UPI payments at checkout” · kirana-app" with P C T R tags | sample | current running task from runs |
| integrations-020 | Gate | Gate node verdict | Default "Checks each request against your permissions"; shows allow (green) / refuse (red) reason | simulated | permission check service in the server |
| integrations-021 | Gate | Tool nodes | GitHub, Slack, Linear, Sentry, each "Connected"; target node flashes when hit | sample | connected integrations |
| integrations-022 | Gate | Moving request pill (special moment) | "<Agent> → <Tool>" + request text; moves sandbox → gate → tool, or turns red and returns to the sandbox | simulated | gate_requests events (agent, tool, action, verdict, reason) |
| integrations-023 | Gate | Request script | 5 looping requests: Tester reads Sentry KIRANA-5521 (allowed), Coder push to main (refused, never allowed), Reviewer posts in #kirana-agents (allowed), Planner reassign MOB-219 (refused, off in Linear settings), Coder pushes 3 commits to lc/upi-checkout (allowed) | sample | real requests from agent tool calls through the gate |
| integrations-024 | Gate | Decision log | Newest-first, max 4 rows: time, ✓/✗, text, Allowed/Refused; seeded with 3 earlier rows (10:39–10:41) | sample | `GET /integrations/gate/log?limit=4` from gate_requests (also written to audit_logs) |
| integrations-025 | Gate | Agents act only through the gate | Agents ask; lovecode performs the call with the integration's token only if allowed | missing | server-side tool proxy: agent tools call `gate.check(integration, action)` then the provider API with the stored token |
| integrations-026 | Directory | Category filter with counts | All, Connected, Code, Chat, Issues, Monitoring, Identity, Other | real (client only) | data from `GET /integrations` |
| integrations-027 | Directory | Search integrations | Matches name, description, category | real (client only) | nothing |
| integrations-028 | Directory | No match | "No integration called “q” yet" + "Ask for q" (opens request prefilled, focus on second field) + "Clear search" | real (client only) | nothing |
| integrations-029 | Directory | Grouped by category | Source code, Chat, Issues, Monitoring and on-call, Identity, Other headings | real | nothing |
| integrations-030 | Card | Card layout | Drawn mark (never a logo), name, status line, description, scope tag, action button; just-changed card flashes | real (client only) | nothing |
| integrations-031 | Card | Status lines | "Connected" / "Single sign-on and SCIM" / "Needs attention" / "Coming soon" / "Not connected" with coloured dot | sample | integrations.state per provider + health |
| integrations-032 | Card | Scope tag | e.g. "6 repositories", "3 channels"; IdP shows "48 members synced" | sample | integration scope list; SCIM-synced member count |
| integrations-033 | Card | GitHub (connected) | "Connected by Akashdeep on Oct 2 · as an app on the kirana-labs organization"; Manage | sample | existing `GET /integrations/github/status` (GitHub App), `GET /integrations/github/repos`; installation account + installed_at |
| integrations-034 | Card | GitLab "Coming soon" + Tell me when | Button becomes disabled "We'll email you"; toast "We'll email you when GitLab is ready." | simulated | `POST /integrations/notify` {provider} (integration_waitlist table) + email when launched |
| integrations-035 | Card | Slack (connected) | Manage | sample | Slack app OAuth v2 install; integrations row provider=slack |
| integrations-036 | Card | Microsoft Teams (not connected) | Connect | sample | Microsoft Teams bot / Graph app registration |
| integrations-037 | Card | Linear (connected) | Manage | sample | Linear OAuth app |
| integrations-038 | Card | Jira (needs attention) | "Fix it" primary button | sample | Atlassian OAuth 2.0 (3LO) + token health check |
| integrations-039 | Card | Sentry, PagerDuty (connected) | Manage | sample | Sentry integration platform app; PagerDuty OAuth/REST key |
| integrations-040 | Card | Datadog (not connected) | Connect | sample | Datadog OAuth app with site selection |
| integrations-041 | Card | Okta (connected), Google Workspace, Entra ID (IdP cards) | "Manage in single sign-on" / "Set up" link to /admin/sso | real | SSO/SCIM itself is on the sso page |
| integrations-042 | Card | Webhooks (not connected) | Connect | sample | webhooks table |
| integrations-043 | Manage sheet | Open | Manage / Fix it opens a side sheet with the mark, name and tag (Connected / Needs attention), connected-by line | real (client only) | `GET /integrations/{provider}` |
| integrations-044 | Manage sheet | Jira revoked callout | "Jira revoked our access at 08:12. Someone removed the app or its token in Jira. One automation is waiting with 2 events." + Reconnect | sample | health check detecting revoked token; queued automation events |
| integrations-045 | Manage sheet | Reconnect | Spinner "Waiting for Jira" 1.4s; tag Connected; "Reconnected by Akashdeep just now"; card flashes; toast "Jira is back. The 2 waiting events are running now." | simulated | Atlassian OAuth reconnect + replay queued events |
| integrations-046 | Manage sheet | What crosses over | Two ends "Agents, offline" ↔ <tool>; each permission row with title, note, direction line (in = read, out = act) | sample | per-provider permission catalogue (static in server) + saved choices |
| integrations-047 | Manage sheet | Locked permissions | "Always on" / "Person only" / "For automations" lock badges, no switch | real | gate enforces locks |
| integrations-048 | Manage sheet | Permission switches | Toggle; row greys out (line cut) when off; Save enables | real (client only) | saved by Save |
| integrations-049 | Manage sheet | GitHub permissions | Read code/issues/PRs (always), read CI, read review comments, push lc/ branches (always), open PR (person only), comment | sample | GitHub App permissions + gate rules |
| integrations-050 | Manage sheet | Slack, Linear, Jira, Sentry, PagerDuty permissions | Each provider's list (e.g. Slack: read channels added, see reactions, post updates, reply in threads, DM owner off) | sample | per-provider permission catalogue |
| integrations-051 | Manage sheet | Never, whatever the settings | Fixed list per tool (e.g. "Merge a pull request or push to main") | real | gate hard-denies these |
| integrations-052 | Manage sheet | Scope chips | Added repositories / channels / teams / projects / schedules; X removes | sample | integration_scopes; lists from provider APIs (GitHub repos, Slack conversations.list, Linear teams, Jira projects, Sentry projects, PagerDuty schedules) |
| integrations-053 | Manage sheet | Add scope select | Lists not-yet-added items; adding updates count | sample | provider list APIs |
| integrations-054 | Manage sheet | Scope count | "N added" / "None: nothing can be read" | real (client only) | nothing |
| integrations-055 | Manage sheet | What your team sees (Slack only) | Live preview of the bot message: "Ready for review in dukaan-web…", "+64 −8 · 6 tests added", Review / Open pull request buttons, "1 reply in the thread", "Also sent directly to Ananya Rao…"; parts follow the switches; all off → "Nothing is posted to Slack…" | real (client only) | real Slack messages via chat.postMessage with Block Kit buttons |
| integrations-056 | Manage sheet | Last 7 days | "1,284 reads · 96 actions · 2 refused" (refused red when > 0) + "See each one" → audit | sample | `GET /integrations/{provider}/stats?range=7d` from gate_requests |
| integrations-057 | Manage sheet | Unsaved changes | Note and Save enable only when switches or scope differ | real (client only) | nothing |
| integrations-058 | Manage sheet | Save | Saves; card redraws; toast "Saved. <Tool> follows these permissions from the next request." | simulated | `PUT /integrations/{provider}` {permissions, scope} + audit_logs |
| integrations-059 | Manage sheet | Close | Close button, backdrop click, Escape | real (client only) | nothing |
| integrations-060 | Disconnect dialog | Confirm | "Disconnect <Tool>?" · "Agents lose everything listed under “What crosses over” at once. Tasks keep running without it." | real (client only) | nothing |
| integrations-061 | Disconnect dialog | Automations that stop | Warning "N automations will stop: …" with Open automations link, or "No automations use it." | sample | automations that depend on the provider (`GET /automations?integration=`) |
| integrations-062 | Disconnect dialog | Disconnect | Marks not connected, closes both, card flashes, toast "<Tool> is disconnected." | simulated | `DELETE /integrations/{provider}` (GitHub: existing `POST /integrations/github/disconnect`) + revoke token at provider + pause dependent automations |
| integrations-063 | Connect dialog | OAuth consent | "Connect <Tool>" · "You'll finish in <Tool>, then come back here." · two lists "The agents will be able to" / "They will never" | real (client only) | nothing |
| integrations-064 | Connect dialog | Datadog site select | US1, US3, US5, EU1 (default), AP1 · "Where your Datadog account lives." | real (client only) | site stored with the integration |
| integrations-065 | Connect dialog | Admin note | "Only owners and admins can connect integrations. This is recorded in the audit log." | real | role check on `POST /integrations/{provider}/connect` + audit log |
| integrations-066 | Connect dialog | Continue to <Tool> | Spinner "Waiting for <Tool> · Finish in the window that opened. We'll pick it up from there." | simulated | `GET /integrations/{provider}/connect` returning the provider's OAuth URL (GitHub has `GET /integrations/github/connect`), popup + callback `GET /integrations/{provider}/callback` |
| integrations-067 | Connect dialog | Teams admin-consent failure (first try) | "Your Microsoft admin needs to approve this app · Nothing was connected. Send the approval link to an admin of your Microsoft tenant, then try again." | simulated | detect AADSTS65001 / admin_consent_required from Microsoft identity platform |
| integrations-068 | Connect dialog | Copy approval link | Toast "Approval link copied." (copies nothing) | simulated | build the tenant admin-consent URL and copy it to the clipboard |
| integrations-069 | Connect dialog | Try again | Restarts the connect flow | real (client only) | nothing |
| integrations-070 | Connect dialog | Connected result | "<Tool> is connected" · "Choose the channels it may post in. Until you do, it posts nowhere." (Datadog: services) · Later / Choose channels (opens sheet) | simulated | callback stores token; scope empty by default |
| integrations-071 | Connect dialog | Default permissions after connect | First permission "Always on", the rest switchable; scope lists Kirana · Engineering / Mobile or checkout-api / search / payments-gateway | sample | provider list APIs |
| integrations-072 | Webhook connect | Explainer | "We sign each event with a secret you can check, and retry for 24 hours if your endpoint is down." | real | signing + retry worker (rows 076–077) |
| integrations-073 | Webhook connect | Endpoint field | Placeholder https://hooks.kirana.example/agents | real (client only) | nothing |
| integrations-074 | Webhook connect | Endpoint validation | "Add the address that should receive events." / "Use a full https:// address. Plain http is refused." | real (client only) | server repeats validation and refuses private addresses (net_guard) |
| integrations-075 | Webhook connect | Event checkboxes | Task started, Ready for review, Pull request opened (on), Task failed (off) | real (client only) | saved with the webhook |
| integrations-076 | Webhook connect | Send a test event | Spinner "Sending a test event · To <url>", then "Webhook is on · The test event came back with 200 OK…" Done; card description becomes "Sends task events to <host>." | simulated | `POST /webhooks` + `POST /webhooks/{id}/test` sending a signed (HMAC-SHA256) request and reporting the status code |
| integrations-077 | Webhook delivery | Events delivered and retried | Signed task events; retried for 24 hours | missing | webhook delivery worker with retry queue (webhook_deliveries table) on task events |
| integrations-078 | Request dialog | Fields | Tool (placeholder "For example, Bitbucket or Asana"), What should the agents do there? | real (client only) | nothing |
| integrations-079 | Request dialog | Validation | "Which tool should we connect?" / "A sentence helps us build the right permissions." | real (client only) | nothing |
| integrations-080 | Request dialog | Send request | "Thanks, we have it · We'll email you when <tool> is ready, and ask you to try it first." Cancel becomes Done | simulated | `POST /integrations/requests` (integration_requests table) + notify the team inbox by email |
| integrations-081 | Request dialog | Cancel / close | Resets the Done label to Cancel on close | real (client only) | nothing |
| integrations-082 | Page | Toasts, dark mode, reduced motion, phone layout | 2.6s toast; dark variants; gate starts paused; stacked grid | real (client only) | nothing |

## Server work this page needs
- `GET /integrations` (all providers with state, connected_by, connected_at, scope count, health), `GET /integrations/{provider}`, `PUT /integrations/{provider}` (permissions + scope), `DELETE /integrations/{provider}`, `GET /integrations/{provider}/connect` + `/callback` for each OAuth provider, `GET /integrations/{provider}/stats`
- Reuse: `GET /integrations/github/status`, `/github/connect`, `/github/repos`, `/github/disconnect` (existing GitHub App flow)
- OAuth apps: Slack (OAuth v2 + Events API), Microsoft Teams (Entra app + admin consent), Linear, Jira (Atlassian 3LO), Sentry, PagerDuty, Datadog (site-aware)
- Token health checker (revoked → needs attention) and queued events replayed on reconnect
- The gate: server-side proxy for every agent call to a tool, permission catalogue per provider, hard "never" rules, gate_requests table, SSE `GET /integrations/gate/stream`, `GET /integrations/gate/log`, entries in audit_logs
- Webhooks: webhooks table, `POST /webhooks`, `POST /webhooks/{id}/test`, HMAC signing, 24-hour retry worker
- `POST /integrations/notify` (waitlist), `POST /integrations/requests` + email
- `GET /automations?integration=` for disconnect impact
- workspaces / members / roles; `GET /inbox/count`

## Counts
real: 13 · real (client only): 25 · sample: 29 · simulated: 12 · missing: 3 · differs: 0 · total: 82
