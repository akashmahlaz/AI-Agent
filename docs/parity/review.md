# Review changes (review.html → /review/$id)

The hand-off page between the agents and a pull request. It tells the story of the task (what each agent did, what the Tester tried to break, the two things the Reviewer wants you to look at), shows every check as a mosaic of test squares, lays out every changed line with notes pinned to lines, and ends with a pull request form the agents already filled in. The special moment: on the Reviewer's note about the UPI ID pattern you press "Ask the Coder to fix this", the line disappears, retypes itself in front of you, the Tester adds a test that flashes into the test file and a new pink square into the mosaic, the count goes 212 → 213, the Reviewer resolves the note, and the summary says "Fixed ✓". After "Open pull request" a branch graph draws itself and lands on "#248".

**Two builds today.** `/review/sample` plays the design's sample exactly, client only. `/review/$id` for a real task builds the page from the task's messages and its workspace diff; asks become prompts into the task's conversation (POST /agent/runs) and the page waits for the agent's reply; "Open pull request" calls POST /agent/conversations/{id}/pull-request, which pushes the task's branch and opens the pull request through the GitHub App with no agent in between. "Today" below is for the real `/review/$id`; the sample is noted where it matters.

**About the team.** The design credits each step to a separate Planner, Coder, Tester and Reviewer, with their own times, their own notes on lines, a Tester who "tried six ways to break it" and a Reviewer who "read every line". On a real task the relay shows "You" and one "Agent" entry per reply; there are no Reviewer or Tester notes, no break attempts and no "Worth your attention" list, because one agent runs and nothing produces them.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| review-001 | Layout | Sidebar + page | Same sidebar as the main window, this task selected, sub line "kirana-app · in review" | real | Shared sidebar (see app.md). "in review" state needs the stored task state (app-009) |
| review-002 | Layout | Theme | Light/dark, shared `lc-theme` with settings; set before paint | real (client only) | nothing |
| review-003 | Top bar | Menu button (phone) | Opens the sidebar drawer | real (client only) | nothing |
| review-004 | Top bar | Back to the task | Arrow back to the task thread | real | nothing |
| review-005 | Top bar | Title and branches | "Review changes", "kirana-app · lc/upi-checkout → main"; base follows the base picker | real | nothing (repo, workBranch, chosen base) |
| review-006 | Top bar | Team avatars (team) | P C T R | real (client only) | Labels only (see app.md team note) |
| review-007 | Top bar | Files button (narrow) | Opens the contents rail as a bottom sheet with a scrim | real (client only) | nothing |
| review-008 | Top bar | Open pull request | Scrolls to the PR section and focuses the title; after opening reads "PR #248" and only scrolls | real (client only) | nothing |
| review-009 | Contents rail | Section links | Summary, Checks (count 212), Changes (9 files), Pull request; click scrolls; closes the sheet | real (client only) | Checks count shows the number of checks found (tests count unknown on a real task, see review-030) |
| review-010 | Contents rail | Follows the scroll | The current section is highlighted as you scroll | real (client only) | nothing |
| review-011 | Contents rail | File tree | Grouped by folder, file name, open-note count badge, +/− | real | GET /agent/conversations/{id}/changes (exists) + new files read one by one (max 30) |
| review-012 | Contents rail | File link | Jumps to the file card | real (client only) | nothing |
| review-013 | Contents rail | Viewed progress | "Viewed 0 of 9" with a bar; viewed files dim in the tree | real (client only) | Viewed marks are lost on reload. Needs saved review state: review_file_views (conversation_id, user_id, path, viewed_at) or per-user localStorage keyed by task |
| review-014 | Summary | State pill | "Ready for review · worked 13m 52s" | differs | "worked" is the task's age (updated − created), not working time. Needs summed run durations (runs.started_at/completed_at) |
| review-015 | Summary | Title | Task title | real | nothing |
| review-016 | Summary | Lead | A written hand-off paragraph of what changed and what to look at | differs | Real task shows the first paragraph of the user's request. Needs an agent-written hand-off summary saved at run end (runs.summary or a `handoff` part) |
| review-017 | Summary | Stat: files | "9 files" | real | nothing |
| review-018 | Summary | Stat: +/− | "+412 −88"; updates after a fix (+4) | real | Refreshes after a live ask (invalidates /changes) |
| review-019 | Summary | Stat: tests passed | "212 tests passed"; becomes 213 after the fix | missing | Hidden on a real task (tests unknown). Needs structured test results per run: run_checks table (run_id, kind, command, status, passed, failed, duration_ms) filled from exec runs or a `report_checks` tool |
| review-020 | Summary | Stat: break attempts (team) | "6 break attempts" | missing | Hidden on a real task. Needs a Tester agent that records break attempts (break_attempts: run_id, title, text, test_name, fixed) |
| review-021 | Summary | Stat: open notes | "2 open notes", live as notes resolve | real (client only) | Count is right, but a real task starts with 0 notes (see review-048) |
| review-022 | Summary | Relay: what each agent did (team) | Four entries P/C/T/R with time and first-person account | differs | Real task: "You" + one "Agent" entry per reply (first paragraph). Needs per-agent hand-off notes from real agents (agent id + summary per agent per run) |
| review-023 | Summary | Worth your attention (team) | Reviewer's list: three items with file and line, "Open note ↓" / "See change ↓" | missing | Hidden on a real task. Needs Reviewer findings saved with path, line and severity (review_comments with kind 'attention'/'fyi') |
| review-024 | Summary | Attention jump | Click opens the file if collapsed, scrolls the line to centre and flashes a blue outline | real (client only) | Works on the sample; needs review-023 data on a real task |
| review-025 | Summary | Attention "Fixed ✓" | After the fix, the first item's link becomes "Fixed ✓" | real (client only) | Sample only; needs note state from the server on a real task |
| review-026 | Checks | Heading | "Every check passed in the task's workspace"; app adds "Some checks failed…" and "No checks reported yet" | real | nothing |
| review-027 | Checks | Sub line | Where checks ran; what the pink squares mean | real | nothing (real task has its own sentence) |
| review-028 | Checks | Check chips | Type check 4.1s, Lint 2.8s, Unit tests 212/212 · 36.2s, Build 21.7s, Changed lines covered 94% | differs | Real task guesses checks from command names the agent ran (tsc, lint, test, build) and says passed/failed with no time. No coverage. Needs run_checks (review-019) with durations, and a coverage step (parse coverage output for changed lines) |
| review-029 | Checks | Check failed style | (app adds) red chip with a cross | real | nothing |
| review-030 | Checks | Test mosaic | One square per test, grouped by suite with count and time; pink squares are tests written after breaking it | missing | Real task: "The agent has not reported test results…". Needs per-test results: test_results (run_id, suite, name, status, duration_ms, written_by_agent, broke_first) from a JUnit/Vitest JSON reporter run in the sandbox |
| review-031 | Checks | Square hover/focus | Caption shows "suite · 14 tests passed in 0.9s" or the broken test's story | real (client only) | Needs review-030 data |
| review-032 | Checks | Legend | Passed / Broke it first, then fixed | real | nothing |
| review-033 | Checks | Fresh square | After the fix a new pink square pops into methods.test.ts and the suite count updates | real (client only) | Sample only; needs live test results pushed after a fix (SSE event checks-updated) |
| review-034 | Checks | Broken list (team) | Six "tried to break it" items with bold titles | missing | Hidden on a real task. Needs break_attempts (review-020) |
| review-035 | Changes | Heading + sub | "Nine files, read line by line"; comment vs ask explained | real | Heading count follows the files |
| review-036 | Changes | Unified / Split | Segmented switch re-renders every file | real (client only) | nothing |
| review-037 | Changes | Split disabled when narrow | Under 760px Split is disabled with a tooltip and falls back to Unified | differs | App falls back to Unified; check the disabled state and tooltip match |
| review-038 | Changes | Hint | "Click a line number or + to comment"; "Tap a line number" on narrow | real (client only) | nothing |
| review-039 | Changes | Collapse all / Expand all | Toggles every file; label flips | real (client only) | nothing |
| review-040 | Changes | File card header | Toggle chevron, folder in grey + bold name, "New" badge, +/−, 5-cell bar, Viewed checkbox | real | nothing |
| review-041 | Changes | File toggle | Chevron collapses/expands one file | real (client only) | nothing |
| review-042 | Changes | Viewed checkbox | Ticking marks viewed, collapses it, scrolls to the next unviewed file; updates the rail and progress | real (client only) | Persist (review-013) |
| review-043 | Changes | Hunk header | "@@ -40,7 +40,11 @@ export function …" | real | nothing (from the git diff) |
| review-044 | Changes | Lines | Old and new numbers, sign, add/del backgrounds | real | nothing |
| review-045 | Changes | Syntax colours | Keywords, strings, regexes, JSX tags, numbers, calls, types | real (client only) | nothing (design's highlighter ported) |
| review-046 | Changes | New file | Whole file as added lines | real | GET /agent/conversations/{id}/files/content (exists) |
| review-047 | Changes | "+" on hover | A + button on each line's gutter opens the comment box; hidden on touch screens | real (client only) | nothing |
| review-048 | Notes | Notes pinned to lines (team) | Reviewer and Tester notes under lines, with tag, name, time and a state pill (Open, Resolved, Fixed, Posts on the pull request) | missing | Real task has no notes. Needs review_comments (id, conversation_id, path, side, line, author: user/agent role, body, state, created_at) + GET/POST/PATCH /agent/conversations/{id}/review-comments, written by a Reviewer agent |
| review-049 | Notes | Info notes | Notes with no actions (e.g. "Looks right…") | missing | Same as review-048 |
| review-050 | Notes | Resolve / Reopen | Resolve greys the note and shows Reopen | real (client only) | State lost on reload; PATCH review-comments/{id} {state} |
| review-051 | Notes | Ask the Coder to fix this | The special moment: note goes "working", Coder "Reading…" → "Editing line 2…", line vanishes then retypes, Tester adds a flashing test, count 213, Reviewer "Resolved", toast "Commit 4e1c0a7 pushed · 213 tests pass" | simulated | Sample only. Real needs review-048 notes plus a live ask that streams the agent's edits back into the diff (line-level patch events), a real commit per fix, and re-run checks |
| review-052 | Notes | Comment box | Textarea "Leave a comment, or describe the change you want", Cancel, Comment, Ask agents to change | real (client only) | nothing |
| review-053 | Notes | Empty comment | "Write something first." in red; focus back in the box | real (client only) | nothing |
| review-054 | Notes | One box at a time | Opening a box on another line closes the first | real (client only) | nothing |
| review-055 | Notes | Comment | Saves a "Posts on the pull request" note by You; toast "Comment saved. It posts with the pull request." | differs | Kept only in browser memory; lost on reload and never stored. Needs POST review-comments with state 'pending' |
| review-056 | Notes | Ask agents to change | Note shows "working"; Coder reading/editing, Tester running tests (shimmer); then "Done. I pushed commit `abc1234`…" and "Checks ran again… all 212 tests pass"; line marked touched; toast "New commit … on lc/upi-checkout" | differs | Real task sends a prompt into the conversation (POST /agent/runs) and shows one "Agent" reply in the note; no live per-step lines, no commit hash, no re-run result. Needs: stream run progress into the note (follow the run's SSE), commit per change (workspace git commit, return sha), checks re-run result (run_checks) |
| review-057 | Notes | Ask failed | (app adds) "Could not reach the agent: …" and note back to Open | real | nothing |
| review-058 | Notes | Shimmer while working | Working lines shimmer | real (client only) | nothing |
| review-059 | PR form | Merge X into Y | Branch chip + base branch select (main, dev, release/2.4) | real | GET /integrations/github/branches (exists) |
| review-060 | PR form | Mergeable line | "Able to merge. No conflicts with main."; dev "6 commits ahead… none touch these files" | differs | Real task always says "The agent checks for conflicts with X when it opens the pull request." Needs a mergeability check: GET /agent/conversations/{id}/mergeable?base= (git merge-tree in the workspace, or GitHub compare API ahead/behind + touched files) |
| review-061 | PR form | Conflict state | release/2.4: "1 file conflicts…: api/orders/create.ts" + "Ask agents to rebase"; submit blocked with toast "Resolve the conflict with release/2.4 first" | simulated | Sample only. Needs review-060 conflict list |
| review-062 | PR form | Ask agents to rebase | Spinner + shimmer "Coder is rebasing onto release/2.4 and resolving create.ts…" then "Rebased onto release/2.4. No conflicts, and all checks pass again." | simulated | Sample only (2.6s timer). Needs a rebase run (agent rebases in the workspace, resolves conflicts, re-runs checks) with progress events |
| review-063 | PR form | Title + counter | Prefilled title; "0/72" counter turns red over 72; max 120 | real (client only) | nothing |
| review-064 | PR form | Title required | "Give the pull request a title." red field; scrolls and focuses | real (client only) | nothing |
| review-065 | PR form | Description | Markdown, prefilled by the agents (What / Why / How / Tests) | differs | Real task fills it from the request, file list and last reply's first paragraph (no Why/How/Tests). Needs an agent-written PR description at hand-off (runs.pr_draft) |
| review-066 | PR form | Description follows fixes | Rewritten after a fix (212 → 213 tests) unless you edited it | real (client only) | Sample only; real needs review-065 regenerated after asks |
| review-067 | PR form | Write / Preview tabs | Preview renders headings, lists, inline code; "Nothing to preview yet." | real (client only) | nothing |
| review-068 | PR form | Description required | "Add a short description so reviewers know what changed." | real (client only) | nothing |
| review-069 | PR form | Ask for review on GitHub | Toggle chips of people with avatars (meera-iyer on) | differs | Real task starts empty with a "Add a GitHub username" box. Needs suggested reviewers: GET /integrations/github/collaborators?repo= (repo collaborators / CODEOWNERS / recent reviewers) |
| review-070 | PR form | Open as a draft | Checkbox; success says "Draft pull request #248" and "· draft" | real | nothing (draft goes to POST /agent/conversations/{id}/pull-request) |
| review-071 | PR form | Post notes as review comments | Checkbox; success says "2 review comments posted" or "Notes kept in this task" | real | nothing (your comments go to GitHub as one comment-only review with path, line and side; the success line counts what GitHub accepted). Reviewer/Tester notes still need review_comments (review-048) |
| review-072 | PR form | Keep the agents on this PR | Checkbox (on) | missing | Nothing watches the PR (the page no longer sends it to the agent either). Needs GitHub webhooks (check_suite/check_run failed, pull_request_review changes_requested, review comments) that start a run in this task and push to the same branch |
| review-073 | PR form | Footer summary | "+412 −88 · 212 tests passed · 2 open notes · 1 comment to post" | real | Tests part hidden on a real task (review-019) |
| review-074 | PR form | Open pull request button | Validates, then spinner "Opening on GitHub…" | real | nothing ("Opening on GitHub…" while the server pushes the task branch and opens the PR) |
| review-075 | PR form | Base used | PR opens into the chosen base | real | nothing (base sent to the endpoint; refused if it is the task branch itself) |
| review-076 | PR form | No PR link | (app adds) "The agent replied without a pull request link… Open the task" | real | nothing (gone: the endpoint returns the PR number and link; failures show as the red error, review-077) |
| review-077 | PR form | Error | (app adds) red text from the run error | real | nothing |
| review-078 | PR form | No repository | (app adds) "This task has no repository…" | real | nothing |
| review-079 | Success | Branch graph | main line, branch curve drawn with a gradient, four commit dots pop in one by one, merge ring, "#248", base label | real (client only) | nothing (animation); commit dots are decorative (4 always). Optional: one dot per real commit |
| review-080 | Success | Heading | "Pull request #248 is open" / "Draft pull request #248 is open" | real | PR number from the endpoint's answer |
| review-081 | Success | Team stays on it text | "If a check fails on GitHub or a reviewer asks for changes there, the agents pick it up…" | differs | Promise not kept today (review-072) |
| review-082 | Success | Meta | "akash/kirana-app · lc/upi-checkout → main · draft" | real | nothing |
| review-083 | Success | Back to the task / Copy link | Link back; copy PR URL with toast "Link copied" (falls back to showing the URL) | real | nothing |
| review-084 | Success | "CI on GitHub: running" | Spinner with CI state | differs | Real task shows "Open on GitHub" instead. Needs CI status: GitHub checks API for the PR head (GET /agent/conversations/{id}/pull-request → checks) or check_suite webhooks |
| review-085 | Success | Review asked from | "Review asked from meera-iyer" / "No reviewers asked yet" | differs | Shows what was asked in the prompt, not what GitHub did. Needs requested_reviewers from GitHub |
| review-086 | Success | Comments posted | "2 review comments posted" | differs | Same: not confirmed from GitHub (review-071) |
| review-087 | Success | Sidebar updates | This task's row: dot → PR icon, "kirana-app · PR #248 open"; top button "PR #248" | differs | Top button updates; the sidebar row updates only after the conversation refetches and finds the link. Needs stored task state (app-009) |
| review-088 | Success | PR already open | (app adds) If the task already opened a PR, the page starts in the success state, "Opened earlier in this task" | real | nothing |
| review-089 | Toasts | Toast | Bottom-centre toast for 2.2s | real (client only) | nothing |
| review-090 | Keyboard | Escape | Closes the contents sheet and the sidebar | real (client only) | nothing |
| review-091 | Responsive | ≤900px main | One column; contents rail becomes a bottom sheet (72dvh) with scrim; Files button shows; team hides | real (client only) | nothing |
| review-092 | Responsive | ≤640px main | Tighter gutters, full-width Open button, bars hide, PR label hides, broken list one column | real (client only) | nothing |
| review-093 | Responsive | Touch | "+" buttons hidden on touch; tap the line number instead | real (client only) | nothing |
| review-094 | Responsive | ≤820px | Sidebar drawer, menu button, branch hidden from sub line | real (client only) | nothing |
| review-095 | Motion | Reduced motion | No animations; graph drawn at once; no smooth scroll; timers instant | real (client only) | nothing |
| review-096 | Loading | Loading / error | (app adds) "Loading the changes…" and the conversation error | real | nothing |
| review-097 | Sample | /review/sample | The whole design story, simulated, nothing sent | simulated | Keep as a demo; it is not a real task |
| review-098 | Sample data | Sample diff and story | Nine-file UPI diff, notes, suites, reviewers | sample | Design content; real tasks use their own data |
| review-099 | Safety | Nothing reached GitHub until you press | Sub line: "Until you press the button, nothing has reached akash/kirana-app." | differs | Partly true: the pull request opens only from the review page (POST /agent/conversations/{id}/pull-request), but the agent's publish_changes can still push the task's own branch before you press (never the default branch, the starting branch or a branch that was on GitHub before the task). Fully true needs publish_changes to stop pushing |

## Server work this page needs
- Done Dec 26: POST /agent/conversations/{id}/pull-request {base, title, body, draft, reviewers[], comments[]} pushes the task branch and opens the PR through the GitHub App. Still needed: GET of the same for PR state, requested reviewers and CI checks
- Mergeability check against a chosen base: GET /agent/conversations/{id}/mergeable?base= (ahead/behind, conflicting files)
- Rebase run with progress events (agent rebases, resolves, re-runs checks)
- review_comments table + GET/POST/PATCH /agent/conversations/{id}/review-comments (path, side, line, author user/agent, body, state open/resolved/fixed/pending); posted to GitHub as a pull request review on open
- Reviewer agent that reads the diff and writes line notes and the "Worth your attention" list
- Tester agent that records break attempts (break_attempts table)
- Structured checks per run: run_checks (kind, command, status, counts, duration) and per-test results test_results (suite, name, status, duration, written_by_agent, broke_first) from a JSON test reporter in the sandbox; coverage of changed lines
- Agent-written hand-off summary, per-agent relay notes and PR description draft, saved at run end
- Real working time per task (sum of run durations)
- Commit per change in the workspace with the sha returned, and checks re-run after an ask, streamed back into the note
- GitHub webhooks (check_run/check_suite, pull_request, pull_request_review) so "Keep the agents on this pull request" starts a run in the task and pushes the fix
- Suggested reviewers: GET /integrations/github/collaborators?repo=
- Saved review state: viewed files per user
- Done Dec 26: publish_changes pushes only the task's own branch and never opens a PR; PRs open only from this page

## Counts
real: 27 · real (client only): 39 · sample: 1 · simulated: 4 · missing: 8 · differs: 20 · total: 99
