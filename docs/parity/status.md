# Status (status.html → /status)

The public health page. The special moment is the heartbeat: a glass card says "All systems working" next to a glowing orb, with a "checked N seconds ago" counter, the number of workspaces running and 90-day uptime, over an ECG-style line that scrolls endlessly — one beat per completed agent step — and a live UTC clock. Below: eight components in four groups, each with 90 daily bars you can hover or walk with the arrow keys to read a day; scheduled maintenance; API response time with a sparkline; an incident history with timestamped updates; and an incident-email subscription. Every number on the page is sample data today ("Preview data" badge); the server only has /healthz and /readyz.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| status-001 | Header | Shared site header | Logo, menu, Log in, Start building | real | nothing |
| status-002 | Header | Phone burger menu | Drop-down menu | real (client only) | nothing |
| status-003 | Head | "Preview data" badge | Amber dot; tooltip "Numbers on this page are sample data" | sample | Remove once the page reads real data (status-006 onward) |
| status-004 | Heartbeat | Headline "All systems working" | Overall state in words | sample | New GET /status/summary (public): overall state from component checks (working / degraded / partial / major / maintenance) with matching text |
| status-005 | Heartbeat | Orb | Glowing state colour | sample | Colour from GET /status/summary |
| status-006 | Heartbeat | "Checked N seconds ago · every 30 seconds from 3 regions" | Counter counts up each second, wraps every 30 ("Checked just now" under 2s) | simulated | Needs a checker job probing components every 30s and storing results (status_checks table); summary returns last_checked_at. "3 regions" is BLOCKED until there are probes in 3 places (one VM today) |
| status-007 | Heartbeat | Workspaces running KPI | 1,284, drifts by a few every 5s | sample | GET /status/summary: count of runs with status running (runs table) |
| status-008 | Heartbeat | Uptime 90 days KPI | 99.98% | sample | Computed from status_checks / incidents over 90 days |
| status-009 | Heartbeat | ECG line | Endless scrolling heartbeat; one beat per completed agent step; seeded random beat heights and gaps; seamless loop; faster and wider on phones | simulated | Real beats need a public count of completed agent steps per interval (run_events tool-result/step events), e.g. GET /status/heartbeat → recent step timestamps, or SSE /status/stream |
| status-010 | Heartbeat | Caption + UTC clock | "agent runtime heartbeat · one beat per completed agent step", clock HH:MM:SS UTC every second | real (client only) | nothing for the clock |
| status-011 | Components | Heading and legend | Working, Degraded, Partial outage, Major outage, Maintenance | real | nothing |
| status-012 | Components | Groups and components | Product: Web app, Phone apps and notifications; Agents: Agent runtime, Model provider gateway; Workspaces: Workspace start-up, Snapshots and storage; Integrations: GitHub App and webhooks, Tasks API | sample | New GET /status/components with each component's state and 90 daily states. Several components don't exist yet (phone apps, snapshots, Tasks API): list only what exists, or mark them |
| status-013 | Components | Current state chip per component | "Working" | sample | From GET /status/components |
| status-014 | Components | 90 daily bars | Coloured by the worst state that day | sample | Daily rollups from status_checks + incidents (status_daily table or computed) |
| status-015 | Components | Uptime per component | 100 − (minutes not working, excluding maintenance) / (90 × 1440) × 100, two decimals | real (client only) | nothing for the formula; input minutes need status-014 |
| status-016 | Components | Hover a day | Tooltip: date (en-GB, UTC), state with colour, incident title · minutes, or "Every check passed"; kept inside the row | real (client only) | nothing |
| status-017 | Components | Keyboard | Focus a row: shows the last day; ← → move a day; Home / End jump to first / last; on phones only the last 45 days are reachable | real (client only) | nothing |
| status-018 | Components | Leave / blur | Tooltip hides | real (client only) | nothing |
| status-019 | Components | Screen-reader label | "Name: 90 days, N% uptime. Use left and right arrow keys…"; tooltip is aria-live | real (client only) | nothing |
| status-020 | Components | Phones | 45 bars instead of 90, "45 days ago" label, descriptions hidden | real (client only) | nothing |
| status-021 | Components | Help line | "Hover a day, or focus a row and use the arrow keys…" | real | nothing |
| status-022 | Maintenance | Scheduled maintenance card | Calendar tile Jan 7, title, time window, impact text (503 with Retry-After) | sample | New maintenance table + GET /status/maintenance (upcoming); admin way to add one |
| status-023 | Response time | Median and 95th percentile | 142 ms, 388 ms | sample | Request timing middleware recording latency per request; GET /status/latency?window=24h returning p50, p95 and 48 half-hour points |
| status-024 | Response time | Sparkline | 48 points over 24h, area + line, labels 24h ago / 12h / now, aria-label summary | sample | From GET /status/latency |
| status-025 | Incidents | Heading "Last 90 days · times in UTC" | | real | nothing |
| status-026 | Incidents | Grouped by month | December, November, October, September | sample | New incidents + incident_updates tables; GET /status/incidents?days=90 |
| status-027 | Incidents | Incident rows | Title, date and time range, duration, severity chip coloured; newest open by default; expand/collapse | sample | From GET /status/incidents |
| status-028 | Incidents | Updates timeline | Resolved / Monitoring / Identified / Investigating / Completed / Started with times and text | sample | incident_updates rows |
| status-029 | Incidents | Link to changelog #v2-2 | Inside an update | real | nothing (link works; content sample) |
| status-030 | Incidents | Quiet month | "No incidents from 26 to 30 September." | sample | Computed when a month in range has none |
| status-031 | Incidents | Admin side | Not shown on the page, but implied | missing | Needs a way to open/update/resolve incidents (admin endpoint POST /admin/status/incidents, /updates) |
| status-032 | Subscribe | Copy | "Hear about incidents first" | real | nothing |
| status-033 | Subscribe | Email + validation | "Please enter a valid email address." and focus | real (client only) | nothing |
| status-034 | Subscribe | Components to follow | Agents and workspaces (on), GitHub App (on), API only (off) | real (client only) | nothing (sent with the form once status-035 exists) |
| status-035 | Subscribe | Subscribe submit | Shows "✓ Subscribed. You will hear from us only when something changes here." Nothing is sent | simulated | New POST /status/subscribe {email, components[]} (double opt-in), unsubscribe link, email on incident start / update / resolve (email service) |
| status-036 | Page | Responsive | Duo cards and subscribe stack under 900px; incident layout compacts on phones | real (client only) | nothing |
| status-037 | Page | Reduced motion | Workspace count stays still; ECG static | real (client only) | nothing |
| status-038 | Footer | Shared footer | Columns and copyright | real | nothing |
| status-039 | Footer | "Screen map" link | screens.html | missing | Design index only; decide whether it ships |
| status-040 | Footer | "All systems working" | Fixed text (this page is its target) | sample | GET /status/summary (same as status-004) |

## Server work this page needs
- Checker job every 30s probing each component (DB via /readyz, sandbox, GitHub API, model gateway, web app) into status_checks; daily rollups.
- Public endpoints: GET /status/summary (state, text, last_checked_at, running workspaces, 90-day uptime), GET /status/components (state + 90 daily states each), GET /status/latency (p50, p95, 48 points), GET /status/incidents, GET /status/maintenance, and a heartbeat feed (GET /status/heartbeat or SSE) of completed agent steps.
- Request-latency recording middleware.
- incidents, incident_updates, maintenance tables + admin endpoints to manage them.
- POST /status/subscribe with double opt-in, unsubscribe, incident emails (email service).
- BLOCKED: "from 3 regions" needs probes in three places.

## Counts
real: 7 · real (client only): 12 · sample: 16 · simulated: 3 · missing: 2 · differs: 0 · total: 40
