# Analytics (analytics.html → /analytics)

What the agents shipped with the team, for the whole workspace or one group, over 7 days, 30 days or a quarter: hours saved, pull requests opened and merged, review pass rate, time from request to merged, tasks per group and the top repositories, plus a People view about the work (never a leaderboard). Every chart has a table view and the whole page is labelled as sample data. The special moment is "Where the time goes": one long bar shows the agents finish in about 40 minutes and the rest of a task's life is the pull request waiting for a person; pressing "What if reviews took 30 minutes?" shrinks the waiting segment in place and the totals rewrite themselves, making the case that answering reviews sooner is the biggest lever.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| analytics-001 | Sidebar | Shared team sidebar | Workspace switcher and menu, New task, Search, team nav, task list, me row | differs (see org-001 … org-024, listed once there) | see org.md |
| analytics-002 | Sidebar | Analytics marked current | "Analytics" nav item highlighted | real (client only) | nothing |
| analytics-003 | Top bar · phone | Menu button | Opens the sidebar drawer | real (client only) | nothing |
| analytics-004 | Top bar | Title and subtitle | "Analytics"; subtitle follows the filters: "Kirana Labs · all groups · the last 30 days", "Kirana Labs · Security · the last 7 days" | real (client only; workspace name fixed) | workspace name from GET /workspaces/{ws} |
| analytics-005 | Top bar | "Sample data" tag | Warning tag with tooltip "These numbers are made up for the design"; hidden on phones | sample | remove once numbers are real |
| analytics-006 | Top bar | "Export CSV" | Downloads "kirana-labs-pull-requests-30d.csv" with date,opened,merged rows for the current range and group; toast "Saved 30 rows of sample data as CSV"; label hidden on phones | real (client only, of sample data) | GET /workspaces/{ws}/analytics/export.csv?group=&range= (or build the file from the real series) |
| analytics-007 | Top bar | "Preview a state" menu (⋯) | Filled, Loading, New workspace no data yet, A group with nothing merged, What if reviews took 30 minutes, People view, Analytics failed to load | real (client only) | nothing (design-review tool) |
| analytics-008 | Controls | Team / People tabs | Switch between the team charts and the people cards | real (client only) | nothing |
| analytics-009 | Controls | Group select | "All groups" plus Payments, Storefront, Platform, Mobile, Data, Security; changes every number | sample (group list) | GET /workspaces/{ws}/groups |
| analytics-010 | Controls | Range | 7 days, 30 days, Quarter (weekly points); changes every number and the chart's granularity | real (client only, scales sample) | analytics queries take range |
| analytics-011 | Hero | "Hours saved in the last 30 days" | Kicker with a "Sample" tag; big number (e.g. 1,240 hours) counting up from 0 over 0.9 s | sample | hours-saved estimate per merged PR (see analytics-013), summed per range and group |
| analytics-012 | Hero | Story sentence | "Agents opened 186 pull requests for your team, and people merged 151. A typical task went from request to merged in 3h 10m, and the agents' part of that was 41m."; with nothing merged: "Agents opened 1 pull request for Security. It's waiting on a review, so nothing has merged yet and no hours are counted." | sample | PRs opened by agents and merged (GitHub webhook data per task), median request→merged and median agent time |
| analytics-013 | Hero | "How hours saved is worked out" | Toggle (aria-expanded) that shows: estimated hand-made time for a change of that size and kind from your own history, minus the time people spent reviewing and steering, rounded to tens | real (content) | estimation job: per merged PR, size/kind → hand-made effort from the workspace's past human PRs (GitHub history), minus tracked review and steering time (time people spent in review, answering agents); stored per PR |
| analytics-014 | Tiles | "Pull requests opened" | Number, delta "+18%" vs the period before (tooltip "Compared with the period before"), "by the agents" | sample | count of agent-opened PRs in range and in the previous range |
| analytics-015 | Tiles | "Merged" | Number, "+22%", "81% of opened" | sample | merged count and previous-period delta |
| analytics-016 | Tiles | "Review pass rate" | "81%", "+3 pts", "merged with no changes asked"; "—" "nothing reviewed yet" when nothing merged | sample | per merged PR: whether a person asked for changes (GitHub review states CHANGES_REQUESTED / in-app review notes) |
| analytics-017 | Tiles | "Task to merged" | Median "3h 10m", "−14%" shown green (lower is better), "median, start to merge"; "—" when nothing merged | sample | median of merged_at − task created_at |
| analytics-018 | Tiles | Delta colours | Up is green, down is red, except Task to merged where down is good | real (client only) | nothing |
| analytics-019 | Where the time goes | Stacked bar | Planning, Coding, Testing, Agent review (agent colours, letter shown when the segment is wide enough) and a long "Waiting for a person to review" segment with a clock icon and its time; screen-reader label "Agents take 41m, then the pull request waits 2h 30m for a person" | sample | median time per phase per task: agent phase durations from run_events (needs real separate agents: Planner, Coder, Tester, Reviewer), and PR open→first human review time from GitHub |
| analytics-020 | Where the time goes | Segment tooltips | Hover shows phase, agent and minutes | real (client only) | nothing |
| analytics-021 | Where the time goes | Scale and keys | "Request … Merged · 3h 10m"; key per phase with its median ("Planning 4m") and "Waiting for a person 2h 30m" | sample | as analytics-019 |
| analytics-022 | Where the time goes | Call-out | "The agents finish in 41m. Most of a task's life is the pull request waiting for a person. Answering reviews sooner is the biggest lever you have." | sample (numbers) | as analytics-019 |
| analytics-023 | What if | "What if reviews took 30 minutes?" | The waiting segment shrinks to 30 minutes in place (0.95 s, button disabled meanwhile), then the scale reads "Merged, if reviews took 30 minutes · 1h 11m" and the call-out says "If every review were picked up within 30 minutes, tasks would merge in 1h 11m instead of 3h 10m. The agents wouldn't need to be any faster."; scroll position kept | real (client only, over sample) | nothing beyond analytics-019 |
| analytics-024 | What if | "Open your inbox" and "Show what happens today" | In the what-if view a link to the inbox appears and the button turns back | real (client only) | nothing |
| analytics-025 | PR chart | "Pull requests, opened and merged" | Two lines (opened, merged) per day, per week for a quarter; weekends lower; y grid with 4 steps; x labels spaced to the width; end dots and "Opened"/"Merged" labels nudged apart when close; legend | sample (seeded random series scaled to totals) | GET /workspaces/{ws}/analytics/prs?range=&group= → daily (or weekly) opened and merged counts |
| analytics-026 | PR chart | Hover crosshair | Dashed vertical line, a dot on each line and a tooltip "Dec 24 · Opened 7 · Merged 5" ("Week of …" for a quarter) | real (client only) | nothing |
| analytics-027 | PR chart | Redraw on resize | Re-lays the chart 120 ms after a resize | real (client only) | nothing |
| analytics-028 | PR chart | Table view | "Table" button swaps the chart for a Date / Opened / Merged table and back ("Chart") | real (client only) | nothing |
| analytics-029 | Pass rate card | "Review pass rate" | Big "81% first time"; stacked bar with tooltips; list "Merged with no changes asked 81%", "Merged after a change was asked 15%", "Closed without merging 4%"; note that Reviewer-agent notes are resolved before a person sees the PR | sample | outcome per closed/merged PR from GitHub review states |
| analytics-030 | Pass rate card | Table view | Outcome / Share table | real (client only) | nothing |
| analytics-031 | Groups card | "Tasks per group" | Horizontal bars per group: merged and still open (running, waiting or ready), totals at the end, legend, note; other groups dimmed when one is picked; tooltips per bar | sample | per-group counts of merged and open tasks in range (tasks.group_id + state) |
| analytics-032 | Groups card | Table view | Group / Merged / Still open table | real (client only) | nothing |
| analytics-033 | Repos card | "Top repositories" | Table: repository, merged, pass rate, median to merged, 8-point trend sparkline; only the picked group's repositories when a group is chosen | sample | per-repo merged count, pass rate, median to merged and weekly trend |
| analytics-034 | Quiet group | Nothing merged | "A group with nothing merged" (Security, 7 days): the hero sentence about 1 waiting PR, then a card "No merged pull requests for Security in the last 7 days" / "One task is open and waiting on a review. Try a longer range to see trends." | sample | shown whenever merged = 0 for the filter |
| analytics-035 | Quiet group | "Show 30 days" | Switches the range to 30 days | real (client only) | nothing |
| analytics-036 | People | "About the work, not the person" card | Shield icon; explains the view; promises "No rankings or leaderboards", "No time at the keyboard, no activity tracking", "Everyone sees their own card", "Leads see their group, admins see all" | real (content) | nothing (but see analytics-041) |
| analytics-037 | People | "Find a person" | Filters cards by name as you type, keeping focus and the caret at the end; count "11 people · sorted by name · the last 30 days" | real (client only, over sample) | nothing |
| analytics-038 | People | Person card | Avatar, name ("You" tag on your own card, which is highlighted), group; merged, hours saved, reviews given for the range; "Shipped with the agents" list of merged task titles | sample | per member: merged tasks they own, hours saved on them, PR reviews they gave (GitHub reviews by that person) and their merged task titles |
| analytics-039 | People | Group filter applies | Picking a group shows only its people | real (client only) | nothing |
| analytics-040 | People | No match | "No one by that name" / "Try another name, or clear the group filter." | real (client only) | nothing |
| analytics-041 | People | Who sees which cards | Everyone sees their own card, leads their group, admins everyone (as promised on the page) | missing (every card is shown to everyone) | server returns only the cards the role allows (workspace_members.role, group lead flag) |
| analytics-042 | State · loading | Skeleton | Hero, four tiles, the flow bar and two chart skeletons; 0.5 s on first load (1.8 s in the preview) | real (client only) | shown while analytics requests load |
| analytics-043 | State · empty | "Analytics start with your first merged pull request" | Glow statebox explaining what appears once a task is merged, with "Invite your team" and "Start a task" | sample (preview only) | shown when the workspace has no merged agent PR |
| analytics-044 | State · empty | "Invite your team" / "Start a task" | Links | real (links to /admin/members and /chat) | nothing |
| analytics-045 | State · error | "Analytics didn't load" | Red icon; "The numbers are recalculated every hour, and this hour's run failed. Yesterday's numbers are still safe." | simulated (preview only) | hourly aggregation job with a status; page shows this when the latest run failed |
| analytics-046 | State · error | "Show yesterday's" | Shows the page and toasts "Showing numbers from yesterday, 23:00" | simulated | GET /workspaces/{ws}/analytics?as_of=last_good (keep the last successful snapshot) |
| analytics-047 | State · error | "Try again" | Loading for 0.9 s, then the filled page | simulated | re-run or re-fetch the aggregation |
| analytics-048 | Tooltip | Pointer tooltip | Follows the pointer, flips left or down to stay on screen, hides when leaving the page area | real (client only) | nothing |
| analytics-049 | Layout | Narrow screens | Below 1100 px the hero/tiles and the card pairs stack; on phones the tabs and group select go full width, Sample tag and the Export label hide, the hero number shrinks | real (client only) | nothing |
| analytics-050 | Theme | Dark mode | Charts, series colours and tiles have dark values | real (client only) | nothing |
| analytics-051 | Data | Per-group figures | Opened, merged, hours, pass split and phase medians for six groups, scaled by range | sample (analytics.data.ts) | hourly aggregation into analytics tables (e.g. analytics_daily: workspace, group, repo, day, opened, merged, hours_saved, pass outcomes, phase medians) |
| analytics-052 | Data | Per-repository and per-person figures | Six repositories, eleven people | sample | as analytics-051, by repo and by member |

## Server work this page needs
- Per-task facts: agent-opened PR, merged_at, review outcome (changes requested or not), closed-without-merge — from GitHub webhooks on the GitHub App
- Per-phase durations from real separate agents (Planner, Coder, Tester, Reviewer) in run_events, and PR open → first human review time
- Hours-saved estimate per merged PR (history-based effort model minus tracked review/steering time)
- Hourly aggregation job into analytics tables by workspace, group, repo, member and day, with run status and a last-good snapshot
- GET /workspaces/{ws}/analytics?range=&group= (head, tiles with previous-period deltas, flow, series, pass split, groups, repos), /analytics/people (role-filtered), /analytics/export.csv
- GET /workspaces/{ws}/groups; tasks.group_id; workspace_members.role and lead flag for People visibility
- PR reviews given per member (GitHub reviews)

## Counts
real: 3 · real (client only): 24 · sample: 20 · simulated: 3 · missing: 1 · differs: 1 · total: 52
