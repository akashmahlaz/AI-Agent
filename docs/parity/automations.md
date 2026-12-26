# Automations (automations.html → /automations)

The list of tasks that start on their own when something happens in the team's tools (a GitHub label, a pull request comment, a CI failure, a Slack bug reaction, a Linear state, a Jira label, a schedule), each still stopping at a pull request that a person approves. The special moment is the builder's sentence ("When an issue gets the label agent:fix in kirana-app, the whole team starts from main, and Meera Iyer approves it before the pull request opens", every underlined part a menu) and its dry run, which replays the automation against a real event from the last 7 days step by step, lights up each agent, stops at "Waiting for <approver>", and says how many tasks and workspace hours it would have used.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| automations-001 | Chrome | Workspace switcher button | Mark, "Kirana Labs", "Team" tag; opens menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| automations-002 | Chrome | Workspace menu list | Kirana Labs (Team · 48 members, checked), Personal (Pro · just you) | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| automations-003 | Chrome | Create a workspace / Admin console items | Links; admin item notes "Owners and admins" | real | hide admin item by workspace_members.role |
| automations-004 | Chrome | Menu dismiss | Outside click and Escape close | real (client only) | nothing |
| automations-005 | Chrome | New task ⌘K and Search tasks | New task link; search opens ⌘K palette | real | nothing |
| automations-006 | Chrome | Inbox badge "3 waiting" | Unread count on the Inbox link | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| automations-007 | Chrome | Board, Automations, Analytics links | Navigate | real | nothing |
| automations-008 | Chrome | Task list groups (Running / Ready for review / Earlier) | Spinner, title, repo, elapsed, +/− counts, merged icon | real | nothing (`/agent/conversations`, runs, changes) |
| automations-009 | Chrome | "· 4 agents" on running task and "merged" state | Agent count; merged label | real | nothing (sidebar: how many agents worked a running task, from its team state; merged from the GitHub webhook and poll) |
| automations-010 | Chrome | User row role line | "Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| automations-011 | Chrome | Theme toggle, Settings link | Dark/light saved in localStorage; settings link | real (client only) | nothing |
| automations-012 | Chrome | Phone sidebar drawer | Menu opens, X / Escape close | real (client only) | nothing |
| automations-013 | Top bar | Back to tasks | Link | real | nothing |
| automations-014 | Top bar | Breadcrumb count | "Kirana Labs · Setup · 7 automations", updates as automations are added/deleted | real | nothing |
| automations-015 | Top bar | New automation button | Opens the builder blank (label trigger, ride-share-server, whole team, whoever triggered it) and scrolls to it | real (client only) | nothing |
| automations-016 | Setup nav | Setup and Organization links, Members count 48 | Navigate; current marked | sample | member count from `GET /workspaces/{id}/members` |
| automations-017 | Header | Heading and explainer | Offline sandbox; each stops at a pull request a person opens | real | nothing |
| automations-018 | Stats | On "5 of 7" | Live from the list (changes on toggle) | real | nothing |
| automations-019 | Stats | Runs this week "41 · 9 skipped by limits" | Weekly runs and skips | real | nothing (automation_runs, 7 days) |
| automations-020 | Stats | Pull requests opened "17 · by 9 people" | PRs opened from automation runs and distinct approvers | real | nothing (runs that reached a pull request, and who triggered them) |
| automations-021 | Stats | Workspace hours used "23.4 of 12,000" | Hours used by automations vs pool | sample | workspace-hours metering + plan pool from billing |
| automations-022 | Filters | All / On / Paused / Needs attention with counts | Segmented filter; counts live | real (client only) | data from `GET /automations` |
| automations-023 | Filters | Search automations | Filters by trigger, repository, author, approver, instructions, parameter | real (client only) | nothing |
| automations-024 | List | First-load skeleton | Three shimmering placeholder rows for 650ms | real | nothing (shows while `GET /automations` loads) |
| automations-025 | List | Empty (no automations) | "No automations yet" + explainer + 3 template buttons | real (client only) | nothing |
| automations-026 | List | Template: Fix issues labelled agent:fix | Opens builder with label template | real (client only) | nothing |
| automations-027 | List | Template: Fix forward when CI fails | Opens builder with CI template (billing-api, PCT, on-call) and filled instructions | real (client only) | nothing |
| automations-028 | List | Template: Weekly security updates | Opens builder with schedule template (data-pipelines, CT, Rohan) | real (client only) | nothing |
| automations-029 | List | No match | "Nothing matches “q”." / "Nothing needs attention." / "No paused automations." / "No automations are on." + note + Show all (clears search and filter) | real (client only) | nothing |
| automations-030 | Row | Source icon | GitHub / comment / CI / Slack / Linear / Jira / clock glyph | real | nothing |
| automations-031 | Row | Short title | e.g. "Issues labelled agent:fix", "“@lovecode fix this” on pull requests", "CI fails on main" | real | nothing |
| automations-032 | Row | Needs attention and Paused tags | Red tag with dot; grey Paused tag | real | nothing (attention set when the tool it needs is disconnected) |
| automations-033 | Row | Plain sentence | Full sentence: trigger, repo (mono), agents, start branch, approver | real | nothing |
| automations-034 | Row | Meta line | Repo or "All repositories", agent tags P C T R, approver avatar and name | real | nothing |
| automations-035 | Row | Last 12 runs strip | Coloured cells ok / wait / fail / skip / run | real | nothing |
| automations-036 | Row | Runs label | "N runs this week" or "Paused Dec 18" | real | nothing |
| automations-037 | Row | On/off switch | Toggles; toasts "On. It starts with the next matching event." / "Paused. Events that arrive while it is paused are skipped, not queued."; row dims when off | real | nothing (`PATCH /automations/{id}`; paused ones skip events) |
| automations-038 | Row | Expand / collapse | Click or Enter/Space on the header toggles details; first one open by default | real (client only) | nothing |
| automations-039 | Details | Jira stopped callout | "Jira stopped sending events at 08:12. Its access token was revoked. Two events are waiting and will run, in order, when Jira is reconnected." | differs (the card shows Needs attention when the tool is disconnected; events that arrive meanwhile aren't queued) | token health checks and a queue of events replayed on reconnect |
| automations-040 | Details | Reconnect Jira | Spinner "Reconnecting" 1.3s; clears attention; adds two "Waited while Jira was away" running rows; toast "Jira is back. The two waiting events are running now." | differs (Reconnect goes to Integrations, where the tool's OAuth reconnects it) | replay queued events on reconnect |
| automations-041 | Details | Instructions | The automation's prompt text | real | nothing |
| automations-042 | Details | Limits | "At most N runs a day; each stops after N hours." | real | nothing (daily limit checked before each run; a run still going at the cap is stopped) |
| automations-043 | Details | Duplicate guard | "Skips an item that already has an open task." | real | nothing (same item with an open task skips) |
| automations-044 | Details | Offline environment link | "Works offline in the <repo> environment" → /environments | real | nothing |
| automations-045 | Details | Recent runs table | Event title, time · who triggered | real | nothing |
| automations-046 | Details | Run result links | Pull request ready → review, Waiting for approval → inbox, Setup failed → environments, Skipped: daily limit (no link), Running (spinner) → board | real | nothing (each run links to its own task) |
| automations-047 | Details | Made by | "Made by <person> · <date>" | real | nothing |
| automations-048 | Details | Run now (schedule only) | Adds "Just now · Weekly security updates · Started by Akashdeep" running row; toast "Started. Follow it on the board." | real | nothing (`POST /automations/{id}/run`) |
| automations-049 | Details | Duplicate | Inserts a paused copy below, opens it, flashes it; toast "Duplicated as paused. Change what you need, then turn it on." | real | nothing (`POST /automations/{id}/duplicate`) |
| automations-050 | Details | Edit | Opens the builder in edit mode | real (client only) | nothing |
| automations-051 | Details | Delete | Opens confirm dialog | real (client only) | nothing |
| automations-052 | Delete dialog | Dialog text | "Delete this automation?" · "“<title>” stops listening at once." + info "Tasks it already started keep running and stay on the board. Their history stays in the audit log." | real (client only) | nothing |
| automations-053 | Delete dialog | Delete / Cancel | Removes it (closes the builder if editing it), toast "Deleted." | real | nothing (`DELETE /automations/{id}` + audit log) |
| automations-054 | Builder | Header | "New automation" / "Edit automation", "Click any underlined part to change it.", close X | real (client only) | nothing |
| automations-055 | Builder | Sentence tokens | Five underlined tokens (trigger, repository, agents, branch, approver); click or Enter/Space opens a menu under the token; just-changed token highlights | real (client only) | nothing |
| automations-056 | Builder | Trigger menu | Seven triggers with icon, name and description: issue label, PR comment "@lovecode fix this", CI fails, Slack bug reaction, Linear state change, Jira label, schedule (Asia/Kolkata) | real (client only) | each trigger needs its event source (rows 078–084) |
| automations-057 | Builder | Trigger parameter field | Label / Branch / Channel / State / When input under the menu, live updates the token; "This can't be empty." | real | nothing (schedules parsed on the server: “Monday at 07:00”, “day at 09:30”, “weekday at 08:00”) |
| automations-058 | Builder | Trigger defaults | Picking a trigger sets its default parameter; PR comment forces any repository, PR branch, whoever triggered it; schedule swaps "whoever triggered it" approver to Rohan | real (client only) | nothing |
| automations-059 | Builder | Repository menu | kirana-app, dukaan-web, billing-api, ride-share-server, design-system, data-pipelines, Any repository ("Where the event happens") | real | nothing (the workspace's repositories) |
| automations-060 | Builder | Start branch menu | main, The pull request's branch ("Only for pull request comments"), develop, release/2026.12 | sample | branches from `GET /integrations/github/branches` |
| automations-061 | Builder | Agents menu | Whole team (PCTR), Planner+Coder+Tester (no review), Coder+Tester+Reviewer (skip planning), Coder+Tester (fastest), Planner alone (plan, no code), each with agent tags and note | differs (Planner alone works the event alone; the other presets run the whole team) | team presets in the run starter |
| automations-062 | Builder | Approver menu | Meera Iyer (Lead, Payments), Rohan Das (Lead, Platform), whoever triggered it, the on-call engineer (from PagerDuty), a lead of the repository's group | differs (the workspace's members are real; on-call and a group's lead fall back to the task's owner) | PagerDuty on-call lookup; group leads |
| automations-063 | Builder | Menu behaviour | Current choice checked and focused; clicking the same token again, outside click or Escape closes (Escape returns focus to the token) | real (client only) | nothing |
| automations-064 | Builder | Instructions field | Textarea with placeholder; hint "The event's title, body and comments are added after your words. The repository's AGENTS.md rules always apply." | real | nothing (the event's title, people and text follow the instructions; AGENTS.md applies) |
| automations-065 | Builder | Instructions validation | "Tell the agents what to do. One or two sentences is enough." clears on typing | real (client only) | nothing |
| automations-066 | Builder | Limits fields | At most N (1–50) runs a day, stop after N (1–8) hours, skip if a task is already open | real (client only) | saved by Save |
| automations-067 | Builder | Limits validation | "Use 1 to 50 runs a day and 1 to 8 hours a run." with red fields; focus moves to first bad field | real | nothing |
| automations-068 | Dry run | Explainer | "Plays this automation against a real event from the last 7 days. Nothing runs and nobody is notified." | real | nothing |
| automations-069 | Dry run | Event card | Pending → live: source icon, event title, actor line, label chip (e.g. "#412 Cart total is off by ₹1 when two coupons apply") | real | nothing (`POST /automations/dry-run` over events the receivers stored) |
| automations-070 | Dry run | Steps animation (special moment) | Matched → Sandbox ready (from the env, network closed) → Team at work (agent tags light one by one) → Pull request drafted (branch, +86 −12, 9 tests) or Plan posted → Waiting for <approver> (hold); times fill in | simulated | estimates from past runs of similar tasks; branch naming rule |
| automations-071 | Dry run | Result line | "In the last 7 days this would have started N tasks and used about H workspace hours." | real | nothing (matching events this week × hours per run from finished runs) |
| automations-072 | Dry run | Try a past event button | Replays; disabled while playing; auto-runs 650ms after opening and 250ms after a token change | real | nothing |
| automations-073 | Builder | Footer note | "Nothing runs until you turn it on. Runs use workspace hours like any task." | real | nothing |
| automations-074 | Builder | Cancel / close | Hides builder, closes menu, cancels dry run | real (client only) | nothing |
| automations-075 | Builder | Turn on (new) | Adds an enabled automation at the top, opens and flashes it, resets Paused/Needs-attention filter to All, scrolls to it; toast "On. It starts with the next matching event." | real | nothing (`POST /automations`) |
| automations-076 | Builder | Save changes (edit) | Updates it; toast "Saved. The next run uses these settings." | real | nothing (`PUT /automations/{id}`) |
| automations-077 | Engine | Approval before the pull request opens | Each run stops at a draft and waits for the chosen approver in their inbox | real | nothing (the approver gets an inbox item; the pull request opens only when a person presses Open PR) |
| automations-078 | Engine | GitHub issue label trigger | Starts a task when an issue gets the label | real | nothing (GitHub App webhook `issues.labeled`, signature checked) |
| automations-079 | Engine | PR comment trigger | Starts on a "@lovecode fix this" comment; pushes a new commit to the same PR and replies | differs (starts on the comment, on the pull request's branch; the work goes to the task's own branch, not a commit on that pull request, and no reply is posted) | push to the pull request's branch and reply |
| automations-080 | Engine | CI failure trigger | Starts when a required check fails on a branch | real | nothing (`check_suite` / `workflow_run` completed with failure) |
| automations-081 | Engine | Slack bug reaction trigger | Starts on the bug reaction in a channel; replies in the thread | real | user step: create the Slack app (Events API reaction_added, bot scopes) and set SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_SIGNING_SECRET; `POST /webhooks/slack` |
| automations-082 | Engine | Linear state trigger | Starts when an issue moves to a state; can ask in the issue | real | user step: create the Linear OAuth app with a webhook and set LINEAR_CLIENT_ID, LINEAR_CLIENT_SECRET, LINEAR_WEBHOOK_SECRET; `POST /webhooks/linear` |
| automations-083 | Engine | Jira label trigger | Starts when a Jira issue gets a label | real | user step: create the Atlassian OAuth app and a Jira webhook with a secret; set JIRA_CLIENT_ID, JIRA_CLIENT_SECRET, JIRA_WEBHOOK_SECRET; `POST /webhooks/jira` |
| automations-084 | Engine | Schedule trigger | "Every Monday at 07:00", Asia/Kolkata | real | nothing (scheduler every 30 s; fixed-offset time zones such as Asia/Kolkata) |
| automations-085 | Engine | Daily limit, hours cap, dedupe | Skips with "Skipped: daily limit"; stops after N hours; skips duplicates | real | nothing |
| automations-086 | Page | Toasts, dark mode, reduced motion, phone layout | Status toast 2.6s; dark variants; no motion; stacked layout | real (client only) | nothing |

## Server work this page needs
- New tables: automations (workspace_id, trigger, param, repo, branch, agents, approver, instructions, max_per_day, max_hours, skip_duplicates, enabled, paused_at, created_by), automation_runs (automation_id, event key/title/actor, result, conversation_id, pr, started_at), automation_events (stored webhook events for dry runs and replay after reconnect)
- `GET /automations`, `POST /automations`, `PUT /automations/{id}`, `PATCH /automations/{id}`, `DELETE /automations/{id}`, `POST /automations/{id}/duplicate`, `POST /automations/{id}/run`, `POST /automations/dry-run`, `GET /automations/stats`
- Webhook receivers: `POST /webhooks/github` (issues, issue_comment, check_suite/workflow_run), `POST /webhooks/slack`, `POST /webhooks/linear`, `POST /webhooks/jira`; scheduler on jobs table
- Approvals through the inbox (`POST /inbox/{id}/approve`) that open the PR with the GitHub App
- PagerDuty on-call lookup; Jira/Linear/Slack OAuth apps and health (token revoked → needs attention, queue events)
- Real multi-agent team presets; workspace-hours metering and plan pool
- workspaces, workspace_members, groups; `GET /inbox/count`; audit_logs entries

## Counts
real: 53 · real (client only): 24 · sample: 3 · simulated: 1 · missing: 0 · differs: 5 · total: 86
