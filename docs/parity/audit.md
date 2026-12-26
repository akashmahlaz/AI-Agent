# Audit log (audit.html → /admin/audit)

The admin page that answers "who did what, and when" for everything in the workspace: sign-ins, people, policies, tasks, pull requests, keys and workspace settings, by people, agents and connected systems, kept for a year and editable by nobody. The special moment is the live timeline: a 7-day stacked hourly chart whose legend is also the type filter, where you drag across hours to zoom the stream to that stretch, while new events arrive live; any event opens a drawer with before/after values, where it came from, the same task's events start to finish, and the raw JSON. Events can be downloaded as CSV or streamed to Datadog, S3 or an HTTPS endpoint.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| audit-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | sample | GET /workspaces (the signed-in person's workspaces with plan and member count); `workspaces` + `workspace_members` tables |
| audit-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | sample | GET /workspaces |
| audit-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | simulated | POST /workspaces/{id}/switch (active workspace on the session) |
| audit-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| audit-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| audit-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | sample | Unread count: GET /inbox/count |
| audit-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| audit-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | sample | Name from /auth/me; role from workspace_members |
| audit-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| audit-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| audit-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Audit log" | sample | Workspace name from GET /workspaces/current |
| audit-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | sample | Member count from GET /admin/members |
| audit-013 | Shell | Owners and admins only | The console is for owners and admins | missing | Role guard on every /admin/* endpoint and on the route |
| audit-014 | Top bar | Live / Paused | Toggle button with a live dot; Paused stops new events arriving | real (client only) | Live feed (see live lines) |
| audit-015 | Top bar | Export | Opens the export dialog with current counts | real (client only) | nothing |
| audit-016 | Header | Title and intro | "Audit log … Kept for one year." | real | Retention by plan (1 year on Team) enforced by a job |
| audit-017 | Timeline | Title | "Last 7 days" and "Drag across the chart to look at a stretch of time" | real (client only) | nothing |
| audit-018 | Timeline | Type chips | Sign-ins, People, Policies, Tasks, Pull requests, Keys, Workspace, each with colour and count matching the other filters | sample | Counts from GET /admin/audit/histogram (or computed from GET /admin/audit) |
| audit-019 | Timeline | Type chip clicks | First click isolates one type; later clicks add/remove; Alt/⌘-click isolates; turning all off brings all back | real (client only) | Type filter passed to GET /admin/audit?types= |
| audit-020 | Timeline | Hourly bars | 168 stacked bars by type, day separators and labels ("Fri 19"…), max label "N an hour", a "Now" line | sample | GET /admin/audit/histogram?from=&to=&tz= (hour buckets by type, same filters) |
| audit-021 | Timeline | Hover tooltip | Highlights the hour; tooltip "Wed 24 Dec, 14:00–15:00" with counts per type and total, "Click or drag to filter" or "No events · Quiet hour" | sample | Same histogram data |
| audit-022 | Timeline | Click an hour | Filters to that hour; clicking it again clears | real (client only) | Time range passed to GET /admin/audit |
| audit-023 | Timeline | Drag a range | Brush across hours; footer updates live while dragging; dims bars outside | real (client only) | Time range passed to GET /admin/audit |
| audit-024 | Timeline | Footer | "N events in view · busiest hour X · Times in India (IST)" or "Showing <range> · N events" with Clear range | sample | Totals from the server for the current filters |
| audit-025 | Timeline | Esc clears the range | Esc (with no dialog open) clears the range and closes the drawer | real (client only) | nothing |
| audit-026 | Filters | Search | Searches people, repositories, IPs, IDs, emails, cities; every word must match; 140 ms debounce; matched words highlighted in rows | sample | GET /admin/audit?q= (server-side search over actor, text, ip, id, repo, email, city) |
| audit-027 | Filters | / shortcut | "/" focuses search unless typing or a dialog is open | real (client only) | nothing |
| audit-028 | Filters | Person | Anyone / Agents and systems / each person who appears | sample | GET /admin/audit/actors |
| audit-029 | Filters | Group | All groups or one group (an agent's event counts for the group of the person it acts for) | sample | Groups from GET /admin/groups; filter server-side |
| audit-030 | Filters | Repository | All repositories or one | sample | Repos from the GitHub app; filter server-side |
| audit-031 | Filters | Date | Last 24 hours / 7 days / 30 days (clears the range); 30 days toasts "This workspace's first 7 days are shown. Older events are kept for a year." | sample | GET /admin/audit?days= |
| audit-032 | Filters | Time zone | IST / UTC switch for every time on the page | real (client only) | Workspace time zone setting for the default |
| audit-033 | Filters | Active filter style | Selects with a value are highlighted | real (client only) | nothing |
| audit-034 | Chips | Filter chips | "Search: …", "Person: …", "Group: …", "Repository: …", "Types: …", "Time: …", each removable; "Clear all" when more than one | real (client only) | nothing |
| audit-035 | Stream | Day headers | "Today · Thursday, December 25" with "N events" | sample | From GET /admin/audit |
| audit-036 | Stream | Event row | Time, actor badge (person avatar, agent letter P/R, system tag SCIM/SSO/GH/$), sentence with names and code, type dot and name, repo or IP, city for sign-ins | sample | `audit_logs` extended: workspace_id, actor kind/name/email/role, text, type, repo, ip, city, device, via, outcome, changes, reason, request id, task thread id |
| audit-037 | Stream | Outcome tag | Red "Failed" or "N changes" | sample | outcome + changes fields |
| audit-038 | Stream | Selected and fresh rows | The open event stays highlighted; new live events flash | real (client only) | nothing |
| audit-039 | Stream | No matches | "No events match. Nothing for "…" with these filters. Try a wider time range, or clear a filter." with Clear all filters | real (client only) | nothing |
| audit-040 | Stream | Show older events | "Showing 60 of N" with Show older events (spinner "Loading", +60), or "N events · that's everything in this range" | sample | Cursor pagination on GET /admin/audit (limit 60) |
| audit-041 | Sources | Everything is recorded | Sign-ins (Okta/GitHub/Google, failed codes, blocked sign-ins, sign out everywhere), invites, role changes, SCIM creates, group changes, policy changes and exceptions, task start/stop, Reviewer sign-off, human approvals, PR opened/merged (GitHub webhook), API keys and secret rotations, integrations, budgets, billing contact | missing | Audit writes from every endpoint and job (auth, members, SCIM, policies, runs, agent sign-off, inbox approvals, GitHub webhooks, keys, environments, billing); only login exists today and nothing writes audit_logs |
| audit-042 | Sources | Nobody can edit or delete it | Append-only, owners included | missing | No update/delete path; DB grant or trigger blocking UPDATE/DELETE on audit_logs |
| audit-043 | Sources | Location and device | IP, city and device on sign-ins and web actions | missing | Capture IP + user agent per request; GeoIP lookup for city |
| audit-044 | Drawer | Open an event | Side drawer with event id; scrim on screens under 1100 px; address becomes ?event=<id>; focus moves to Close | real (client only) | GET /admin/audit/{id} |
| audit-045 | Drawer | Lead | Actor badge and the full sentence | sample | Event record |
| audit-046 | Drawer | Tags | Type, Succeeded/Failed, repository | sample | Event record |
| audit-047 | Drawer | Reason given | The quoted reason saved with a change | sample | reason field (from Policies / Billing saves) |
| audit-048 | Drawer | Before and after | Table Field / Before / After; "Nothing" for new values, "Redacted" for secrets | sample | changes field (secrets never stored) |
| audit-049 | Drawer | Details | When in IST and UTC with "N min ago"; Who (role and email, or "Acting for X", or system description); Through; From IP · city · device; Request req_… | sample | Event record |
| audit-050 | Drawer | Same task, start to finish | List of every event of the same task (start, Reviewer sign-off, approval, PR opened, merged); clicking one opens it | sample | thread id on events; GET /admin/audit?thread= |
| audit-051 | Drawer | Raw event | Pretty JSON (id, type, time, actor, action, repository, ip, location, device, outcome, changes, reason) | sample | Event record |
| audit-052 | Drawer | Copy as JSON | Copies the JSON, toast "Copied the event as JSON" | real (client only) | nothing |
| audit-053 | Drawer | Copy link | Copies the page address with ?event=, toast "Copied a link to this event. Only admins can open it." | real (client only) | GET /admin/audit/{id} behind the admin guard |
| audit-054 | Drawer | Only this person | "Only Meera" (or "Only agents and systems") sets the Person filter and closes the drawer | real (client only) | nothing |
| audit-055 | Drawer | Close | Close button, scrim click or Esc; address returns to the plain path | real (client only) | nothing |
| audit-056 | Drawer | Deep link | Opening /admin/audit?event=<id> opens that event | real (client only) | GET /admin/audit/{id} |
| audit-057 | Live | New events arrive | About every 7 s (12 s with reduced motion) a new event is added at the top, chips, chart and footer update; nothing while Paused or the tab is hidden | simulated | Live push: WebSocket or SSE GET /admin/audit/stream |
| audit-058 | Live | New events pill | When the stream is scrolled past, a pill "N new events" collects them; clicking it scrolls to the stream; scrolling back up shows them | real (client only) | nothing beyond the live feed |
| audit-059 | Deep link | ?type= | Opening with ?type=policy (from Policies' "Policy history") shows only that type | real (client only) | nothing |
| audit-060 | Export CSV | Mode switch | Download CSV / Stream to a destination; note and button text change | real (client only) | nothing |
| audit-061 | Export CSV | Scope | "Events matching your filters · N" or "Everything in the last 7 days · N"; "Older events, back to January, come as a separate file by email." | sample | Counts from the server; email export job for older events |
| audit-062 | Export CSV | Columns | Nine columns (time UTC, who, email, type, what happened, repository, IP, before and after, event ID); none picked: "Keep at least one column." | real (client only) | nothing |
| audit-063 | Export CSV | Download CSV | Builds kirana-labs-audit-2026-12-25.csv in the browser and saves it; toast "Downloaded N events as CSV"; "Secrets are redacted in every export." | sample | GET /admin/audit/export.csv?filters&cols= (server-built, all matching rows not just the loaded page) + audit event for the export |
| audit-064 | Export stream | Destinations | Datadog (logs in your site), Amazon S3 (one JSON file per hour), HTTPS endpoint (signed POST per event) | real (client only) | nothing |
| audit-065 | Export stream | Datadog fields | Site (US1 / EU1 / AP1), API key (32 letters and numbers: "Paste the API key from Datadog…"), tags (default "source:lovecode, env:production") | real (client only) | Stored encrypted with the destination |
| audit-066 | Export stream | S3 fields | Bucket (3–63 lowercase…), region, role ARN ("Use a role ARN like arn:aws:iam::123456789012:role/audit-writer."); "We write with this role and nothing else. No keys are stored." | real (client only) | AWS STS assume-role from the server |
| audit-067 | Export stream | HTTPS fields | Endpoint URL ("Use an https:// address."), signing secret shown masked with Copy (toast "Copied. Keep it in your secrets manager."), "shown in full only once, when you save" | simulated | Generate a real signing secret on save; HMAC signature header on each POST |
| audit-068 | Export stream | Send a test event | Validates, spinner "Sending", then "Test event delivered in 212 ms. Look for audit.test on the other side."; button "Send again" | simulated | POST /admin/audit/destinations/test (sends one audit.test event, reports latency or the error) |
| audit-069 | Export stream | Start streaming / Save destination | Closes; destination card appears; toast "Streaming to X. The next event goes out within a minute." (or "…Send a test event any time from Export."); "New events arrive within a minute. Missed ones retry for 72 hours." | simulated | POST/PUT /admin/audit/destinations + delivery worker (batch ≤1 min, retries for 72 h, queue) |
| audit-070 | Destination | Streaming card | "Streaming every event to Datadog · EU1 · Last delivery just now · nothing waiting" with Edit | simulated | GET /admin/audit/destinations (last delivery, queued count) |
| audit-071 | Destination | Failing card | "Delivery to X is failing · 403 Forbidden since 09:12 IST. 214 events are queued and retry for 72 hours." with "Update the key" | simulated | Delivery worker status + error |
| audit-072 | Destination | Stop | Removes the card, toast "Stopped streaming to X" with Undo | simulated | DELETE /admin/audit/destinations/{id} (undo re-creates) + audit event |
| audit-073 | Data | Sample events | A week of seeded events for 48 people, 30 tasks, agents, Okta SCIM/SSO, GitHub, plus the overview's events (Rohan made Admin, Neha created by SCIM, PR #482, billing-api review policy, Razorpay allowlist, blocked GitHub sign-in, exceptions, Payments budget, invites, Bedrock key) | sample | Real audit_logs |
| audit-074 | States | Filled | Sample week, live on, ?event= opens that event | sample | Real data |
| audit-075 | States | Loading | Skeleton chips, empty chart, skeleton rows; fills after 1.6 s | simulated | Driven by the real query state |
| audit-076 | States | New workspace | Three events (signed in with Google Workspace, created the workspace, connected the GitHub App), live off, "That's the whole story so far… Nobody can edit or delete it, owners included." with Invite your team (members ?invite=1) | simulated | Driven by real data (onboarding writes these events) |
| audit-077 | States | Error | "Live updates stopped. Events are still being recorded; you're seeing everything up to 10:31 IST." with Reconnect (spinner, toast "Reconnected. 3 events came in while you were away."); failing Datadog card | simulated | Live feed disconnect + resume with missed count |
| audit-078 | Layout | Phones, dark mode, reduced motion | Time moves under the sentence on phones, drawer full width with scrim; dark theme; no smooth scroll and slower live ticks with reduced motion; chart redraws on resize | real (client only) | nothing |

## Server work this page needs
- Extend `audit_logs`: workspace_id, actor kind/name/email/role, type, text, repo, ip, city, device, via, outcome, changes jsonb, reason, request id, task thread id; indexes by workspace/time/type/actor/repo
- One audit writer used by every endpoint and job (auth, members, SCIM, policies, runs, agent sign-off, approvals, GitHub webhooks, keys, environments, billing, compliance, onboarding)
- Append-only guarantee (block UPDATE/DELETE) and 1-year retention job (plan-based)
- Request IP + user agent capture; GeoIP city lookup
- GET /admin/audit (filters: q, types, person, group, repo, days, from/to, tz, thread; cursor pagination), GET /admin/audit/{id}, GET /admin/audit/histogram, GET /admin/audit/actors
- Live push: SSE or WebSocket GET /admin/audit/stream
- GET /admin/audit/export.csv (server-built, chosen columns, secrets redacted) and email export for older ranges
- Streaming destinations: `audit_destinations` table (Datadog key encrypted, S3 bucket + role ARN, HTTPS URL + signing secret), POST/PUT/DELETE /admin/audit/destinations, POST …/test, delivery worker with batching, 72 h retries, status and queue count
- Shared: workspace model, role guard, GET /admin/groups
- Done Dec 26: audit_logs extended (workspace, actor kind person/agent/system/service account, actor label, target label, before/after, IP, device, request id) and written by every endpoint that changes something (http/audit.rs); GET /workspaces/{id}/audit?actor=&limit= gives the latest. Left: the filtered, paged reads, histogram, stream, export and destinations.

## Counts
real: 2 · real (client only): 31 · sample: 30 · simulated: 11 · missing: 4 · differs: 0 · total: 78
