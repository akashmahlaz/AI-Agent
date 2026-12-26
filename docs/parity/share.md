# Shared task (share.html → /share/$id)

A read-only page for one task, shared by link with people in the same workspace who are signed in: what was asked, how the four agents got there, what changed, how it was tested and the pull request, with no sidebar and nothing that can change the task. The person who shared it manages the link from the top bar (expiry, whether the code is shown, copy, turn off). The special moment is the replay: a track with each agent's badge at the moment it acted; it plays by itself, speeding through the gaps and pausing on each step (the request, the plan, the build, the Tester's six break attempts with the one that worked, the fix, the tests, the review, the pull request), and you can scrub, click a badge or step with the arrow keys.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| share-001 | Access | Behind sign-in | Opening the link signed out goes to sign-in and comes back | real (route redirects to /login?next=) | nothing |
| share-002 | Access | Only workspace members | Opens only for signed-in people in the task's workspace; others see the "not in the workspace" page | missing (any signed-in user sees the sample page) | GET /shares/{id} checks the viewer is a member of the share's workspace (workspace_members) and returns 403 with the workspace name otherwise |
| share-003 | Top bar | Brand | Logo mark and product name, links home | real | nothing |
| share-004 | Top bar | Workspace chip | "/ K Kirana Labs"; hidden on phones | sample | workspace name and mark from the share record |
| share-005 | Top bar | Who shared it (viewer) | Avatar + "Shared by Akashdeep · Dec 24 · expires in 6 days"; hidden on phones | sample | share record: created_by (name, avatar), created_at, expires_at |
| share-006 | Top bar | Who shared it (owner) | "You shared this on Dec 24 · expires in 6 days" (bold expiry); updates when the expiry changes | sample | as share-005; owner = created_by is the viewer |
| share-007 | Top bar | "Copy link" | Viewer only; copies the page address without the hash; toast "Link copied. It opens for people in Kirana Labs until it expires."; label hidden on phones | real (client only; copies the current address) | nothing (the address is the share link) |
| share-008 | Top bar | "Open in lovecode" | Opens the task in the app | sample (opens /chat, not the task) | link to /chat/{conversationId} when the viewer has access to the task, else to the board |
| share-009 | Top bar | Theme switch | Toggles dark mode (lc-theme); hidden on phones | real (client only) | nothing |
| share-010 | Top bar | "Preview a state" menu | Viewing a shared link, You shared it, Shared without code, Loading, Link expired, Link turned off, Not in the workspace | real (client only) | nothing (design-review tool) |
| share-011 | Manage link | "Manage link" button | Shown only to the person who shared it; opens a popover | simulated (owner state is a preview) | owner check from the share record |
| share-012 | Manage link | "Who can open it" | "People in Kirana Labs who are signed in" (fixed) | real (content) | nothing |
| share-013 | Manage link | "Expires" select | In 1 day / In 7 days / In 30 days; changing it updates the header and toasts "The link now expires in 30 days" | simulated | PATCH /shares/{id} {expires_in_days}; shares.expires_at |
| share-014 | Manage link | "The diff and test log" checkbox | Unchecking re-renders the page without code and test log (scroll kept), toast "Viewers now see the summary without code"; checking brings them back, toast "The diff and test log are back on the page" | simulated | PATCH /shares/{id} {include_code}; GET /shares/{id} omits diff and log when off |
| share-015 | Manage link | "The summary and pull request" | Checked and disabled (always shown) | real (content) | nothing |
| share-016 | Manage link | "Copy link" | Closes the popover and copies, same toast as share-007 | real (client only) | nothing |
| share-017 | Manage link | "Turn off this link" | Closes the popover, shows the "turned off" page, toast "Link turned off. Anyone who opens it now sees that it was turned off." | simulated | POST /shares/{id}/revoke (revoked_at); audit_logs row |
| share-018 | Manage link | Making a link | (Started from the board, palette and task "Share") a share link exists for the task | missing (no share links on the server) | POST /workspaces/{ws}/tasks/{id}/shares {expires_in_days, include_code} → `shares` table (id, task_id, workspace_id, created_by, created_at, expires_at, include_code, revoked_at) |
| share-019 | Header | "Read only · for people in Kirana Labs" | Eye icon pill | real (content) | workspace name from the share |
| share-020 | Header | Title | "Add UPI payments at checkout" | sample | task title (conversations.title) |
| share-021 | Header | Meta line | "Pull request #251 open" tag, repository, "lc/upi-checkout → main", group, "Worked 13m 52s", the four agents' badges | sample | conversations.repo, work_branch, base branch, group, total run time (runs started_at/completed_at), agents on the task, PR number + state from GitHub |
| share-022 | Header | Stats | "9 files", "+412 −88", "212 tests passed", "6 break attempts", "1 note for a person" | sample | diffstat (GET /agent/conversations/{id}/changes exists), test results, Tester break-attempt count, Reviewer notes left for a person |
| share-023 | Replay | Section title | "How the team got there · Replay the 14 minutes, step by step" | sample (14 minutes is fixed) | total task time |
| share-024 | Replay | Steps | Eight steps with who, a one-line headline, a paragraph and sometimes a terminal block: Request (you), Plan (Planner, plan checklist), Build (Coder), Break it (Tester, 4 cases with one ✗), Fix (Coder), Tests (Tester, "Tests 212 passed"), Review (Reviewer), Pull request (you) | sample | per task a stored step story built from run_events: each agent hand-off with timestamp, agent role, headline and short text, plus key tool output (test results); GET /shares/{id} returns steps[] |
| share-025 | Replay | Play / Pause | Plays from the start (or from where you are; from the end it restarts); icon and aria-label switch | real (client only) | nothing |
| share-026 | Replay | Autoplay | Starts by itself 0.9 s after the page shows (not with reduced motion) | real (client only) | nothing |
| share-027 | Replay | Pacing | Speeds through the gaps (faster when the next step is far), stops on each step for 1.7 s, then goes on; stops at the end | real (client only) | nothing |
| share-028 | Replay | Track | Rail, gradient fill, knob; a badge (P/C/T/R or the person's initial) at each step's time; passed badges lit, current one enlarged | real (client only, over sample steps) | nothing beyond share-024 |
| share-029 | Replay | Scrub | Press and drag on the track to move (pauses playback); pressing a badge jumps to that step | real (client only) | nothing |
| share-030 | Replay | Keyboard | Track is a slider: Right/Left go to the next/previous step, Space plays or pauses; aria-valuenow and aria-valuetext ("Break it, Tester tried six ways to break it, and one worked") | real (client only) | nothing |
| share-031 | Replay | Time readout | "12:09 · 7m 10s": the wall-clock time of the current step and the position in minutes and seconds | sample (clock starts at a fixed 12:02) | real step timestamps |
| share-032 | Replay | Step body | Agent badge, "Tester tried six ways to break it, and one worked · 12:09", paragraph, terminal block with green ✓ and red ✗ lines; changes only when the step changes; announced (aria-live) | real (client only, over sample) | nothing beyond share-024 |
| share-033 | Replay | Step chips | One chip per step under the track; the current one marked; click seeks | real (client only) | nothing |
| share-034 | Summary | "What the agents say" | Three boxes: What changed (3 bullets), How it was tested (2 bullets), Worth a person's eye (warning box, 1 bullet) | sample | summary written by the agents at the end of the task (changed, tested, needs a person) stored on the task |
| share-035 | Changes | Section title | "Changes · 9 files · read only" | sample | diffstat |
| share-036 | Changes | File rows | Six rows: path, +added, −removed; rows with a diff have a chevron and toggle it open (the first is open); rows without one ("+4 more files" etc.) go to the review page | sample | per-file diff (GET /agent/conversations/{id}/changes exists) frozen at share time or read live |
| share-037 | Changes | Diff | Line numbers, + and − lines tinted, unchanged lines | sample | as share-036 |
| share-038 | Changes | Inline agent notes | Reviewer note "Looks right. Saved cards still show first…" and Coder note "Fixed after review…" between lines | sample | Reviewer/Coder review notes anchored to file and line (review notes table from the review page) |
| share-039 | Changes | Footer | "Comments and suggestions are for people working on the task." + "Open the full review in lovecode" | sample (opens /review/sample) | link to /review/{taskId} |
| share-040 | Changes | Shared without code | "Akashdeep shared this without the code. Open the task in lovecode to see the diff, if you have access to kirana-app." | sample (preview) | include_code = false on the share |
| share-041 | Tests | Totals | "212 passed · 0 failed · 36.2s" | sample | latest test run result of the task (from the Tester's run) |
| share-042 | Tests | Bar and list | Bar 198 existing + 14 new; "198 existing tests · Nothing that worked before broke", "14 new tests · Country order, UPI ID checks, the empty-country fallback", "1 break attempt worked, then fixed · India with no shipping country" | sample | test counts split into existing and new, and the break attempts, from the Tester's output |
| share-043 | Tests | "Show test log" / "Hide test log" | Toggles the raw vitest log; only when code is shown | real (client only, sample log) | stored test log (tool output from run_events) |
| share-044 | Pull request | Card | "Add UPI payments at checkout", "#251 · opened by Akashdeep · Dec 24, 12:16"; Status "Open · Not merged yet"; Checks "3 of 3 passing"; Review "Meera Iyer asked to review"; Into "kirana-app · main" | sample | PR from GitHub (number, author, opened_at, state, merged, check runs, requested reviewers, base) |
| share-045 | Pull request | "Open the review" | Opens the review page | sample (opens /review/sample) | link to /review/{taskId} |
| share-046 | Footer | Privacy note | "Only people in Kirana Labs who are signed in can open this page. It doesn't show secrets or the sandbox, and nothing here can change the task. You/Akashdeep can turn the link off at any time. Every view is in the workspace audit log." | real (content) | nothing beyond share-047 |
| share-047 | Footer | Views are audited | Every view is written to the audit log | missing | GET /shares/{id} writes audit_logs (action 'share.viewed', subject share id, viewer) — audit_logs table exists |
| share-048 | Gate · expired | "This link has expired" | Clock icon; "Akashdeep shared "Add UPI payments at checkout" for 7 days, and that time is up. Ask them for a new link, or open the task if you work on kirana-app."; top bar keeps only "Open in" | simulated (preview only) | GET /shares/{id} returns 410 expired with title, sharer and duration |
| share-049 | Gate · expired | "Ask Akashdeep for a new link" | Turns into "Asked. Akashdeep will see it in their inbox" and disables | simulated | POST /shares/{id}/request-new → inbox item for the sharer |
| share-050 | Gate · expired | "Open in lovecode" | Opens the app | real (link to /chat) | link to the task when the viewer has access |
| share-051 | Gate · turned off | "This link was turned off" | "Whoever shared it turned it off, so the page is no longer available. Nothing about the task changed." with "Go to the board" | simulated (preview / after turning off) | GET /shares/{id} returns 410 revoked |
| share-052 | Gate · turned off | "Go to the board" | Opens the board | real (link to /board) | nothing |
| share-053 | Gate · no access | "This page is for Kirana Labs" | Lock icon; "You're signed in as sam@northwind.example, which isn't part of Kirana Labs. Shared tasks only open for people in the workspace."; card "Kirana Labs uses single sign-on. An admin approves new members." | sample (fixed email and SSO line) | viewer's email from the session (GET /auth/me exists); workspace name and whether it uses SSO from the 403 answer |
| share-054 | Gate · no access | "Sign in with another account" | Goes to sign-in | real (link to /login) | sign out first (POST /auth/logout exists) so another account can sign in, then come back with next= |
| share-055 | Gate · no access | "Ask to join Kirana Labs" | Turns into "Request sent to the admins" and disables | simulated | POST /workspaces/{ws}/join-requests → inbox item for owners/admins (approval) |
| share-056 | Gates | Top bar on gates | Who-shared line, Manage and Copy hidden; "Open in" only on the expired page; playback stops | real (client only) | nothing |
| share-057 | State · loading | Skeleton | Pill, title and meta skeletons, replay and summary blocks for 1.4 s, then the page with autoplay | real (client only) | shown while GET /shares/{id} loads |
| share-058 | Layout | Phones | Top bar keeps brand, Manage, Copy (icon only) and Open in; slash, workspace, who and theme hide; sections stack | real (client only) | nothing |
| share-059 | Theme | Dark mode | All tints, diff colours and terminal blocks have dark values | real (client only) | nothing |
| share-060 | Data | The shared task | Title, PR, steps, files, notes, tests and summary for one sample task | sample (share.data.ts) | GET /shares/{id} → { workspace, sharer, created_at, expires_at, include_code, task {title, repo, branch, base, group, agents, worked_ms, stats, steps[], summary, files[], tests, pr} } |

## Server work this page needs
- `shares` table (id, task_id, workspace_id, created_by, created_at, expires_at, include_code, revoked_at)
- POST /workspaces/{ws}/tasks/{id}/shares; GET /shares/{id} (membership check; 403 not-a-member with workspace name and SSO flag; 410 expired / revoked); PATCH /shares/{id} {expires_in_days, include_code}; POST /shares/{id}/revoke; POST /shares/{id}/request-new
- Audit: share.created, share.changed, share.revoked, share.viewed rows in audit_logs (table exists)
- Task step story from run_events per agent (needs real separate agents), with timestamps, headlines, key tool output
- End-of-task agent summary (changed / tested / needs a person), test results split existing/new, break attempts, stored test log
- Review notes anchored to file and line; per-file diff (GET /agent/conversations/{id}/changes exists)
- PR details from GitHub (state, checks, requested reviewers, base)
- POST /workspaces/{ws}/join-requests (inbox approval for admins)
- Workspaces and membership (`workspaces`, `workspace_members`)

## Counts
real: 9 · real (client only): 17 · sample: 23 · simulated: 8 · missing: 3 · differs: 0 · total: 60
