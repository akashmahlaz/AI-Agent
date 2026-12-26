# Model providers (org-providers.html → /admin/providers)

The admin page for the company's own model-provider keys. Keys are pasted once, sealed, and shared with groups who never see them; each key has a budget and a rule for what happens at it. The special moment is "the relay": the keys stand in order as Primary and Fallbacks with the tasks running on each drawn as dots, and "Run a drill" makes one provider fail (out of credit, not answering, errors) and replays, with a timestamped log, how every running task hands over to the next provider its group may use, without restarting.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| org-providers-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | sample | GET /workspaces (the signed-in person's workspaces with plan and member count); `workspaces` + `workspace_members` tables |
| org-providers-002 | Shell | Workspace menu | Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | sample | GET /workspaces |
| org-providers-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", opens the app after 0.9 s | simulated | POST /workspaces/{id}/switch (active workspace on the session) |
| org-providers-004 | Shell | Create a workspace / Admin console / Your settings | Menu links to onboarding, the admin overview and settings | real (client only) | nothing |
| org-providers-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| org-providers-006 | Shell | Team nav | Inbox (badge 3), Board, Automations, Analytics | sample | Unread count: GET /inbox/count |
| org-providers-007 | Shell | Sidebar task list | Running / Ready for review / Earlier with repo, agents, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| org-providers-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | sample | Name from /auth/me; role from workspace_members |
| org-providers-009 | Shell | Theme switch | Light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| org-providers-010 | Shell | Phone drawer | Menu button opens the sidebar; close button and Esc close it | real (client only) | nothing |
| org-providers-011 | Shell | Top bar title | "Admin console" with shield and breadcrumb "Kirana Labs · Model providers" | sample | Workspace name from GET /workspaces/current |
| org-providers-012 | Shell | Admin tabs | 14 tabs with this one current and Members showing 48; on phones the bar scrolls to the current tab | sample | Member count from GET /admin/members |
| org-providers-013 | Shell | Owners and admins only | The console is for owners and admins | missing | Role guard on every /admin/* endpoint and on the route |
| org-providers-014 | Top bar | Key history | Button linking to the audit log | real (client only) | nothing (audit page should open filtered to type=keys) |
| org-providers-015 | Header | Title and intro | "Model providers" and the line about keys added once, budgets and fallback | real | nothing |
| org-providers-016 | Header | Add a key | Opens the add-a-key dialog | real (client only) | nothing |
| org-providers-017 | Banner | Provider out of credit | "Anthropic · production ran out of credit at 13:48. The relay handed 19 running tasks to the next providers in 1.8 s. None restarted. Add credit in your Anthropic account, then check again." | simulated | Live key health from GET /admin/providers/keys (last error, since when, hand-over count) |
| org-providers-018 | Banner | Check again | Spinner "Checking", then the key answers again, tasks move back, log "Anthropic · production is answering again…", toast "Anthropic is back. Tasks are moving home." | simulated | POST /admin/providers/keys/{id}/check (one tiny request) |
| org-providers-019 | Relay | Relay copy | "The relay" and how tasks pick up on the next provider at their next step | real | nothing |
| org-providers-020 | Relay | Stations | One station per key in relay order, "1 · Primary", "2 · Fallback"…, provider glyph and name, label and groups ("all groups"), link lines between | sample | GET /admin/providers/keys (ordered); `company_provider_keys` table (workspace_id, provider, label, sealed secret, tail, groups, budget, at_budget, position) |
| org-providers-021 | Relay | Station health | "Answering · 840 ms" or the failure ("Out of credit · 429", "Not answering · 30 s timeout", "Returning errors · 503") | sample | Per-key health from `provider_requests` metrics (status, latency) |
| org-providers-022 | Relay | Running dots | Each running task as a dot on the key it uses; pinned tasks drawn differently; hover title "task · repo · group" | sample | GET /admin/providers/running (runs in progress with key, repo, group, pinned) |
| org-providers-023 | Relay | Station footer | "$1,588 left this month" / "No budget" / "N repositories pinned" / "Nothing pinned", and "N running" | sample | Spend per key this month + running count |
| org-providers-024 | Relay | Reorder | Up/down arrows move a key earlier/later (disabled at the ends); ends a drill; running tasks stay put; toast "New tasks now start on X. Running tasks finish where they are."; focus stays on the arrow | simulated | PATCH /admin/providers/keys/order + audit event; run engine reads the order for new tasks |
| org-providers-025 | Relay | Waiting tray | "N waiting." with "Pinned to your endpoint, so they never fall back outside…" or "No healthy provider is open to their group…" | sample | Runs in waiting status from the relay |
| org-providers-026 | Relay | Empty relay | Four placeholder stations (Primary, Fallback ×3) and an "Add a key" button in the first | real (client only) | nothing |
| org-providers-027 | Relay | Drill controls | Pick which key fails ("1. Anthropic · production fails"…), how (runs out of credit / stops answering / returns errors), Run a drill; hidden with no keys; disabled in the error state | real (client only) | nothing |
| org-providers-028 | Relay | Run a drill | Station turns failed; log lines with hh:mm:ss.mmm stamps: "Drill. X returned 429…", "Stopped sending new requests to X. N running tasks keep their sandboxes, files and progress.", dots fly to the next key each group may use, "Handing over at each task's next step: N to …", Data skip note, "N of M handed over. None restarted. Longest pause 1.4 s.", waiting line | simulated | POST /admin/providers/drill (dry run: server computes where each running task would go using real group access, returns the moves; sends nothing) |
| org-providers-029 | Relay | Drill with nothing running | "Nothing was running on X. The relay skips it until it answers again." | simulated | Same dry-run endpoint |
| org-providers-030 | Relay | Drill end line | "In a real outage we would now alert #platform-alerts in Slack and email 5 admins. This drill sent nothing." | sample | Alert channel and admin count from workspace settings |
| org-providers-031 | Relay | End drill | Restores every key, dots fly home, log "Drill over…", Run a drill enabled again | real (client only) | nothing |
| org-providers-032 | Relay | Legend and note | "A running task", "Pinned to your endpoint", "A drill moves nothing real…" | real | nothing |
| org-providers-033 | Relay | Calm log | "23 tasks running on company keys. All four providers are answering." | sample | GET /admin/providers/running |
| org-providers-034 | Relay | Real failover | When a provider fails or runs out of credit, each running task picks up on the next allowed provider at its next step, nobody restarts anything | missing | Run engine failover across keys in relay order, filtered by group access and pins; record hand-overs |
| org-providers-035 | Tiles | Spent this month | "$4,806 · of $8,000 in budgets · 60%"; empty "$0 · No company keys yet" | sample | Spend per key this month (from provider usage on runs: tokens × price) |
| org-providers-036 | Tiles | Requests this month | "563,770 · Dec 1 to today"; empty "Tasks use included hours" | sample | Count of provider requests this month |
| org-providers-037 | Tiles | Hand-overs this month | "3 · Longest pause 2.1 s · none restarted" (4 in the error state) | sample | Hand-over log table |
| org-providers-038 | Tiles | Running on company keys | "23 · 4 pinned to your endpoint" | sample | GET /admin/providers/running |
| org-providers-039 | Tiles | Loading | Skeleton tiles | simulated | Driven by the real query state |
| org-providers-040 | Keys | Section copy | "Write-only. Once a key is saved it is sealed… Spend is billed to Kirana Labs by each provider" | real | nothing |
| org-providers-041 | Keys | Key row identity | Glyph, "Anthropic · production", sealed tail "••••••••3f9a", "Wei Chen, Sep 4" | sample | GET /admin/providers/keys (tail, added by, added on; never the secret) |
| org-providers-042 | Keys | Who may use it | "All groups" or one chip per group with its colour | sample | Key → groups mapping |
| org-providers-043 | Keys | Budget meter | "$3,412 of $5,000", bar (warn at 80%+, red when out), "68% · then: move tasks to the next provider" | sample | Spend + budget + at-budget rule per key; budget enforcement in the run engine |
| org-providers-044 | Keys | Company endpoint meter | "Your servers · no spend here · 38,120 requests served in-house" | sample | Request count per key |
| org-providers-045 | Keys | Requests and latency | "412,300 · 840 ms typical" | sample | Metrics per key |
| org-providers-046 | Keys | Out of credit tag | Red "Out of credit" tag and "Provider says the credit ran out" | simulated | Key health status |
| org-providers-047 | Keys | New key highlight | Newly added row is highlighted and scrolled into view | real (client only) | nothing |
| org-providers-048 | Keys | Rotate / Remove buttons | Open the rotate and remove dialogs | real (client only) | nothing |
| org-providers-049 | Keys | Empty | "No company keys yet. Until you add one, tasks use the hours included in your Team plan: 250 per member, pooled across Kirana Labs." + Add the first key | real (client only) | Plan hours from billing (GET /admin/billing) |
| org-providers-050 | Keys | Loading | Three skeleton rows | simulated | Driven by the real query state |
| org-providers-051 | Health | 30-day strip | One row per provider, a cell per day Nov 26 to today: normal, slow ("replies took 3.2 s for 2 hours"), down ("down for 42 min"), planned maintenance (20 min); hover title per day | sample | GET /admin/providers/health?days=30 (daily rollup of provider_requests) |
| org-providers-052 | Health | Up / Typical / Errors | "99.96%", "840 ms", "0.08%" per provider; error state today down, 99.71% / 1.92% | sample | Same rollup |
| org-providers-053 | Health | Legend | Normal, Slow, Down, Planned maintenance, "Hover a day for details"; section hidden with no keys | real (client only) | nothing |
| org-providers-054 | Rules | Pinned repositories | Chips of pinned repos (billing-api, ride-share-server) or "None. Every repository may use any provider its group may use." | sample | GET /admin/providers/rules (pins) |
| org-providers-055 | Rules | Edit pins | Dialog with a checkbox per repo; Save updates chips, the relay and the pinned dots; toast "Saved. X and Y stay on your endpoint." or "No repositories pinned" | simulated | PUT /admin/providers/rules {pins} + audit; run engine never sends pinned repos outside the company endpoint (wait instead) |
| org-providers-056 | Rules | People may use their own provider key | Switch; toasts "People may add their own provider key again" / "Only company keys from now on. Personal keys stop at each task's next step." | simulated | PUT /admin/providers/rules {personalKeys}; run engine refuses personal provider_profiles when off (same rule as Policies "Whose keys") |
| org-providers-057 | Rules | When every provider fails | Select: "Pause tasks and tell whoever started them" / "Use the hours included in the Team plan" | simulated | PUT /admin/providers/rules {allFail}; run engine behaviour + notice to the task starter |
| org-providers-058 | Rules | Warn admins at | Select 70% / 80% / 90% of budget; "Sent to the 5 owners and admins, and to #platform-alerts in Slack." | simulated | PUT /admin/providers/rules {warnAt}; budget alert job → email + Slack |
| org-providers-059 | Add key | Provider picker | Radio cards Anthropic, OpenAI, Google ("Its own API keys") and Company endpoint ("Any server that speaks the OpenAI-style API") | real (client only) | nothing |
| org-providers-060 | Add key | Label | Required: "Give it a label people will recognise." | real (client only) | Validated server-side too |
| org-providers-061 | Add key | Endpoint address | Only for Company endpoint; must be https: "Use an https address." | real (client only) | Server check with existing check_custom_endpoint (blocks private addresses) |
| org-providers-062 | Add key | Key field | Password field marked write-only; under 20 characters: "That doesn't look like a full key." | real (client only) | nothing |
| org-providers-063 | Add key | Who may use it | "All groups" plus one box per group; ticking a group unticks All, unticking every group ticks All | sample | Groups from GET /admin/groups |
| org-providers-064 | Add key | Monthly budget | Formats as "$2,000" while typing; "Leave empty for no limit." | real (client only) | nothing |
| org-providers-065 | Add key | At the budget | Move tasks to the next provider / Pause tasks on this key / Only warn admins | real (client only) | Stored on the key; enforced by the run engine |
| org-providers-066 | Add key | Check the key | Spinner "Checking", then "X rejected this key: invalid or revoked. Nothing was saved." or "X accepted it. It can serve the Deep, Balanced and Fast routes. We sent one tiny request and kept nothing." | simulated | POST /admin/providers/keys/check {provider, key, baseUrl} (one tiny request, nothing stored) |
| org-providers-067 | Add key | Save and seal | Validates, then the key text turns to dots character by character, lock reads "sealing" then "sealed", the key joins the end of the relay, row highlighted, toast "Sealed. Nobody, admins included, can read this key again."; from the empty state the page fills | simulated | POST /admin/providers/keys (encrypt at rest, store only the tail in clear) + audit event |
| org-providers-068 | Add key | Cancel | Closes without saving | real (client only) | nothing |
| org-providers-069 | Rotate | Steps | "1 New key · 2 Hand over · 3 Done"; title "Rotate X"; how both keys work side by side | real (client only) | nothing |
| org-providers-070 | Rotate | New key field | Write-only; under 20 characters: "That doesn't look like a full key."; "Replaces ••••tail, added by X on D. Budget, groups and place in the relay stay the same." | sample | Key metadata from GET /admin/providers/keys |
| org-providers-071 | Rotate | Hand-over | Old key counter drains while the new key counter fills; "You can close this. It keeps going."; Cancel hidden | simulated | POST /admin/providers/keys/{id}/rotate: new key takes new requests, old one drains running tasks; GET status to follow |
| org-providers-072 | Rotate | Done | "Retired here. Revoke it in your X account too; we can't do that for you."; "All work is on the new key. Nothing restarted."; tail and "added by" update; toast "Rotated. The old key is retired here."; "Logged in the audit log." | simulated | Rotation completes server-side + audit event |
| org-providers-073 | Remove | Confirm | "Remove X?" with "N running tasks hand over to Y at their next step." or "Nothing is running on it." and "The key is deleted for good"; Keep it / Remove key | sample | Running count per key |
| org-providers-074 | Remove | Remove with undo | Removes the key, ends a drill, toast "Removed X" with Undo that puts it back in its place | simulated | DELETE /admin/providers/keys/{id} (soft delete for the undo window, then purge) + audit event |
| org-providers-075 | Data | Sample keys and tasks | 4 keys (Anthropic production, OpenAI shared, Google data team, company endpoint), 23 running tasks across 6 groups, 4 pinned | sample | Endpoints above |
| org-providers-076 | States | Filled | Opens with a 0.6 s loading pass, then the sample relay | sample | Real data |
| org-providers-077 | States | Loading | Skeleton stations, tiles, rows and health; drill hidden | simulated | Driven by the real query state |
| org-providers-078 | States | No keys yet | Empty relay, empty key list, log "No company keys yet. Tasks run on the hours included in your Team plan."; health hidden | simulated | Driven by real data |
| org-providers-079 | States | Provider out of credit | Primary failed, banner, log of the real hand-over at 13:48, red row tag, today's health cell down, drill disabled, drill note hidden | simulated | Driven by real key health |
| org-providers-080 | Layout | Phones, dark mode, reduced motion | Stations stack; dark theme; no fly or seal animation when reduced motion is on | real (client only) | nothing |

## Server work this page needs
- `company_provider_keys` table (workspace, provider, label, encrypted secret, tail, base_url, groups, budget, at_budget action, position, added by/on, deleted_at)
- GET /admin/providers/keys, POST /admin/providers/keys, DELETE /admin/providers/keys/{id}, PATCH /admin/providers/keys/order
- POST /admin/providers/keys/check (one tiny request, nothing stored) and POST /admin/providers/keys/{id}/check
- POST /admin/providers/keys/{id}/rotate with drain status
- `provider_requests` metrics (key, provider, status, latency, tokens, cost) and GET /admin/providers/health?days=30; spend/requests per key this month
- GET /admin/providers/running (running runs with key, repo, group, pinned) and POST /admin/providers/drill (dry run)
- GET/PUT /admin/providers/rules (pins, personal keys allowed, all-fail behaviour, warn-at %)
- Run engine: relay order, per-group access, pins, budget actions, failover at the next step with hand-over log, personal-key switch, all-fail behaviour
- Budget alert job → email to owners/admins + Slack channel
- Audit events for every key and rule change
- Shared: workspace model, role guard, GET /admin/groups, /admin/members

## Counts
real: 5 · real (client only): 22 · sample: 30 · simulated: 21 · missing: 2 · differs: 0 · total: 80
