# Product (product.html → /product)

Explains how one task travels from a sentence to a reviewed pull request. The special moment is the journey: six chapters scroll on the left while one sticky app window on the right changes scene with the chapter in the middle of the screen (the sentence types itself, the plan appears, two coders work in lanes, the tester's run fails and is sent back, the reviewer asks for a rename, and you press "Open pull request"). After that: an agent roster with profiles, a sealed workspace whose log shows escapes being blocked, a phone where you answer the tester with a tap, a review window, and setup steps. Everything interactive is a client-side illustration; the server work is in making the page's promises true.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| product-001 | Header | Shared site header | Logo, 6 menu links with current-page mark, Log in, Start building | real | nothing |
| product-002 | Header | Phone menu | Burger toggles a drop-down menu with the 6 links and Log in; aria-expanded follows | real (client only) | nothing |
| product-003 | Page head | Pill "How lovecode works" | Name from the NAME constant | real | nothing |
| product-004 | Page head | Headline and lead copy | "From one sentence to a reviewed pull request" | real | nothing |
| product-005 | Page head | Start building button | To sign-up | real | nothing |
| product-006 | Page head | Open the app button | To the app (built: /chat; a signed-out visitor is sent to log in) | real | nothing |
| product-007 | Page head | Six-step ribbon | You ask → Planner splits → Coders write → Tester breaks → Reviewer reads → You open the PR | real | nothing |
| product-008 | Journey | Section heading | "Follow a real task through the team" | real | nothing |
| product-009 | Journey | Chapter 01 copy | "Write one sentence", 3 bullets incl. "Choose Auto, Fast or Deep" | differs | The app has reasoning effort (none/auto/low/medium/high in RunRequest) but no Auto/Fast/Deep choice by that name. Needs the composer to offer Auto/Fast/Deep mapped to reasoning_effort, and screenshot/log attach (POST /uploads exists) |
| product-010 | Journey | Chapter 02 copy | Planner reads first; "you see the plan before code is written, and you can change it" | real | nothing (the Planner's update_plan shows live; PUT …/plan edits it, POST …/plan/approve approves it, and a plan over the workspace's line limit waits for that approval) |
| product-011 | Journey | Chapter 03 copy | Two or more Coders in parallel in the same workspace | real | nothing (several hand_offs in one step run at the same time on the task's workspace) |
| product-012 | Journey | Chapter 04 copy | Tester runs the suite, writes edge cases, sends failures back with the case | real | nothing (the Tester runs checks with report_checks, hands failures back with hand_back, and records break attempts) |
| product-013 | Journey | Chapter 05 copy | Reviewer reads every line, line comments, asks for fixes before you see it | real | nothing (the Reviewer's add_review_note line notes per file and submit_review verdict) |
| product-014 | Journey | Chapter 06 copy | "Nothing touches your repository until you press the button" | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task) |
| product-015 | Journey | Active chapter | The chapter in the middle 10% of the screen gets "on" (others dimmed) | real (client only) | nothing |
| product-016 | Journey window | Title bar | "Add UPI payments at checkout", "kirana-app · lc/upi-checkout" | real | nothing (illustration) |
| product-017 | Journey window | Clock | Shows 0:00, 0:41, 6:12, 9:30, 12:05, 13:52 per chapter; spinner hides on the last | real (client only) | nothing |
| product-018 | Journey window | Six-step rail | Segments fill up to the current chapter | real (client only) | nothing |
| product-019 | Journey window | Dock | "Ask for a change, @mention an agent…" with chips; hidden on scene 1 | real (client only) | nothing |
| product-020 | Scene 1 | Sentence types itself | Text types 2 characters every 28ms with a caret; full text at once with reduced motion | real (client only) | nothing |
| product-021 | Scene 1 | Composer chips | kirana-app, "+ lc/upi-checkout from main" (new branch), Team · 4, Auto, send | real | nothing (illustration) |
| product-022 | Scene 1 | Branch note | "A new branch is created in the workspace. Your repository is not touched." | differs | Branch creation from main exists (work_branch), but the push happens at publish without a press, see product-014 |
| product-023 | Scene 2 | Plan scene | Your message, "Planner · thought for 6s", read 23 files (2s), plan card with 4 parts and owners | real | nothing (illustration) |
| product-024 | Scene 3 | Coder lanes | Two lanes C1 Checkout UI / C2 Order API, file rows with +/−, progress bars 82% and 64%, spinning "writing validation…" | real | nothing (illustration) |
| product-025 | Scene 4 | Test run | Terminal with 3 passes and 1 failure, "Sent back to Coder 1", fix row, "212 passed · 14 new · 36.2s" | real | nothing (illustration) |
| product-026 | Scene 5 | Review scene | Diff with a reviewer note asking to rename isIN → inIndia, then fixed rows | real | nothing (illustration) |
| product-027 | Scene 6 | Ready card | Summary ticks, "lc/upi-checkout → main +412 −88 · 9 files" | real | nothing (illustration) |
| product-028 | Scene 6 | Open pull request button | Press: button disables, reads "Opened", a line appears "Pull request #128 opened on GitHub, under your name." | real (client only) | nothing (illustration; the real action is product-014) |
| product-029 | Journey | Phone/narrow layout | Under 900px the sticky window hides and each chapter shows its own mini copy of its scene (the PR button works there too) | real (client only) | nothing |
| product-030 | Team | Section heading and lead | "Four roles, each with one job" | real | nothing |
| product-031 | Team | Roster tabs | 4 tabs Planner / Coder / Tester / Reviewer with one-line jobs; click selects | real (client only) | nothing |
| product-032 | Team | Arrow-key tabs | Arrow keys move focus and selection around the roster, wrapping; roving tabindex | real (client only) | nothing |
| product-033 | Team | Profile panel | Big avatar, name, job, Does / Never list, a quote "in the task thread"; background paint changes per agent; fades in | real (client only) | nothing |
| product-034 | Team | Promises in "Never" lines | Coder never merges or pushes to the default branch; Tester never skips tests; Reviewer never approves unread | differs (the default branch is refused for every push and there is no merge tool; "Tester never skips tests" and "Reviewer never approves unread" have no enforcement) | Enforcement for the Tester and Reviewer promises |
| product-035 | Team | Responsive | Roster 2 columns under 900px, 1 under 680px | real (client only) | nothing |
| product-036 | Workspace | Section heading | "Every task gets its own sealed room" | real | nothing |
| product-037 | Workspace | Sandbox box | "Workspace · Add UPI payments", branch / tools / tests (212 tests) | real | nothing (illustration) |
| product-038 | Workspace | Live log | Lines appear every 1.5s, max 4 shown, red "blocked:" lines for network and other workspaces, loops; all at once with reduced motion | real (client only) | nothing |
| product-039 | Workspace | "Cannot reach" list | Struck-through: the internet, your other tasks, your repository directly | differs | Shell runs under bubblewrap --unshare-all (no network), but the agent's own tools (web_search, GitHub API) do reach out. Decide wording or move those tools out of the workspace |
| product-040 | Workspace | Fact: keeps going when you close the laptop | Cloud workspace | real | nothing (runs are server-side) |
| product-041 | Workspace | Fact: survives restarts | "Picks up from the last step instead of starting over" | differs | Server restart marks running runs failed with "press retry" (recovery.rs). Needs resume from run_events |
| product-042 | Workspace | Fact: can't leak | Only way out is the pull request | differs | See product-039 |
| product-043 | Workspace | Fact: thrown away when done | Close or merge deletes the workspace | missing | Needs workspace folder deleted on conversation delete/close and on PR merge (GitHub webhook pull_request closed) |
| product-044 | Phone | Copy and 3 steps | Follow along, answer a question, review on the go | real | nothing (promise depends on the mobile app) |
| product-045 | Phone | Phone screen | Status bar 9:41, task head "Tester is asking", coder bubble, tester question | real | nothing (illustration) |
| product-046 | Phone | Answer buttons | "Show it last" / "Leave it hidden": press disables both, your answer appears as a bubble, after 900ms the Coder replies with a matching line; only last 3 bubbles kept | real (client only) | nothing (illustration). Real version needs agent questions to the user: confirm_action exists (POST /agent/conversations/{id}/confirm) but not free-form questions with choices |
| product-047 | Phone | Reply input | "Reply to the team…" (decorative) | real | nothing |
| product-048 | Review | Section heading | "Read it like a teammate's work" | real | nothing |
| product-049 | Review | Summary panel | Plain-words summary of the change | real | nothing (illustration; real one needs per-run summary) |
| product-050 | Review | Checks list | 212 tests passed, 14 new tests, type check and lint clean, reviewed 1 note resolved | real | nothing (illustration) |
| product-051 | Review | Files list | 3 files with +/− and "+6 more" | real | nothing (illustration) |
| product-052 | Review | Diff card with reviewer note | Lines 40–45 with add/del colours and an inline reviewer note | real | nothing (illustration) |
| product-053 | Review | Gate line | "Still in the workspace. Your repository is unchanged." | differs | Same as product-014 |
| product-054 | Review | Open in the app button | To the app | real | nothing |
| product-055 | Review | Three promises | Ask for changes in words; comment on a line; you hold the merge | real | nothing for asking in words (a new run) and commenting on a line (…/review-comments); people's line comments are handed to the agents' next run once (review_comments.handed_run_id); the merge stays on GitHub, see product-034 |
| product-056 | Review | Responsive | Side panel stacks above under 1060px | real (client only) | nothing |
| product-057 | Setup | Heading | "Five minutes to your first task" | real | nothing |
| product-058 | Setup | Step 1 Install the GitHub App | Chips GitHub / Only select repositories / 3 selected | real | nothing (GitHub App install exists: /integrations/github/connect) |
| product-059 | Setup | Step 2 Pick repo and branch | Existing branch or new one from main | real | nothing (/integrations/github/repos, /integrations/github/branches) |
| product-060 | Setup | Step 3 Bring your model keys | Provider key ••••a91c, Auto / Fast / Deep | differs | Keys and custom endpoints exist (/providers, base_url). Auto/Fast/Deep naming does not, see product-009 |
| product-061 | Close | Headline, copy, Start building, See pricing | Two buttons | real | nothing |
| product-062 | Page | Fade-in on scroll | .reveal blocks fade in when they enter the screen | real (client only) | nothing |
| product-063 | Page | Reduced motion | Typing, log, replies appear instantly | real (client only) | nothing |
| product-064 | Footer | Shared footer columns | Product / Resources / Company / Legal | real | nothing |
| product-065 | Footer | "Screen map" link | Resources column links to screens.html | missing | Design index page only; decide whether it ships |
| product-066 | Footer | "All systems working" | Fixed green status text | real | nothing (GET /status/summary (cached in memory, refreshed by the 30 s checker); the pill asks only once the footer is near the screen) |

## Server work this page needs
- Real role agents: planner (editable plan + approve), parallel coders sharing one workspace, tester with hand-back, reviewer with line comments (child runs via runs.parent_run_id).
- User-pressed pull request: new POST /agent/conversations/{id}/pull-request; publish_changes limited to the workspace, and the default branch refused.
- Resume runs after restart from run_events (agent/recovery.rs today marks them failed).
- Workspace cleanup on close/delete and on PR merge (GitHub webhook pull_request closed).
- Done Dec 30: line comments (POST /agent/conversations/{id}/review-comments) are stored and handed to the next run's system message once.
- Agent questions with choices to the user (extend /confirm into ask/answer).
- Composer Auto / Fast / Deep mapped to reasoning_effort.
- Network wording vs web_search / GitHub tools reaching out.
- GET /status/summary for the footer.

## Counts
real: 38 · real (client only): 17 · sample: 0 · simulated: 0 · missing: 2 · differs: 9 · total: 66
