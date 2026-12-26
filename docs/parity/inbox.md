# Inbox (inbox.html → /inbox)

Everything in the team workspace that waits on you, in one keyboard-first list: agents paused on a question, pull requests ready for your review, approvals only an owner or admin can give (network access, a repository for a group, a company model gateway) and alerts (a group's budget). The open item shows its context and its answers as numbered buttons; answering turns it into a "done" row with Undo, the agent goes back to work, its head lifts out of the waiting strip and the next item opens. The special moment is reaching zero: a sun rises over "All caught up" with how many you answered, how many agents went back to work and how much of your time it took.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| inbox-001 | Sidebar | Shared team sidebar | Workspace switcher and menu, New task, Search, team nav, the user's task list, me row | differs (see org-001 … org-024, listed once there) | see org.md |
| inbox-002 | Sidebar | Inbox marked current | "Inbox" nav item highlighted with aria-current=page | real (client only) | nothing |
| inbox-003 | Sidebar | Inbox badge follows the list | Badge shows how many items are still open, bumps (scales up) on every change and disappears at zero | differs (badge is a constant 3 and never changes) | badge from GET /workspaces/{ws}/inbox/count, updated by the page and by the live channel |
| inbox-004 | Top bar · phone | Menu button | Opens the sidebar drawer on ≤820 px | real (client only) | nothing |
| inbox-005 | Top bar | Title and subtitle | "Inbox"; "8 waiting on you · Kirana Labs", or "All caught up · Kirana Labs"; "Everything waiting on you in Kirana Labs" while loading | sample | open count from the inbox list; workspace name from GET /workspaces/{ws} |
| inbox-006 | Top bar | "? Shortcuts" button | Opens the keyboard shortcuts dialog; hidden on phones | real (client only) | nothing |
| inbox-007 | Top bar | "Preview a state" menu (⋯) | Waiting items, Loading, All caught up, Answer fails to send, Inbox can't load; opens a state from the URL | real (client only) | nothing (design-review tool) |
| inbox-008 | Tabs | All, Agents, Reviews, Approvals, Alerts, Done | Tab list with a count on each (Done counts answered items; zero shows no number); switching keeps the focused item if it's still visible | real (client only, over sample) | counts from the inbox list (kind field) |
| inbox-009 | Waiting strip | Queue of heads | Up to 6 round heads for the open items: agent badges with a slowly spinning dashed ring ("is paused"), people's avatars, system icons; "+N" for the rest | sample | inbox list: kind, agent role or requesting person |
| inbox-010 | Waiting strip | Headline and line | "8 things are waiting on you"; "2 agents are paused until you answer. The longest has waited 9 minutes. Everything else keeps running." or "No agent is waiting on you. What's left are reviews, approvals and alerts."; hidden at zero | sample | paused-since time per agent question (pending_confirmations.created_at) |
| inbox-011 | Waiting strip | Head lifts out | On an answer the item's head floats up and fades, then the strip redraws (0.32 s) | real (client only) | nothing |
| inbox-012 | List | Section headers in All | "Agents waiting on your answer", "Ready for you to review", "Approvals", "Alerts", each with a count; counts update after an answer and a section hides at zero | real (client only, over sample) | nothing beyond inbox-008 |
| inbox-013 | Item | Lead | Agent badge (P/C/T/R colours), the person's avatar, or a system icon (pull request, globe, clock in a warning tint) | sample | item kind + actor from the inbox list |
| inbox-014 | Item | Kicker line | Unread dot, "Coder asked" / who, "· task title · repository", time ago; repository hidden on phones | sample | inbox_items.read_at, task title/repo, created_at |
| inbox-015 | Item | Text | The question or request in full | sample | inbox_items.body (agent question text, review note, request reason) |
| inbox-016 | Item | Peek tag when closed | "Paused 2m" (agents), "Owners and admins" (approvals), "82%" (alerts), "Tests passed" (reviews); hidden on the open item | sample | per kind: paused minutes, required role, budget %, checks |
| inbox-017 | Item | Focus and open | Click on a closed item opens it (shows context and actions, gradient bar on the left, shadow); clicks on links/buttons inside work directly | real (client only) | nothing |
| inbox-018 | Item | Mark as read | Unread dot shown on new items | sample (never cleared) | POST /workspaces/{ws}/inbox/{id}/read when opened; read_at column |
| inbox-019 | Item · agent | "Add UPI payments at checkout" (Coder) | Code excerpt of src/order/Success.tsx with the unknown value highlighted; facts "212 tests passing", "9 files, +412 −88 so far", "The rest of the task keeps going while it waits" | sample | question context attached by the agent (file + lines) and live task facts (tests, diffstat) |
| inbox-020 | Item · agent | Answers "Hide the row" / "Show "Not available"" | Buttons 1 and 2 (first is primary); pick resolves with "You answered: Hide the row for older orders" and "Coder is back at work" | simulated | POST /workspaces/{ws}/inbox/{id}/answer {option} → answers the pending confirmation (POST /agent/conversations/{id}/confirm exists for the user's own task) and resumes the run |
| inbox-021 | Item · agent | "Upgrade to React 19" (Tester) | Removed-wrapper diff excerpt; facts "Screenshots match before and after", "ProductCard · CartRow · PayButton" | sample | question context attached by the agent (diff excerpt) and screenshot comparison result |
| inbox-022 | Item · agent | Answers "Update the snapshots" / "Leave for me" | Resolves with "You answered: Update the 3 snapshots" (or "Leave the 3 snapshots for you to check") and "Tester is back at work" | simulated | as inbox-020 |
| inbox-023 | Item · agent | Reply in your own words | "Reply R" opens a box with "Tell the Coder what to do" / "Tell the Tester what to do"; Send resolves with "You replied: "…""; empty send turns the box red with "Write a short answer first"; Enter sends, Escape or Cancel closes | simulated | POST /workspaces/{ws}/inbox/{id}/answer {text} → appended to the task as a user message (POST /agent/conversations/{id}/messages exists) and the run resumes |
| inbox-024 | Item · review | "Hindi language menu" ready for review | System PR icon, "Ready for review"; facts "212 tests passed", "Reviewer approved, 1 note", "No conflicts with main", "+186 −12 · 7 files" | sample | task checks, Reviewer outcome, mergeability from GitHub, diffstat |
| inbox-025 | Item · review | "Review changes" | Opens the review page | sample (opens the sample review) | link to /review/{taskId} |
| inbox-026 | Item · review | "Open pull request" (primary) | Resolves with "Opened pull request #248 on kirana-app" | simulated | POST /workspaces/{ws}/tasks/{id}/pull-request → GitHub App creates the PR from work_branch (the agent's publish step exists today for the user's own task); returns PR number |
| inbox-027 | Item · review | "Invoice GST rounding" review request from Meera | Meera's avatar, "Meera Iyer asked you to review", her note, facts "96 tests passed", "Reviewer approved", "Pull request #247 · +41 −9" | sample | review requests: GitHub requested_reviewers webhook or in-app POST /tasks/{id}/review-requests → inbox item for the reviewer |
| inbox-028 | Item · review | "Review" | Opens the review page | sample | link to /review/{taskId} |
| inbox-029 | Item · review | "Pass to someone" | Shows a select (Chen Wei, Sara Lindqvist, Aiko Tanaka, Tomás Okafor) with Pass and Cancel; Pass resolves with "Passed to Chen Wei. It's in their inbox now" | simulated | POST /workspaces/{ws}/inbox/{id}/pass {user_id} → moves the review request (and GitHub requested reviewer) to that member; member list from GET /workspaces/{ws}/members |
| inbox-030 | Item · approval | Network access for "Add a tokens page" | Globe icon; grant table: Domain "fonts.googleapis.com, fonts.gstatic.com · 443", For "This task only. The sandbox closes when it finishes", Asked by "Tester, on behalf of Chen Wei", Policy "New domains need an owner or admin" | sample | network request from the sandbox (agent asks for a domain) stored as an approval: `approvals` (kind 'network', task_id, domains, ports, requested_by) |
| inbox-031 | Item · approval | "Allow for this task" (primary) | Resolves with "Allowed fonts.googleapis.com for this task" | simulated | POST /workspaces/{ws}/approvals/{id}/approve → per-task egress allowlist applied to the sandbox (sandbox has no internet today) and the Tester resumes; audit_logs row |
| inbox-032 | Item · approval | "Decline" with a reason | Opens the reason box "Add a reason (optional)" with a Decline button; resolves with "Declined. Chen and the Tester got your reason" (adds "(no reason given)" when empty) | simulated | POST /workspaces/{ws}/approvals/{id}/decline {reason} → reason posted to the task and to the requester's inbox |
| inbox-033 | Item · approval | Repository request from Rohan | Rohan's avatar, request text with his reason in quotes; grant table with a "Who gets access" select (Storefront group · 9 members / Rohan Das only), "Agents can: Read and change code in a private sandbox", "Still needs a person: Opening and merging pull requests" | sample | `approvals` (kind 'repo_access', repo, group_id or user_id, reason); group member count from groups |
| inbox-034 | Item · approval | "Approve" repository | Resolves with "Approved. Storefront can start tasks in ride-share-server" (uses the select's choice) | simulated | POST /workspaces/{ws}/approvals/{id}/approve {grant: group or user} → `repo_access` row (repo × group/user); audit_logs |
| inbox-035 | Item · approval | "Decline" repository | Reason box; "Declined. Rohan got your reason" | simulated | as inbox-032 |
| inbox-036 | Item · approval | "Open policies" | Opens the policies page | real (link to /admin/policies) | nothing |
| inbox-037 | Item · approval | Provider request from Priya | Endpoint "https://llm-gateway.kirana.example", Used by "Payments group · 7 members, 2 repositories", Checked "Reachable, answers in 410 ms, key stored in the vault" | sample | `approvals` (kind 'provider', base_url, group_id); a reachability check job that calls the endpoint and records latency; key stored in a secrets vault (provider_profiles exist per user, not per workspace) |
| inbox-038 | Item · approval | "Approve" / "Decline" provider | "Approved. Payments now runs on the company gateway" / "Declined. Priya got your reason" | simulated | POST approve → workspace provider profile scoped to the group (workspace_providers table); decline as inbox-032 |
| inbox-039 | Item · approval | "Open providers" | Opens provider settings | real (link to settings) | nothing |
| inbox-040 | Item · alert | Budget alert for Mobile | Clock icon in warning tint; "Mobile has used 1,640 of its 2,000 hours with 9 days left. At this pace it runs out on December 28, three days before the reset."; meter at 82% with an "even pace today" marker at 71%; "1,640 used · even pace would be 1,420 today", "Resets January 1" | sample | per-group hours metering (sum of run time per group per month) + group budgets; a daily job that projects run-out and creates the alert at 80% |
| inbox-041 | Item · alert | "Raise to 2,400 hours" | Resolves with "Mobile's budget is now 2,400 hours. About $100 more this month" | simulated | PATCH /workspaces/{ws}/groups/{id}/budget {hours}; price per extra hour from billing; owner/admin only; audit_logs |
| inbox-042 | Item · alert | "Keep 2,000" | Resolves with "Kept at 2,000 hours. You'll hear again at 100%" | simulated | POST /workspaces/{ws}/inbox/{id}/dismiss; the job alerts again at 100% |
| inbox-043 | Item · alert | "Open billing" | Opens billing | real (link to /admin/billing) | nothing |
| inbox-044 | Item | "Open task" / "Open pull request" (O) | Opens the item's task or PR | sample (opens /chat or the sample review) | link to /chat/{conversationId} or /review/{taskId} |
| inbox-045 | Item | "Snooze" (S) | Resolves with "Snoozed until tomorrow, 9:00" | simulated | POST /workspaces/{ws}/inbox/{id}/snooze {until: next 9:00 in the user's time zone}; snoozed_until column; job that reopens it then |
| inbox-046 | Item | Keyboard hints on buttons | Each answer shows its number (1, 2), plus R, S, O hints; hidden on phones | real (client only) | nothing |
| inbox-047 | Resolve | Done row | The item becomes a row: tick, what you said, "Coder is back at work" (agent badge) for agent items, Undo; it fades out after 5.2 s (2.5 s with reduced motion) | real (client only) | nothing beyond the answer call |
| inbox-048 | Resolve | Next item opens | Focus moves to the next visible item (or the previous one at the end) and scrolls it into view | real (client only) | nothing |
| inbox-049 | Resolve | Fails to send | "Answer fails to send" preview: the next answer shows a red line in the item "Couldn't send. The task's sandbox is restarting. Your answer is kept. Try again in a moment." and the item stays open; a toast explains how to see it | simulated | real error from the answer call (e.g. 409 sandbox restarting) shown the same way; answer kept in the form |
| inbox-050 | Undo | Undo on the done row | Brings the item back in its place, opens it, toast "Brought back. Nothing was sent." | simulated | answers must not be final until the undo window closes: either hold the call client-side for ~5 s or POST /inbox/{id}/undo that cancels a queued answer before the agent reads it |
| inbox-051 | Undo | Z undoes the last answer | Keyboard Z undoes the most recent answer | real (client only) | as inbox-050 |
| inbox-052 | Done tab | "Answered today" | List of answered items (newest first): what you said, task · time, Undo | real (client only, this visit only) | GET /workspaces/{ws}/inbox?state=done&since=today (answered_with, answered_at) |
| inbox-053 | Done tab | Empty | "Nothing answered yet" with "What you answer here shows up in this list, with the choice you made. You can undo from here." | real (client only) | nothing |
| inbox-054 | Tab empty | "Nothing here" | "No approvals waiting on you right now." with "Show everything" | real (client only) | nothing |
| inbox-055 | Caught up | Sunrise | Half-sun rises over a horizon line; "All caught up"; "Nothing else is waiting on you. The agents will bring the next thing here." | real (client only) | nothing |
| inbox-056 | Caught up | Three numbers | "N answered just now", "N agents back at work", "Xm Ys of your time" (time since the page opened) | real (client only, from this visit) | nothing (optionally a daily total from the server) |
| inbox-057 | Caught up | Empty inbox version | "Nothing is waiting on you. When an agent has a question, a teammate asks for a review or someone needs an approval, it lands here." with sample numbers 6 / 3 / 4m 10s answered today | sample | answered-today count, agents resumed and time spent from GET /workspaces/{ws}/inbox/stats?since=today |
| inbox-058 | Caught up | "Open the board" / "Start a task" | Links | real (links to /board and /chat) | nothing |
| inbox-059 | State · loading | Skeleton | Waiting strip skeleton and five row skeletons for 1.6 s on first load | real (client only) | shown while GET /workspaces/{ws}/inbox loads |
| inbox-060 | State · error | "Your inbox didn't load" | Statebox with a red icon: "We couldn't reach Kirana Labs just now. Agents keep working, and nothing waiting on you is lost."; tabs show zero; strip hidden | simulated (preview only) | shown when the inbox request fails |
| inbox-061 | State · error | "Try again" | Shows "Trying…", after 0.9 s the list is back | simulated | refetch GET /workspaces/{ws}/inbox |
| inbox-062 | Keyboard | J / K and arrows | Next and previous item (ignored while typing, with modifiers, or with the dialog open) | real (client only) | nothing |
| inbox-063 | Keyboard | 1 / 2 | Pick the first or second answer of the open item | real (client only) | nothing beyond the answer calls |
| inbox-064 | Keyboard | R | Reply in your own words (agent items only) | real (client only) | nothing |
| inbox-065 | Keyboard | O | Open the task or pull request | real (client only) | nothing |
| inbox-066 | Keyboard | S | Snooze the open item | real (client only) | inbox-045 |
| inbox-067 | Keyboard | ? | Opens the shortcuts dialog | real (client only) | nothing |
| inbox-068 | Keyboard | Enter / Escape in a box | Enter sends the reply; Escape cancels the reply or pass box | real (client only) | nothing |
| inbox-069 | Shortcuts dialog | List | J K next/previous, 1 2 pick an answer, R reply, O open, S "Snooze until tomorrow, 9:00", Z undo, ⌘K search everything; close button | real (client only) | nothing |
| inbox-070 | Phone | Layout | Lead shrinks to 28 px, action buttons stretch, key hints and the spacer hide, the waiting strip stacks, repository hidden in the kicker, Shortcuts button hidden | real (client only) | nothing |
| inbox-071 | Live | New items arrive | Items the agents or teammates create while the page is open appear in the list | missing (no live updates; list is fixed) | live channel GET /workspaces/{ws}/events pushes inbox.created / inbox.resolved; badge and tabs update |
| inbox-072 | Theme | Dark mode | All tints, tags and the sun have dark values | real (client only) | nothing |
| inbox-073 | Toasts | Toast | Bottom-centre toast for undo and preview hints | real (client only) | nothing |
| inbox-074 | Data | Eight sample items | Two agent questions, two reviews, three approvals, one alert, for Akashdeep in Kirana Labs | sample (inbox.data.ts) | GET /workspaces/{ws}/inbox: id, kind, actor, task, body, context, options, created_at, read_at, required_role |
| inbox-075 | Data | Who sees approvals | Approvals show only to owners and admins ("Owners and admins" tag) | missing (no roles on the server) | role check from workspace_members.role when building the inbox and on every approve/decline |

## Server work this page needs
- `inbox_items` table (workspace_id, user_id, kind agent/review/approval/alert/mention, ref ids, body, context jsonb, options, state open/done/snoozed, answered_with, answered_at, read_at, snoozed_until)
- GET /workspaces/{ws}/inbox (+ ?state=done&since=today, /count, /stats); POST /inbox/{id}/read, /answer, /pass, /snooze, /dismiss, /undo
- Agent questions → inbox items; answers resume the run (pending_confirmations + /confirm exist for a user's own task; needs workspace-wide version)
- Undo window: answers queued for ~5 s before they reach the agent
- `approvals` table (network, repo_access, provider) with approve/decline endpoints, owner/admin only, audit_logs rows
- Per-task sandbox egress allowlist (sandbox has no network today)
- `repo_access` (repo × group/user) and workspace/group provider profiles; provider reachability check job; secrets vault for keys
- Review requests (GitHub requested reviewers webhook or in-app) and "Open pull request" via the GitHub App
- Per-group hours metering, group budgets, daily projection job that raises budget alerts; PATCH group budget
- Snooze job that reopens items at the chosen time
- Live channel events inbox.created / inbox.resolved; sidebar badge count endpoint
- `workspaces`, `workspace_members` (role) for scoping and permissions

## Counts
real: 4 · real (client only): 29 · sample: 21 · simulated: 17 · missing: 2 · differs: 2 · total: 75
