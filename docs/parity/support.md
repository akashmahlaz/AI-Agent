# Support (support.html → /admin/support)

The admin page for getting help from a person: open a ticket by severity, see who will answer and by when, and point at the task or repository that went wrong so it travels with the ticket; then follow the conversation with support. The special moment is the case file that assembles itself: pick the running task that's stuck and its task id, repo and branch, sandbox, agent timeline and the last 40 lines of output appear one by one, with secrets sealed, each one tickable, while the promise above names the engineer and the reply time for the chosen severity (on-call on a holiday, the named engineer's next business day otherwise).

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| support-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| support-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| support-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | real | nothing (shared sidebar: POST /workspaces/{id}/switch, then the page reads the new workspace) |
| support-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| support-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| support-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| support-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| support-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| support-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| support-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| support-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Support" | real | nothing (admin shell: the workspace name from GET /workspaces) |
| support-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | real | nothing (admin shell: member count from the workspace) |
| support-013 | Shell | Owners and admins only | The console is for owners and admins | real | nothing (the admin shell sends anyone else to /chat; the admin endpoints answer 403) |
| support-014 | Top bar | Status | "All systems normal" with a green dot (short "Status" on phones), linking to the status page | sample | GET /status (current overall state from the status page source) |
| support-015 | Header | Title and intro | "A person, with the whole story" and what comes with a ticket | real | nothing |
| support-016 | Ticket | Severity | Sev 1 "Agents down for everyone, or data exposed", Sev 2 (default) "Broken for a team…", Sev 3 "…there's a workaround", Sev 4 "A question or a request" | real (client only) | nothing |
| support-017 | Ticket | Reply promise | Avatar (TA or LH), "Tunde will reply by 14:40 today" (Sev 1 "by 11:40 today", Sev 3 "Lena will reply by Monday, 10:40", Sev 4 "…by Tuesday, 10:40"), the reason line and "≤ 4h · business hours"; animates on change | real | nothing (GET /workspaces/{id}/support promises: on call for Sev 1-2, the assigned engineer otherwise, due time from business hours) |
| support-018 | Ticket | What's affected | Running tasks ("Retry the failed GST migration · billing-api · running 18 min", UPI checkout, flaky login test, React 19), "A repository, not one task", "Nothing specific" | real | nothing (the workspace's running and recent tasks) |
| support-019 | Ticket | Repository picker | Shown for "A repository"; the six repositories | real | nothing (the workspace's connected repositories) |
| support-020 | Case file | Assembles itself | Items appear one by one 140 ms apart: Task (id, started by), repo (branch, base commit), Sandbox (id, network, minutes), Agent timeline (P C T R, who is stuck), Last 40 lines of output (file, secrets sealed) | real | nothing (GET …/support/case-file?task=: task, repository, sandbox, agent timeline, last 40 output lines) |
| support-021 | Case file | Repository case file | Default branch and tasks this week, environment (setup commands, allowlist, base image), recent tasks, policy for this repository | real | nothing (GET …/support/case-file?repo=) |
| support-022 | Case file | Nothing attached | "Fine for questions. If something broke, picking the task saves a round of back-and-forth." | real (client only) | nothing |
| support-023 | Case file | Secrets sealed tag | "2 secrets sealed" counted from the log, or "Secrets never included" | real | nothing (keys and tokens sealed on the server before the case file is shown or kept) |
| support-024 | Case file | Tick items | Each item can be unticked to leave it out (shown faded) | real (client only) | Only ticked items are sent |
| support-025 | Case file | Preview log | "Preview" shows the log with errors highlighted and sealed values; "Hide" closes it | real | nothing |
| support-026 | Ticket | In one line | Placeholder follows the pick ("The Coder agent has been installing for 18 minutes", "Something is off in billing-api", "What went wrong with "…""); required: "Say what's wrong in a few words."; clears while typing | real (client only) | nothing |
| support-027 | Ticket | Details | "What you expected, and what happened" textarea | real (client only) | nothing |
| support-028 | Ticket | Copies note | "Copies go to you and the Payments lead, Meera Iyer." | real | nothing (copies go to the opener and the task's group lead) |
| support-029 | Ticket | Send to support | Spinner "Sending", then ticket T-2042 at the top of Open with the first message ("case-file · N items") and "Sev 2 · Tunde replies by 14:40 today"; the thread opens and scrolls into view; toast "T-2042 sent. Tunde has it, with the case file."; form clears | real | nothing (POST …/support/tickets with the lines kept; email to support and copies) |
| support-030 | Tickets | Summary | "2 open · 3 closed" | real | nothing |
| support-031 | Tickets | Open / Closed tabs | Counts on each; switching selects the first ticket in that tab | real (client only) | nothing |
| support-032 | Tickets | Ticket rows | Sev badge, title, id · first name · status ("Waiting on us", "Waiting on you" highlighted, "Solved") | real | nothing (support_tickets) |
| support-033 | Tickets | Pick a ticket | Opens its thread; on narrow screens scrolls to the thread | real | nothing (GET …/support/tickets/{id}) |
| support-034 | Tickets | Empty tab | "Nothing open." / "No closed tickets yet." | real (client only) | nothing |
| support-035 | Thread | Header | Title, "Sev N", id, "opened by X 2h ago", repo; Mark solved or Reopen | real | nothing |
| support-036 | Thread | Messages | Customer avatar or support avatar with "Support" tag, time, body with code, attachment chip ("case-file · ta_31e0b · 4 items"); system lines ("Sev 2 · first reply target 12:36", "Marked solved by Wei Chen") | real | nothing (support_messages) |
| support-037 | Thread | Reply | "Reply to Tunde" / "Reply to Lena"; empty reply is marked; Reply appends the message, status becomes "Waiting on us", scrolls to it; "Replies go to the thread and by email." | real | nothing (POST …/tickets/{id}/messages + email to support) |
| support-038 | Thread | Mark solved | Moves to Closed, system line "Marked solved by Akashdeep", toast "T-2041 marked solved. Reopen it any time in the next 30 days." | real | nothing (POST …/tickets/{id}/solve) |
| support-039 | Thread | Reopen | Moves back to Open "Waiting on us", system line "Reopened by Akashdeep" | real | nothing (POST …/tickets/{id}/reopen within 30 days) |
| support-040 | Thread | No tickets | "No tickets, which is how it should be. When you open one, the conversation with Lena or whoever is on call lives here…" | real (client only) | nothing |
| support-041 | Support side | Replies from support | Engineers answer in the thread (as in the sample conversations) | real | inbound email replies need Resend inbound set up for the support address (webhook email.received is handled, matched by [T-n] with DKIM/DMARC pass); a staff queue at /support/staff answers in the app for people on SUPPORT_STAFF_EMAILS |
| support-042 | Aside | Your support engineer | Lena Hoffmann, "Knows Kirana Labs since September", hours Mon–Fri 09:00–18:00 IST, "Today: Off for the holiday, back Monday", local time "06:10 in Berlin" | real | nothing (engineer and hours from the server's support settings) |
| support-043 | Aside | On call | "Tunde Adeyemi is on call · Sev 1 and 2, around the clock" with a live dot | real | nothing (SUPPORT_ONCALL_EMAIL; a rota tool is not connected) |
| support-044 | Aside | First reply targets | S1 1 hour any day, S2 4 hours business hours, S3 1 day, S4 2 days; the chosen severity highlighted | sample | Targets by plan from GET /admin/support/promise |
| support-045 | Aside | On-time record | "Targets, not promises. Your last 90 days: 11 of 12 first replies on time." | real | nothing (first replies on time, last 90 days) |
| support-046 | Aside | Status link | "All systems normal · last incident Dec 11" | sample | GET /status (state + last incident) |
| support-047 | Aside | Docs link | "Setup, policies and the API, answered" | real (client only) | nothing |
| support-048 | Data | Sample tickets | T-2041 stuck installing (open), T-2037 old snapshot (waiting on you), T-2029, T-2016, T-1998 (solved) | real | nothing (live workspace; sample stays for the other preview states) |
| support-049 | States | Filled | 0.6 s loading pass, then sample tickets | real | nothing |
| support-050 | States | Loading | Ticket list and thread skeletons; summary "Loading…" | real | nothing (driven by the query state) |
| support-051 | States | No tickets | Empty list and the zero thread | simulated | Driven by real data |
| support-052 | States | Error | "We couldn't load your tickets. Anything you send above still reaches support, and replies still come by email. For a Sev 1, the on-call line is on the status page." with Try again (spinner "Loading"); summary "Couldn't load" | real | nothing (real fetch error + refetch) |
| support-053 | Layout | Phones, dark mode, reduced motion | Aside drops under the form, ticket list over the thread, short Status label, active tab centred; dark theme; case file appears at once with reduced motion | real (client only) | nothing |

## Server work this page needs
- Support system: `support_tickets` (sev, subject, status, workspace, opened by, repo/run, case-file snapshot) and `support_messages`; or an integration with a helpdesk tool (not chosen yet)
- GET/POST /admin/support/tickets, GET /admin/support/tickets/{id}, POST …/{id}/messages, POST …/{id}/solve, POST …/{id}/reopen (30-day window)
- Case file: GET /admin/support/case-file?run= / ?repo= (run, branch, base sha, sandbox, agent steps, last 40 output lines with secrets sealed); snapshot stored with the ticket
- Routing and promise: on-call schedule, assigned engineer with hours/holidays/time zone, first-reply targets by plan; GET /admin/support/promise?sev=, GET /admin/support/contact; on-time record
- Email: copies to sender and group lead, replies by email both ways
- Support staff console (internal) to answer tickets
- GET /status for the status pill and last incident
- Shared: workspace model, role guard, runs and repos for the workspace

## Counts
real: 35 · real (client only): 14 · sample: 3 · simulated: 1 · missing: 0 · differs: 0 · total: 53
