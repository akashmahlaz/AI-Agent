# Policies (policies.html → /admin/policies)

The admin console page where owners and admins decide what agents may do, who may ask them and where their work may land. Every rule is a plain sentence whose highlighted words open a small editor; the workspace sets the ceiling, groups can only narrow it, and time-limited exceptions loosen one rule for one person. The special moment is the right-hand rail: pick any person and see, line by line, what they can actually do with every layer traced, then "Check a request" replays a real request (open a PR into a branch, start a task in a repo, use a provider, install from a host, run N tasks) through each layer with an animated step-by-step verdict.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| policies-001 | Shell | Workspace switcher button | Shows workspace mark, name "Kirana Labs" and plan "Team"; opens the workspace menu | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| policies-002 | Shell | Workspace menu | Lists Kirana Labs (Team · 48 members, checked) and Personal (Pro · just you); arrow keys move, Esc closes and refocuses the button, outside click closes | real | nothing (shared sidebar: GET /workspaces with each one's plan and member count) |
| policies-003 | Shell | Switch to Personal | Ticks Personal, renames the button, toasts "Switching to your personal workspace", goes to the app after 0.9 s | real | nothing (shared sidebar: POST /workspaces/{id}/switch, then the page reads the new workspace) |
| policies-004 | Shell | Create a workspace / Admin console / Your settings links | Menu links to onboarding, admin overview, settings | real (client only) | nothing |
| policies-005 | Shell | New task (⌘K) and Search tasks | Opens a new task; opens the command palette | real (client only) | nothing |
| policies-006 | Shell | Team nav with Inbox badge | Inbox (badge 3), Board, Automations, Analytics | real | nothing (shared sidebar: unread count from GET /inbox/count, kept current by the live channel) |
| policies-007 | Shell | Task list in the sidebar | Running / Ready for review / Earlier groups with repo, agent count, +/− lines, merged icon, age | real | nothing (uses /agent/conversations and runs) |
| policies-008 | Shell | User row | "Akashdeep · Owner · Kirana Labs" | real | nothing (shared sidebar: name from /auth/me; role and workspace from GET /workspaces) |
| policies-009 | Shell | Theme switch | Toggles light/dark, remembered in localStorage `lc-theme` | real (client only) | nothing |
| policies-010 | Shell | Phone drawer | Menu button opens the sidebar, close button and Esc close it | real (client only) | nothing |
| policies-011 | Shell | Top bar title | "Admin console" with shield, breadcrumb "Kirana Labs · Policies" | real | nothing (admin shell: the workspace name from GET /workspaces) |
| policies-012 | Shell | Admin tabs | 14 tabs, Policies marked current, Members shows count 48; on phones the bar scrolls to the active tab | real | nothing (admin shell: member count from the workspace) |
| policies-013 | Shell | Owner/admin only | The whole console is for owners and admins | real | nothing (the admin shell sends anyone else to /chat; the admin endpoints answer 403) |
| policies-014 | Top bar | Policy history | Button linking to the audit log filtered to policy events (?type=policy) | real (client only) | nothing (audit page needs its own data) |
| policies-015 | Header | Title and intro copy | "Policies" and the sentence about clicking highlighted words | real | nothing |
| policies-016 | Load error | Policy service unreachable banner | "We couldn't reach the policy service. You're seeing the copy saved 4 minutes ago. Agents keep following the saved rules." | real | nothing (shown on a real fetch error of GET /workspaces/{id}/policies) |
| policies-017 | Load error | Try again | Spinner "Connecting", then hides and toasts "Connected. Rules are up to date." | real | nothing (refetches) |
| policies-018 | Warnings | Repositories without human review | Warning listing repos whose review is "no human review" (e.g. design-system and data-pipelines) | real | nothing (computed from the live review rules) |
| policies-019 | Warnings | Require a teammate's approval | Sets those repos to "an approval from a teammate", marks unsaved, toasts "…Save to apply it." | real (client only) | nothing until save (PUT /admin/policies) |
| policies-020 | Warnings | Show me | Switches to Workspace scope if needed, scrolls to the review rule and highlights it for 1.6 s | real (client only) | nothing |
| policies-021 | Explainer | How rules combine | Three steps: ceiling, groups narrow, exceptions loosen | real | nothing |
| policies-022 | Scope | Scope tabs | Workspace plus each group with its member count (Payments, Storefront, Platform, Mobile, Data, Security) | real | nothing (the workspace's groups) |
| policies-023 | Scope | Switching scope | Closes the editor, shows rule skeletons for 0.38 s, then the group's rules | real | nothing (group overrides come with GET /workspaces/{id}/policies) |
| policies-024 | Scope | Scope note | Workspace: "Applies to all 48 members…"; group: "N members · led by X. K rules narrowed here. Dashed words come from the workspace." | real | nothing |
| policies-025 | Scope | Group follows everything banner | "X follows every workspace rule. Click any dashed word below to narrow it just for X." when a group has no overrides | real (client only) | nothing beyond the policy data |
| policies-026 | Rules | Categories | Rules grouped: Models, Capacity, Repositories, Who may act, Network, Data | real | nothing |
| policies-027 | Rules | Model providers | "Agents may think with {providers}." Six providers; groups may only keep a subset (all groups must allow it) | real | nothing (checked at run start, and the relay never picks a key outside the list) |
| policies-028 | Rules | Whose keys | "Model calls are paid with {workspace keys only / workspace or personal keys}." | real | nothing (run start refuses a personal key when the rule is workspace keys only) |
| policies-029 | Rules | Tasks at once per person | "Each person may run up to {N tasks} at once." 1–20; hint "Extra tasks wait in line and start on their own." | real | nothing (runs past the limit wait as queued and start when a slot frees) |
| policies-030 | Rules | Tasks at once per group | "A group may run up to {N} at once, shared by its members." 1–40 | real | nothing (group slots counted the same way) |
| policies-031 | Rules | Task length | "A task may work for {N minutes} before it pauses and asks a person." 15–240 in steps of 15 | real | nothing (the run asks Keep going / Stop here in the inbox when it reaches the limit) |
| policies-032 | Rules | Repositories | Workspace: "Connected repositories: …"; group: "{Group} may work in …". Repos add up across a person's groups | real | nothing (run start refuses a repository outside the effective list) |
| policies-033 | Rules | Protected branches | "Agents may never push to {main, release/*}." Groups add more; workspace patterns show locked in group view | real | nothing (run start refuses a work branch that matches a protected pattern) |
| policies-034 | Rules | Who starts tasks | "{Only admins / Group leads and admins / Members and above} may start tasks." Viewers never start | real | nothing (role checked at run start) |
| policies-035 | Rules | Who opens pull requests | Same three choices for opening the PR a task prepares | real | nothing (role checked when a pull request is opened) |
| policies-036 | Rules | Review before a pull request | Workspace: one line per repo "needs {two approvals… / lead / teammate / no human review}"; group: "need at least …"; tag "N without review" / "All reviewed"; "no human review" shown as a risk | real | nothing (opening a pull request waits for approvals that reach reviewers' inboxes) |
| policies-037 | Rules | Network allowlist | "While installing dependencies, sandboxes may reach {hosts}." Groups keep a subset; hint links to environments | real | the sandbox's install-time egress proxy is the environments work; it reads policy::install_hosts and asks through approvals |
| policies-038 | Rules | Sharing | "Task pages can be shared {with no one / with people in Kirana Labs / with anyone who has the link}." | real | nothing (checked when a share link is made) |
| policies-039 | Rules | Retention | "Keep task transcripts and logs for {30/90/180 days/one year}, then delete them." | real | nothing (hourly retention job; legal holds are skipped) |
| policies-040 | Rules | Secret redaction | Fixed rule "Always on" with lock tag | real | nothing (keys and tokens sealed before messages, run events and exports are written) |
| policies-041 | Rules | Rule words | Set values show first 3 as pills then "+N more" or "nothing"; inherited words are dashed; changed words marked; each word is a button with an accessible label | real (client only) | nothing |
| policies-042 | Rules | Group tags | "From workspace" or "Narrowed" with a Reset link | real (client only) | nothing beyond policy data |
| policies-043 | Rules | Reset (row) | Removes the group override so it follows the workspace again; counts as an unsaved change | real (client only) | saved by PUT /admin/policies |
| policies-044 | Editor | Popover placement | Opens under the word (flips above when no room), follows scroll and resize, same word toggles it, outside click closes, Esc closes and refocuses | real (client only) | nothing |
| policies-045 | Editor | Header | Rule name and scope ("Whole workspace", group, or repo name) | real (client only) | nothing |
| policies-046 | Editor | List editor | Checkboxes; in a group, items outside the workspace are disabled with "Not in workspace" / "Not connected" / "Workspace" | real (client only) | nothing |
| policies-047 | Editor | Keep-one guard | Unticking the last repo: "Keep at least one repository, or the group can't start tasks."; last provider: "Keep at least one provider, or agents can't think." | real (client only) | Same rule validated server-side in PUT /admin/policies |
| policies-048 | Editor | Add a branch or host | Text box + Add (Enter works) for protected branches, and for network hosts at workspace scope | real (client only) | nothing until save |
| policies-049 | Editor | Add validation | "Type a branch name or pattern." / "Use letters, numbers, - _ . / and an optional * at the end." / "Agents work on lc/ branches, so those can't be protected." / "Enter a host name like registry.example.com, without https://." / "Already on the list." | real (client only) | Same checks server-side |
| policies-050 | Editor | Number stepper | − / + buttons by the rule's step, typed number, Enter applies and closes | real (client only) | nothing |
| policies-051 | Editor | Number validation | "At least N …", "At most N …", "Use steps of 15 minutes.", "{Group} can't go above the workspace's N. Raise the workspace first." (shown live while typing) | real (client only) | Same checks server-side |
| policies-052 | Editor | Choice editor | Radios; in a group looser choices are disabled "Looser than workspace"; "no human review" marked "Not advised" and hidden for groups | real (client only) | nothing |
| policies-053 | Editor | Footer | "Workspace allows N …" / "Can only narrow the workspace" / "Ceiling for every group"; Reset (group override) and Done | real (client only) | nothing |
| policies-054 | Save | Unsaved tracking | Each scope·rule change counted once; changing back removes it | real (client only) | nothing |
| policies-055 | Save | Save bar | "N unsaved change(s) · Already shown on the right" with Discard and Review and save | real (client only) | nothing |
| policies-056 | Save | Discard | Restores the last saved rules, toasts "Changes discarded" | real (client only) | nothing |
| policies-057 | Save | Review dialog diffs | One card per change: "Whole workspace · Rule" or "Group · Rule", before → after; review changes per repo | real (client only) | nothing |
| policies-058 | Save | Impact lines | Groups capped by a lower ceiling; agents heading to a newly protected branch; tasks switching provider on next step; PR opening with no sign-off; default "Affects N members … from their next task." | real | nothing |
| policies-059 | Save | Reason field | Required, at least 3 characters: "Add a short reason. Your team will see it in the audit log." Hint swaps back when fixed | real (client only) | Reason stored with the audit event |
| policies-060 | Save | Saved as | "Saved as Akashdeep · Owner" | real | nothing (the signed-in admin) |
| policies-061 | Save | Save changes | Spinner "Saving", closes, toast "Saved N changes for new tasks. See it in the audit log" (link to ?type=policy) | real | nothing (PUT /workspaces/{id}/policies, one audit row per change with the reason) |
| policies-062 | Save | Conflict | "Wei Chen saved a change to Platform a moment ago. Nothing of yours was lost. Save again to apply both." with "Save again" | real | nothing (version check → 409 with who changed what) |
| policies-063 | Save | Applies to new tasks only | "They apply to new tasks as soon as you save. Running tasks finish under the old rules." | real | nothing (runs.policy_version stores the version each run started under) |
| policies-064 | Person | Person picker | "What can {person} do?" with "Akashdeep (you)" and people grouped by group (owner excluded); change clears traces and re-runs the check | real | nothing (workspace members) |
| policies-065 | Person | Person header | Avatar, name, role + "· X lead", email | real | nothing |
| policies-066 | Person | Layers | Workspace → each group (colour dot) → "N exceptions" or "No group yet" | real | nothing (GET /workspaces/{id}/policies/effective?person=) |
| policies-067 | Person | Starts tasks row | "Starts tasks, up to N at once" or "Can't start tasks" with the reason and source | real | nothing (server resolver, the same code that enforces) |
| policies-068 | Person | Providers row | "Thinks with …" + source, "· workspace keys only" | real | nothing |
| policies-069 | Person | Task length row | "A task works up to N min, then asks" + source | real | nothing |
| policies-070 | Person | Repositories row | "Works in …", "Repositories add up across groups" | real | nothing |
| policies-071 | Person | Protected row | "Never pushes to …" | real | nothing |
| policies-072 | Person | Pull requests row | "Opens pull requests" / "Can't open pull requests" + who is allowed | real | nothing |
| policies-073 | Person | Review row | "Needs …" / "Review differs across N repositories" / "No person signs off first" + which repos skip it | real | nothing |
| policies-074 | Person | Network row | "Installs from …" / "No network while installing" | real | nothing |
| policies-075 | Person | Retention and sharing row | "Transcripts kept … · shared …" | real | nothing |
| policies-076 | Person | Row trace | Click a row to expand each layer's value ("(same)" when inherited), the combine rule ("Only what every layer allows", "The lowest number", "Exception wins, up to the ceiling"…) and the final value | real (client only) | Resolver returns per-layer values |
| policies-077 | Person | Change flash | The row affected by the last change flashes | real (client only) | nothing |
| policies-078 | Check | Request sentence | "{First name} wants agents to [action] [target]"; changing either clears the result | real (client only) | nothing |
| policies-079 | Check | Actions and targets | Open a PR into (5 branch@repo), start a task in (6 repos), think with (6 providers), install packages from (6 hosts), run this many tasks at once (2–8) | real | nothing (connected repositories, providers and hosts from the live policies) |
| policies-080 | Check | Check button | Steps appear one by one 320 ms apart, then the verdict (aria-live) | real | nothing (POST /workspaces/{id}/policies/check) |
| policies-081 | Check | Pull request trace | Repository → workspace protected glob → each group's protected → role → review; "Blocked by …", "Allowed after review… waits in their inbox", or "Allowed right away… Consider requiring a teammate's approval" | real | nothing |
| policies-082 | Check | Start-a-task trace | Role → workspace connected → each group; blocked text links Members | real | nothing |
| policies-083 | Check | Provider / host trace | Workspace list → each group (both must allow); "Allowed. Calls go through the audited gateway…" / "Allowed while installing…" | real | nothing |
| policies-084 | Check | Tasks-at-once trace | Workspace → groups → exception; "Over the limit of N. Nothing fails. The extra task waits in line…" | real | nothing |
| policies-085 | Check | Auto check | Runs on load (0.5 s) and after picking a person | real (client only) | nothing |
| policies-086 | Exceptions | Header | "Exceptions · N active" with Add an exception | real | nothing (GET /workspaces/{id}/policies/exceptions) |
| policies-087 | Exceptions | Table | Avatar, "First · rule N unit", "Granted by X", reason (hidden on phones), until date | real | nothing (policy_exceptions table) |
| policies-088 | Exceptions | End | Inline "End now? End / Keep"; ends, rail updates, toast "X's exception ended. Their group's rule applies again." | real | nothing (DELETE …/policies/exceptions/{id} + audit) |
| policies-089 | Exceptions | Empty | "No exceptions. Everyone follows their groups' rules…" | real (client only) | nothing |
| policies-090 | Exceptions | Add dialog fields | Person (no owner/viewer), Rule (Tasks at once / Task length), value with live label and hint "X's groups allow N. The workspace allows up to M.", Until (min tomorrow, max 90 days), Reason; note "X and the <group> lead are told when it ends." | real | nothing |
| policies-091 | Exceptions | Add validation | "Enter a number of …", "Exceptions loosen a group rule, never the workspace…", "X already has N. An exception has to give more room.", "Use steps of 15 minutes.", "Pick an end date.", "Pick a date after today.", "Exceptions last 90 days at most.", "Add a reason…" | real (client only) | Same checks server-side |
| policies-092 | Exceptions | Add exception | Replaces any exception for the same person and rule, switches the rail to that person, flashes the row, toast "X has N … until D. Logged in the audit log." | real | nothing (POST …/policies/exceptions + audit) |
| policies-093 | Exceptions | Ends on its own | "It ends on its own"; person and group lead are told when it ends | real | nothing (expiry job every 10 minutes, email and inbox to the person and group lead) |
| policies-094 | Data | People, groups, repos | 48 members in 6 groups, leads, emails, 6 repos, 6 providers, 6 hosts | real | nothing |
| policies-095 | States | Filled preview | Sample workspace with 2 exceptions | real | nothing (live workspace; sample stays for the other preview states) |
| policies-096 | States | Loading preview | Rule, rail and exception skeletons, then fills after 1.6 s and runs the check | real | nothing (driven by the query state) |
| policies-097 | States | New workspace preview | Only "Workspace" scope, solo note linking Members, 2 repos, all reviewed, no exceptions, picker only "you", check set to "start a task in" | simulated | Driven by real data (workspace with no groups) |
| policies-098 | States | Error preview | Load-error banner plus the first save hits the conflict message | real | nothing (real fetch errors and 409s show it) |
| policies-099 | Layout | Phones | Rail stacks under the rules; reason column hidden; popover width fits the screen | real (client only) | nothing |
| policies-100 | Layout | Dark mode and reduced motion | Dark theme; animations (skeleton delay, step reveal, scroll) skip when reduced motion is on | real (client only) | nothing |

## Server work this page needs
- Workspace model: `workspaces`, `workspace_members` (role), `groups` (colour, lead), `group_members`, `group_repos`; GET /workspaces, /workspaces/current, POST /workspaces/{id}/switch
- Owner/admin role guard on all /admin/* endpoints
- GET /admin/members, GET /admin/groups
- `policies` table (workspace ceiling, per-group overrides, per-repo review) with a version number
- GET /admin/policies, PUT /admin/policies {changes, reason, version} with 409 conflict
- Server effective-policy resolver: GET /admin/policies/effective?person=, POST /admin/policies/check
- `policy_exceptions` table; GET/POST/DELETE /admin/policies/exceptions; expiry job + notice to person and group lead
- Audit writer: one audit_logs row per change with before/after and reason
- Enforcement: allowed providers and key source in the model gateway; per-person and per-group run queue; task-length pause; repo access; protected-branch push guard; start/open-PR role checks; PR approval gate via inbox; install-time network allowlist proxy for the sandbox; sharing check; retention deletion job; secret redaction; policy version snapshotted on each run
- GET /inbox/count for the sidebar badge

## Counts
real: 65 · real (client only): 34 · sample: 0 · simulated: 1 · missing: 0 · differs: 0 · total: 100
