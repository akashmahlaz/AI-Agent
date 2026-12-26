# Audit log (audit.html → /admin/audit)

The admin page that answers "who did what, and when" for everything in the workspace: sign-ins, people, policies, tasks, pull requests, keys and workspace settings, by people, agents and connected systems, kept for a year and editable by nobody. The special moment is the live timeline: a 7-day stacked hourly chart whose legend is also the type filter, where you drag across hours to zoom the stream to that stretch, while new events arrive live; any event opens a drawer with before/after values, where it came from, the same task's events start to finish, and the raw JSON. Events can be downloaded as CSV or streamed to Datadog, S3 or an HTTPS endpoint.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| audit-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| audit-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| audit-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | real | nothing (shared sidebar: POST /workspaces/{id}/switch, then the page reads the new workspace) |
| audit-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| audit-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| audit-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| audit-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| audit-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| audit-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| audit-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| audit-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Audit log" | real | nothing (admin shell: the workspace name from GET /workspaces) |
| audit-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | real | nothing (admin shell: member count from the workspace) |
| audit-013 | Shell | Owners and admins only | The console is for owners and admins | real | nothing (every audit endpoint needs Read the audit log; the console sends non-admins to their tasks) |
| audit-014 | Top bar | Live / Paused | Toggle button with a live dot; Paused stops new events arriving | real | nothing |
| audit-015 | Top bar | Export | Opens the export dialog with current counts | real (client only) | nothing |
| audit-016 | Header | Title and intro | "Audit log … Kept for one year." | real | nothing (a daily job removes rows past 365 days; plan-based lengths wait for plans) |
| audit-017 | Timeline | Title | "Last 7 days" and "Drag across the chart to look at a stretch of time" | real (client only) | nothing |
| audit-018 | Timeline | Type chips | Sign-ins, People, Policies, Tasks, Pull requests, Keys, Workspace, each with colour and count matching the other filters | real | nothing (counted from the workspace's real events; GET …/audit/histogram gives the same totals) |
| audit-019 | Timeline | Type chip clicks | First click isolates one type; later clicks add/remove; Alt/⌘-click isolates; turning all off brings all back | real (client only) | Type filter passed to GET /admin/audit?types= |
| audit-020 | Timeline | Hourly bars | 168 stacked bars by type, day separators and labels ("Fri 19"…), max label "N an hour", a "Now" line | real | nothing (drawn from the loaded window; GET /workspaces/{id}/audit/histogram?tz= counts per hour per type on the server) |
| audit-021 | Timeline | Hover tooltip | Highlights the hour; tooltip "Wed 24 Dec, 14:00–15:00" with counts per type and total, "Click or drag to filter" or "No events · Quiet hour" | real | nothing |
| audit-022 | Timeline | Click an hour | Filters to that hour; clicking it again clears | real (client only) | Time range passed to GET /admin/audit |
| audit-023 | Timeline | Drag a range | Brush across hours; footer updates live while dragging; dims bars outside | real (client only) | Time range passed to GET /admin/audit |
| audit-024 | Timeline | Footer | "N events in view · busiest hour X · Times in India (IST)" or "Showing <range> · N events" with Clear range | real | nothing |
| audit-025 | Timeline | Esc clears the range | Esc (with no dialog open) clears the range and closes the drawer | real (client only) | nothing |
| audit-026 | Filters | Search | Searches people, repositories, IPs, IDs, emails, cities; every word must match; 140 ms debounce; matched words highlighted in rows | real | nothing (the page searches the loaded window at once; GET …/audit/events?q= and the CSV search on the server) |
| audit-027 | Filters | / shortcut | "/" focuses search unless typing or a dialog is open | real (client only) | nothing |
| audit-028 | Filters | Person | Anyone / Agents and systems / each person who appears | real | nothing (people who appear in the real log; GET …/audit/actors) |
| audit-029 | Filters | Group | All groups or one group (an agent's event counts for the group of the person it acts for) | real | nothing (the workspace's groups; an agent's event counts for its person's groups) |
| audit-030 | Filters | Repository | All repositories or one | real | nothing (the workspace's repositories) |
| audit-031 | Filters | Date | Last 24 hours / 7 days / 30 days (clears the range); 30 days toasts "This workspace's first 7 days are shown. Older events are kept for a year." | real | nothing (30 days loads 30 days from the server) |
| audit-032 | Filters | Time zone | IST / UTC switch for every time on the page | real (client only) | Workspace time zone setting for the default |
| audit-033 | Filters | Active filter style | Selects with a value are highlighted | real (client only) | nothing |
| audit-034 | Chips | Filter chips | "Search: …", "Person: …", "Group: …", "Repository: …", "Types: …", "Time: …", each removable; "Clear all" when more than one | real (client only) | nothing |
| audit-035 | Stream | Day headers | "Today · Thursday, December 25" with "N events" | real | nothing |
| audit-036 | Stream | Event row | Time, actor badge (person avatar, agent letter P/R, system tag SCIM/SSO/GH/$), sentence with names and code, type dot and name, repo or IP, city for sign-ins | real | city: needs a GeoIP database (none chosen); everything else is real |
| audit-037 | Stream | Outcome tag | Red "Failed" or "N changes" | real | nothing |
| audit-038 | Stream | Selected and fresh rows | The open event stays highlighted; new live events flash | real (client only) | nothing |
| audit-039 | Stream | No matches | "No events match. Nothing for "…" with these filters. Try a wider time range, or clear a filter." with Clear all filters | real (client only) | nothing |
| audit-040 | Stream | Show older events | "Showing 60 of N" with Show older events (spinner "Loading", +60), or "N events · that's everything in this range" | real | nothing (60 at a time from the loaded window; the server pages with a cursor) |
| audit-041 | Sources | Everything is recorded | Sign-ins (Okta/GitHub/Google, failed codes, blocked sign-ins, sign out everywhere), invites, role changes, SCIM creates, group changes, policy changes and exceptions, task start/stop, Reviewer sign-off, human approvals, PR opened/merged (GitHub webhook), API keys and secret rotations, integrations, budgets, billing contact | missing | Written today: sign-ins, sessions, people, invites, groups, roles, tasks, runs, pull requests, pushes, provider keys, workspace, audit exports and destinations, API tokens. Still to write: SCIM, policies and exceptions, Reviewer sign-off, inbox approvals, GitHub webhooks, budgets, billing (those features don't exist yet) |
| audit-042 | Sources | Nobody can edit or delete it | Append-only, owners included | real | nothing (a trigger refuses UPDATE, DELETE and TRUNCATE; only the foreign keys' nulling and the retention job get through) |
| audit-043 | Sources | Location and device | IP, city and device on sign-ins and web actions | missing | IP and device are captured on every row; the city needs a GeoIP database (none chosen) |
| audit-044 | Drawer | Open an event | Side drawer with event id; scrim on screens under 1100 px; address becomes ?event=<id>; focus moves to Close | real | nothing |
| audit-045 | Drawer | Lead | Actor badge and the full sentence | real | nothing |
| audit-046 | Drawer | Tags | Type, Succeeded/Failed, repository | real | nothing |
| audit-047 | Drawer | Reason given | The quoted reason saved with a change | real | nothing (the reason column is written when a save passes one; Policies and Billing will) |
| audit-048 | Drawer | Before and after | Table Field / Before / After; "Nothing" for new values, "Redacted" for secrets | real | nothing (secrets are redacted on read) |
| audit-049 | Drawer | Details | When in IST and UTC with "N min ago"; Who (role and email, or "Acting for X", or system description); Through; From IP · city · device; Request req_… | real | city: needs a GeoIP database |
| audit-050 | Drawer | Same task, start to finish | List of every event of the same task (start, Reviewer sign-off, approval, PR opened, merged); clicking one opens it | real | nothing (events about a task carry its thread) |
| audit-051 | Drawer | Raw event | Pretty JSON (id, type, time, actor, action, repository, ip, location, device, outcome, changes, reason) | real | nothing |
| audit-052 | Drawer | Copy as JSON | Copies the JSON, toast "Copied the event as JSON" | real (client only) | nothing |
| audit-053 | Drawer | Copy link | Copies the page address with ?event=, toast "Copied a link to this event. Only admins can open it." | real | nothing |
| audit-054 | Drawer | Only this person | "Only Meera" (or "Only agents and systems") sets the Person filter and closes the drawer | real (client only) | nothing |
| audit-055 | Drawer | Close | Close button, scrim click or Esc; address returns to the plain path | real (client only) | nothing |
| audit-056 | Drawer | Deep link | Opening /admin/audit?event=<id> opens that event | real | nothing (an event outside the window loads from GET …/audit/events/{eid}) |
| audit-057 | Live | New events arrive | About every 7 s (12 s with reduced motion) a new event is added at the top, chips, chart and footer update; nothing while Paused or the tab is hidden | real | nothing (GET /workspaces/{id}/audit/stream, from Postgres notices as rows commit) |
| audit-058 | Live | New events pill | When the stream is scrolled past, a pill "N new events" collects them; clicking it scrolls to the stream; scrolling back up shows them | real (client only) | nothing |
| audit-059 | Deep link | ?type= | Opening with ?type=policy (from Policies' "Policy history") shows only that type | real (client only) | nothing |
| audit-060 | Export CSV | Mode switch | Download CSV / Stream to a destination; note and button text change | real (client only) | nothing |
| audit-061 | Export CSV | Scope | "Events matching your filters · N" or "Everything in the last 7 days · N"; "Older events, back to January, come as a separate file by email." | real | Older events by email: not built (needs an email export job) |
| audit-062 | Export CSV | Columns | Nine columns (time UTC, who, email, type, what happened, repository, IP, before and after, event ID); none picked: "Keep at least one column." | real (client only) | nothing |
| audit-063 | Export CSV | Download CSV | Builds kirana-labs-audit-2026-12-25.csv in the browser and saves it; toast "Downloaded N events as CSV"; "Secrets are redacted in every export." | real | nothing (GET …/audit/export.csv builds every matching row, logs the export) |
| audit-064 | Export stream | Destinations | Datadog (logs in your site), Amazon S3 (one JSON file per hour), HTTPS endpoint (signed POST per event) | real (client only) | nothing |
| audit-065 | Export stream | Datadog fields | Site (US1 / EU1 / AP1), API key (32 letters and numbers: "Paste the API key from Datadog…"), tags (default "source:lovecode, env:production") | real | nothing (the key is stored sealed) |
| audit-066 | Export stream | S3 fields | Bucket (3–63 lowercase…), region, role ARN ("Use a role ARN like arn:aws:iam::123456789012:role/audit-writer."); "We write with this role and nothing else. No keys are stored." | real | nothing (STS AssumeRole with the workspace id as external id; needs the server's own AWS credentials) |
| audit-067 | Export stream | HTTPS fields | Endpoint URL ("Use an https:// address."), signing secret shown masked with Copy (toast "Copied. Keep it in your secrets manager."), "shown in full only once, when you save" | real | nothing (a random secret made for the form; every POST carries lovecode-signature t=…,v1=HMAC-SHA256) |
| audit-068 | Export stream | Send a test event | Validates, spinner "Sending", then "Test event delivered in 212 ms. Look for audit.test on the other side."; button "Send again" | real | nothing (POST …/audit/destinations/test) |
| audit-069 | Export stream | Start streaming / Save destination | Closes; destination card appears; toast "Streaming to X. The next event goes out within a minute." (or "…Send a test event any time from Export."); "New events arrive within a minute. Missed ones retry for 72 hours." | real | nothing (delivery worker every 30 s; failures keep their place; 72 h retry window) |
| audit-070 | Destination | Streaming card | "Streaming every event to Datadog · EU1 · Last delivery just now · nothing waiting" with Edit | real | nothing |
| audit-071 | Destination | Failing card | "Delivery to X is failing · 403 Forbidden since 09:12 IST. 214 events are queued and retry for 72 hours." with "Update the key" | real | nothing |
| audit-072 | Destination | Stop | Removes the card, toast "Stopped streaming to X" with Undo | real | nothing (Undo restores it where it left off) |
| audit-073 | Data | Sample events | A week of seeded events for 48 people, 30 tasks, agents, Okta SCIM/SSO, GitHub, plus the overview's events (Rohan made Admin, Neha created by SCIM, PR #482, billing-api review policy, Razorpay allowlist, blocked GitHub sign-in, exceptions, Payments budget, invites, Bedrock key) | real | nothing (the live workspace's own events) |
| audit-074 | States | Filled | Sample week, live on, ?event= opens that event | real | nothing |
| audit-075 | States | Loading | Skeleton chips, empty chart, skeleton rows; fills after 1.6 s | real | nothing |
| audit-076 | States | New workspace | Three events (signed in with Google Workspace, created the workspace, connected the GitHub App), live off, "That's the whole story so far… Nobody can edit or delete it, owners included." with Invite your team (members ?invite=1) | real | nothing (a log of three events or fewer tells its story) |
| audit-077 | States | Error | "Live updates stopped. Events are still being recorded; you're seeing everything up to 10:31 IST." with Reconnect (spinner, toast "Reconnected. 3 events came in while you were away."); failing Datadog card | real | nothing (a dropped stream shows the box; Reconnect reloads and counts what came in) |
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
- Done Dec 26 (w3): filtered paged reads with a cursor, one event with its task, histogram, actors, live stream (Postgres LISTEN/NOTIFY), server-built CSV, append-only trigger, yearly retention job, streaming to HTTPS (signed), Datadog (logs intake) and S3 (assumed role, hourly files) with a 30 s delivery worker. Left: GeoIP city, emailing older exports, audit writes from features that don't exist yet.

## Counts
real: 51 · real (client only): 25 · sample: 0 · simulated: 0 · missing: 2 · differs: 0 · total: 78
