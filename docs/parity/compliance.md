# Compliance (compliance.html → /admin/compliance)

The admin page for data requests and legal matters: take out everything Kirana Labs keeps (export), delete what someone asks to be deleted against a deadline, freeze deletion with legal holds, see how long each kind of data lives, and download reports built from live data, with an honest "where we stand" (no SOC 2, no ISO badge). The special moment is the frozen clock: each deletion request has a clock running from the day it arrived to its deadline, and placing a legal hold on that person or repository stops the clock where it is, with an ice flash; lifting the hold restarts it with the paused days added back.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| compliance-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | sample | GET /workspaces (the signed-in person's workspaces with plan and member count); `workspaces` + `workspace_members` tables |
| compliance-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | sample | GET /workspaces |
| compliance-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | simulated | POST /workspaces/{id}/switch (active workspace on the session) |
| compliance-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| compliance-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| compliance-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | sample | Unread count: GET /inbox/count |
| compliance-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| compliance-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | sample | Name from /auth/me; role from workspace_members |
| compliance-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| compliance-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| compliance-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Compliance" | sample | Workspace name from GET /workspaces/current |
| compliance-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | sample | Member count from GET /admin/members |
| compliance-013 | Shell | Owners and admins only | The console is for owners and admins | missing | Role guard on every /admin/* endpoint and on the route |
| compliance-014 | Top bar | Place a legal hold | Button (short label "Hold" on phones) opening the hold dialog | real (client only) | nothing |
| compliance-015 | Header | Title and intro | "Compliance" and the line with a link to the audit log | real | nothing |
| compliance-016 | Strip | Open deletion requests | Count of open requests and "Next due in N days" / "Nothing due" (held ones excluded) | sample | GET /admin/compliance/requests |
| compliance-017 | Strip | Legal holds | Count with "N on people · M on repositories" / "None in force" | sample | GET /admin/compliance/holds |
| compliance-018 | Strip | Transcripts kept | "90 days · 30 for Security · change" (link to Policies) | sample | Retention from GET /admin/policies |
| compliance-019 | Strip | Audit log kept | "1 year · 18,730 events so far" | sample | Audit retention by plan + count of audit_logs for the workspace |
| compliance-020 | Requests | Section copy and Log a request | Explains the clock; button opens the log dialog | real (client only) | nothing |
| compliance-021 | Requests | Request row | Who, status tag (Ready to run / Paused by legal hold / Finding data / Deleted), quoted ask, source line (e.g. "Former Mobile member · by email to privacy@kirana.example"), what was found | sample | `deletion_requests` table (who, ask, source, received_on, days, status, hold_id, found, done_on, receipt) |
| compliance-022 | Requests | Deadline clock | Track from "got it Dec 2" to "due Jan 1" with elapsed fill (red when 7 days or less), today marker, flag at the deadline; labels "N days left", "Clock stopped · N days left when the hold lifts", "Done Dec 8, N days early" | real (client only) | Dates from the request record |
| compliance-023 | Requests | Hold (from a row) | Opens the hold dialog pre-filled with that person (for "A shopper", the repository data-pipelines) | real (client only) | nothing |
| compliance-024 | Requests | Run deletion | Dialog "Delete X's data?" listing what will go with counts (profile, 134 transcripts, 41 comments, API token), the GitHub note, and "Type delete to confirm" enabling "Delete for good" | sample | GET /admin/compliance/requests/{id}/scope (real counts found for that person) |
| compliance-025 | Requests | Delete for good | Spinner "Deleting", then "Deleted from Kirana Labs on Dec 25 at 10:41. Backups roll off by Jan 24. Receipt del_7c41a9e2"; button becomes Close; "The receipt is in the deletion log report"; row turns Deleted | simulated | POST /admin/compliance/requests/{id}/run → deletion job across users/messages/run_events/memories/uploads/tokens + backup roll-off schedule + receipt id + audit event |
| compliance-026 | Requests | Review matches | For "Finding data": marks the two transcript mentions checked, scope becomes "Mentions in task transcripts 2 · Copies in exports 0" with a redaction note, status Ready to run; toast "Both matches checked. Ready to run." | simulated | GET /admin/compliance/requests/{id}/matches + POST …/review (redact only the matched text) |
| compliance-027 | Requests | Deletion receipt | Downloads deletion-receipt-bruno-costa.csv (receipt, person, requested, deleted, backups clear by) | sample | GET /admin/compliance/requests/{id}/receipt.csv |
| compliance-028 | Requests | Lift the hold (from a row) | Lifts the hold that pauses it | simulated | DELETE /admin/compliance/holds/{id} |
| compliance-029 | Requests | Empty | "No deletion requests. When someone asks Kirana Labs to delete their data, log it here…" | real (client only) | nothing |
| compliance-030 | Log request | Fields | Whose data (required: "Say whose data this is."), What they asked (default "Erase my personal data"), Received (Today / Yesterday / Dec 22), Deadline (30 / 45 / 14 days, "Your lawyer knows which applies.") | real (client only) | nothing |
| compliance-031 | Log request | Start the clock | Adds the request as "Finding data · searching transcripts, comments and audit events…", toast "Clock started for X. Due D." | simulated | POST /admin/compliance/requests + audit event |
| compliance-032 | Log request | Search finishes | After 1.8 s: "found their profile and 88 transcripts" for a member, otherwise "nothing found yet; check with support" | simulated | Background search job over the workspace's data for the name/email, updating `found` |
| compliance-033 | Holds | Hold rows | Snowflake mark, person or repository (code style) with a Person/Repository tag, matter, "Placed by X on D · review D / no review date · keeping …" | sample | `legal_holds` table (kind, subject, matter, by, on, review_on) + counts of what it keeps |
| compliance-034 | Holds | Lift | Lifts the hold; a paused request's clock runs again with the paused days added; toast "Hold lifted. X's clock runs again, with the paused days added back." or "Hold lifted on X. Normal retention applies again." with Undo | simulated | DELETE /admin/compliance/holds/{id} (shift the request's dates) + audit; undo = re-create |
| compliance-035 | Holds | Empty | "No legal holds. Retention and deletion run on their normal schedule." | real (client only) | nothing |
| compliance-036 | Holds | Holds actually hold | "Nothing under a hold is deleted, by retention or by request, until you lift it." | missing | Retention job and deletion job skip anything covered by a hold |
| compliance-037 | Hold dialog | Kind | A person / A repository; label and hint change ("Covers everything they started, wrote or changed, even after they leave." / "Covers every task, transcript and audit event in this repository.") | real (client only) | nothing |
| compliance-038 | Hold dialog | Who | People list (including former members like Gabriel Silva) or the 6 repositories | sample | GET /admin/members (including former) and repos |
| compliance-039 | Hold dialog | Matter | Required: "Name the matter, so whoever lifts it knows why it's there."; hint "Keep details out; a name or number is enough." | real (client only) | nothing |
| compliance-040 | Hold dialog | Review on | Mar 31, 2027 / Jun 30, 2027 / No date, until lifted; "We remind you to check it. It never lifts on its own." | simulated | Stored on the hold + reminder job (email/inbox on the review date) |
| compliance-041 | Hold dialog | Clash warning | "X is already under a hold (matter)." disables Place hold; or "X has an open deletion request with N days left. This hold stops its clock." | real (client only) | Same check server-side |
| compliance-042 | Hold dialog | The person isn't told | Footnote | real | nothing (no notification sent) |
| compliance-043 | Hold dialog | Place hold | Adds the hold at the top; if it covers an open request, the request scrolls into view and freezes with an ice flash, toast "Clock stopped for X. N days will be left when the hold lifts."; otherwise toast "Hold placed on X. Nothing it covers will be deleted until you lift it." | simulated | POST /admin/compliance/holds (stops covered requests' clocks) + audit event |
| compliance-044 | Lifetimes | Timeline | Axis Today · 30d · 90d · 180d · 1 year; rows: transcripts and logs 90 days (Security 30, link to Policies), sandboxes gone when the task ends, audit log 1 year, exports 7 days, repository secrets until removed (link to environments), diffs in GitHub, invoices as long as tax law asks (link to billing); a ring and "· held items kept" when any hold exists | sample | Retention values from GET /admin/policies and plan; hold count |
| compliance-045 | Export | What to export | The whole workspace / One person (shows a person picker, defaults to Gabriel Silva, with its hint) | sample | People from GET /admin/members |
| compliance-046 | Export | Include | Checkboxes with sizes: tasks and transcripts 1.6 GB, audit log 84 MB, members/groups/roles 1 MB, policies <1 MB, usage and invoices 3 MB, automations <1 MB | sample | GET /admin/compliance/export/estimate (real sizes) |
| compliance-047 | Export | Format | JSON and CSV / CSV only | real (client only) | Passed to the export job |
| compliance-048 | Export | Estimate | "About 1.8 GB · usually ready in a few minutes" / person "About 40 MB · usually ready in a minute" | sample | Same estimate endpoint |
| compliance-049 | Export | Nothing picked | Toast "Pick at least one thing to include." | real (client only) | nothing |
| compliance-050 | Export | Build the export | Steps tick one by one: gathering tasks and transcripts, taking out secret values, packing the files, sealing a one-time link | simulated | POST /admin/compliance/exports → background job (secrets replaced by names) with progress via GET /admin/compliance/exports/{id} |
| compliance-051 | Export | Ready | "kirana-labs-export-2026-12-25.zip · 1.7 GB · link works once, until tomorrow 10:41" with Download | simulated | Object storage (S3) + single-use signed link valid 24 h; export file kept 7 days |
| compliance-052 | Export | Download | Button turns "Link used", toast "In a real workspace the download starts here. The link is now spent." | simulated | GET /exports/{token} (single use) + audit event |
| compliance-053 | Export | Build another | Puts the form back | real (client only) | nothing |
| compliance-054 | Export | Footer | "Secrets are never exported, only their names. The link works once, for 24 hours." | real | Enforced by the export job |
| compliance-055 | Reports | Access review CSV | Downloads access-review-kirana-labs-2026-12-25.csv (name, email, role, groups, signs in with, status) for 48 people | sample | GET /admin/compliance/reports/access-review.csv |
| compliance-056 | Reports | Audit summary CSV | Monthly counts of sign-ins, role changes, policy changes, keys and tokens (Oct–Dec) | sample | GET /admin/compliance/reports/audit-summary.csv (aggregate audit_logs) |
| compliance-057 | Reports | Data inventory CSV | What is kept, for how long, notes | sample | GET /admin/compliance/reports/data-inventory.csv |
| compliance-058 | Reports | Deletion and hold log CSV | Every request and hold with date and status | sample | GET /admin/compliance/reports/deletion-log.csv |
| compliance-059 | Reports | After download | Toast "Built from live data just now and saved to your computer." | real (client only) | nothing |
| compliance-060 | Honest | Where we stand | What we don't have yet (no SOC 2, no ISO 27001, reports aren't an auditor's opinion) and what you can hand a reviewer (links to security, DPA, support) | real | nothing |
| compliance-061 | Data | Sample requests and holds | 4 requests (Gabriel Silva ready, Ethan Park held, a shopper finding, Bruno Costa done), 2 holds (billing-api, Ethan Park) | sample | Endpoints above |
| compliance-062 | States | Filled | 0.6 s loading pass, then the sample data | sample | Real data |
| compliance-063 | States | Loading | Skeleton strip and blocks | simulated | Driven by the real query state |
| compliance-064 | States | Nothing open | No requests, no holds; strip shows 0 and "Nothing due" / "None in force" | simulated | Driven by real data |
| compliance-065 | States | Error | "We couldn't load compliance data. Holds stay in force and no deletion runs while this page is down." with Try again (spinner "Loading") | simulated | Real fetch error + refetch |
| compliance-066 | Layout | Ice theme, phones, dark mode, reduced motion | Frosted page style; short labels on phones and centred active tab; dark theme; no smooth scroll or flash delay with reduced motion | real (client only) | nothing |

## Server work this page needs
- `deletion_requests` table and GET/POST /admin/compliance/requests, GET …/{id}/scope, GET …/{id}/matches, POST …/{id}/review, POST …/{id}/run, GET …/{id}/receipt.csv
- Data search job (find a person's data across users, messages, run_events, memories, uploads, comments, exports)
- Deletion job across all tables and uploads, backup roll-off schedule, receipts
- `legal_holds` table; GET/POST/DELETE /admin/compliance/holds; holds stop request clocks; retention and deletion jobs skip held data; review-date reminder job
- Export job: POST /admin/compliance/exports, GET …/{id}, estimate endpoint, S3 storage, single-use 24 h link (GET /exports/{token}), secrets replaced by names, 7-day cleanup
- Report CSVs: access review, audit summary, data inventory, deletion and hold log
- Audit count/retention; retention values from policies
- Audit events for every request, hold, deletion and export
- Shared: workspace model (incl. former members), role guard, GET /admin/members

## Counts
real: 5 · real (client only): 19 · sample: 25 · simulated: 15 · missing: 2 · differs: 0 · total: 66
