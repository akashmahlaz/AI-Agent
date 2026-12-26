# Members (members.html → /admin/members)

Where an admin manages the people of a workspace: a seat strip that shows every billed seat as a dot (suspended greyed, pending invites hollow) with the monthly cost, then four tabs — People (searchable, filterable, sortable table with bulk actions and a member drawer), Groups (each group is a set of repositories with a lead, synced from Okta), Pending invites and Roles (a capability matrix). The special moment is the invite dialog's seat counter: as addresses are pasted they turn into checked chips (bad, duplicate, already invited, outside the domain), new seats appear as pulsing dots beside the existing ones, and the "when all accept" price bumps up live with the exact prorated charge explained. The role dialog's clear "what changes: + gains, − loses, · keeps" list is the second one.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| members-001 | Top bar | Breadcrumb "Kirana Labs · Members" | Workspace and tab | real | nothing |
| members-002 | Top bar | "Invite people" (primary) | Opens the invite dialog | real (client only) | nothing (sending in members-096) |
| members-003 | Header | Title and explainer | "Members · Roles decide what someone can change. Groups decide which repositories their agents can open. Everyone signs in through Okta." | real | nothing (the connected provider's name from GET /workspaces/{id}/sso; "until you turn on single sign-on" when none) |
| members-004 | Header | "Export CSV" | Spinner "Preparing" for 0.9 s, then toast "kirana-labs-members.csv · 48 rows, with roles, groups and hours" | real | nothing (server builds the CSV with name, email, role, status, groups, sign-in, last active, joined, tasks, hours) |
| members-005 | Seat strip | Seat count | "48 seats" (1 seat for just you) | real | nothing |
| members-006 | Seat strip | Active / suspended | "46 active · 2 suspended" | real | nothing |
| members-007 | Seat strip | Seat dots | One dot per member (suspended light grey), one hollow dot per pending invite; key below: Member seat / Suspended, still billed until removed / Invited, not billed yet | real | nothing |
| members-008 | Seat strip | Monthly cost | "$1,920 a month" ($40 × seats) | real | nothing for showing it (seats × the seat price from GET /workspaces/{id}/billing); charging stays with payments |
| members-009 | Seat strip | Pending note | "3 invites pending · billed once they accept" or "No invites pending" | real | nothing |
| members-010 | Seat strip | Updates after changes | Redraws after invites, removals and suspensions | real | nothing |
| members-011 | Tabs | People / Groups / Pending invites / Roles | Counts: People 48, Groups 6, Pending invites 5 (all invites incl. bounced/expired) | real | nothing |
| members-012 | Tabs | Tab switching | Click or ArrowLeft/ArrowRight moves and selects; the tab goes into the address hash (#groups, #invites, #roles) | real (client only) | nothing |
| members-013 | Tabs | Open at a tab from the address | #groups, #invites or #roles opens that tab after the first load | real (client only) | nothing |
| members-014 | People · tools | Search | "Search name or email" filters as you type; "/" anywhere (not in a field or dialog) switches to People and focuses it; kbd hint "/" | real | nothing (filters the loaded list; GET …/members?q= exists for large lists) |
| members-015 | People · tools | Group filter menu | Checkbox list of groups with colour dot and member count; Clear; button shows a count badge when active; menus close on outside click and when another opens | real | nothing |
| members-016 | People · tools | Role filter menu | Owner/Admin/Member/Viewer with counts | real | nothing |
| members-017 | People · tools | Status filter menu | Active, Joined this week, Suspended, GitHub sign-in only, each with a count | real | nothing (GitHub-only from the person’s sign-in methods) |
| members-018 | People · tools | Row count | "48 people" or "Showing 12 of 48"; "Loading" while loading (aria-live) | real (client only) | nothing |
| members-019 | People · chips | Applied filter chips | One chip per chosen filter with an × to remove; "Clear all" when two or more | real (client only) | nothing |
| members-020 | People · table | Sortable headers | Member (A–Z default), Role (Owner→Viewer, then name), Last active, Hours (most first on first click); clicking again flips; arrow shows direction | real (client only) | nothing |
| members-021 | People · table | Select all | Checks every shown member except the owner; shows indeterminate when some are picked | real (client only) | nothing |
| members-022 | People · table | Row checkbox | Picks a row (row tinted); owner's box disabled with "The owner can't be changed in bulk" | real (client only) | nothing |
| members-023 | People · row | Person | Avatar, name, "You" badge for the signed-in owner, Suspended (red) or New (blue) tag, email | real | nothing |
| members-024 | People · row | Role pill | Coloured pill with dot | real | nothing |
| members-025 | People · row | Group chips | One chip per group with its colour | real | nothing |
| members-026 | People · row | Sign-in | "Okta" with icon, or "GitHub" in orange with tooltip "Signs in with GitHub only. Okta is required from January 6." | real | nothing (each person's own sign-in: Google, Email or GitHub; the provider's required day from the rollout) |
| members-027 | People · row | Last active | "Now", "12 min ago", "3h ago", "Yesterday", "4 days ago", "2 weeks ago", "Over a month ago"; under 15 min highlighted; new members "Joined today" | real | nothing |
| members-028 | People · row | Hours | Agent hours this month with a small bar scaled to the top member | real | nothing (hours = run time this month, from runs) |
| members-029 | People · row | Open the drawer | Click a row (not its checkbox) or press Enter/Space on the focused row; "more" button too | real (client only) | nothing |
| members-030 | People · row | Suspended rows | Dimmed | real | nothing |
| members-031 | People · row (phone) | Compact line | Under 700 px the role, groups and last active move into a line under the name | real (client only) | nothing |
| members-032 | People · no result | Nobody matches | "No one matches "query"", hint, "Clear filters" (clears search and every filter) and "Invite someone" / "Invite name@x" (prefills the dialog when the query is an email) | real (client only) | nothing |
| members-033 | Bulk bar | Appears when anyone is picked | Floating bar "N selected" with Change role, Add to group, Suspend, Remove, and × to clear the selection | real (client only) | nothing |
| members-034 | Bulk | Change role | Opens the role dialog for all picked people | real (client only) | see members-044 |
| members-035 | Bulk | Add to group | Opens the "Add to a group" dialog | real (client only) | see members-048 |
| members-036 | Bulk | Suspend | Confirm "Suspend Meera and Wei?" / "Suspend 5 people?" explaining they can't sign in or start tasks, running tasks pause, PRs stay open, seats keep billing; confirm turns them suspended; toast "Suspended …" with Undo | real | nothing (their running runs are stopped, not paused: pausing waits for real run pause/resume) |
| members-037 | Bulk | Remove | Confirm "Remove … from Kirana Labs?" with the monthly saving; for 2+ people a warning "Okta still assigns them to this app. Unassign them in Okta too, or SCIM adds them back on the next sync."; toast "Removed …" with Undo | real | SCIM warning becomes true with SCIM (sso.md) |
| members-038 | Confirm dialog | Shared confirm | Title, text, optional warning body, Cancel and a red action button | real (client only) | nothing |
| members-039 | Role dialog | Title and subtitle | One person: "Change Meera's role · Meera Iyer is an admin in Payments."; many: "Change role for 3 people · Now: Member, Viewer." | real | nothing |
| members-040 | Role dialog | Role radios | Owner (disabled, "One per workspace. Akashdeep can hand it over from their own profile."), Admin, Member, Viewer with descriptions; current role marked "· now" | sample (role descriptions are fixed content) | roles and their descriptions from GET /workspaces/{id}/roles (custom roles exist on roles.html) |
| members-041 | Role dialog | What changes list | Nothing picked: "Pick a role to see what changes."; same role: what they can do now; one person: "What changes for Meera: Admin → Member" with + gains (with notes), − losses, · keeps; many people: "As members they can" list | real (client only) over sample capabilities | capability list per role from the server (same source as the Roles tab) |
| members-042 | Role dialog | Footnote | "Takes effect on their next click. Running tasks keep going." / to Viewer: "Their running tasks finish; they can't start new ones." / to Admin: "Admins are listed in the audit log for every change they make." | real | nothing |
| members-043 | Role dialog | Save disabled until a different role | "Change role" enabled only when the pick differs | real (client only) | nothing |
| members-044 | Role dialog | Save | Applies the role, clears the selection; toast "Meera is now a member" / "3 people are now viewers" with Undo | real | nothing |
| members-045 | Role dialog | Only one owner; owner can't be changed here | Owner radio disabled; owner row not selectable in bulk; drawer shows no "Change" for the owner | real | nothing |
| members-046 | Role dialog | Who may change roles | Only Owner/Admin (from the matrix) | real | nothing |
| members-047 | Group dialog (bulk) | Add to a group | "For Meera and Wei. They keep their current groups."; group chips; hint "Their agents can also open billing-api and kirana-app."; Add disabled until a group is picked | real | nothing |
| members-048 | Group dialog (bulk) | Add | Adds the group to each (no duplicates), toast "Added … to Payments" with Undo | real | nothing |
| members-049 | Drawer | Open and close | Slides in from the right over a scrim; focus moves to Close; Close, scrim click or Escape (when no dialog is open) close it and return focus to the row | real (client only) | nothing |
| members-050 | Drawer | Position and stepping | "3 of 48" among the shown rows; Previous/Next buttons, disabled at the ends | real (client only) | nothing |
| members-051 | Drawer | Profile | Large avatar, name, email, role pill, status tag, "Joined Sep 2026" | real | nothing |
| members-052 | Drawer | Stats | Tasks · Dec, Hours · Dec, Merged PRs | sample (merged = 62 % of tasks, made up) | per-member counts: tasks (conversations), hours (run durations), merged PRs (GitHub PR state) |
| members-053 | Drawer | Role and "Change" | Role and its description; "Change" opens the role dialog (not for the owner) | real | nothing |
| members-054 | Drawer | Groups toggles | "Click to add or remove"; toggling joins/leaves; can't leave the last group ("Everyone needs at least one group"); toasts "Meera joined Data. Their agents can open data-pipelines" / "Meera left Payments" with Undo | real | nothing |
| members-055 | Drawer | Repositories their agents can open | Every workspace repo, reachable ones "via Payments, Security", others struck through "no group" | real | nothing (runs and the agent’s GitHub tools only reach the starter’s group repositories) |
| members-056 | Drawer | Sign-in line | Okta: "Okta single sign-on · Provisioned by SCIM · 2 devices signed in"; GitHub: "GitHub only · Needs Okta from January 6. Reminder sent Dec 23." | real | nothing (how they sign in, and the provider and its required day when single sign-on is on) |
| members-057 | Drawer | "Remind" (GitHub-only) | Button turns "Reminded" (disabled), toast "Sent Meera a link to sign in with Okta" | real | nothing (POST /workspaces/{id}/members/{uid}/sso-reminder sends the email) |
| members-058 | Drawer | "Sign out everywhere" | Button turns "Signed out", toast "Meera is signed out on every device" | real | nothing |
| members-059 | Drawer | Recent activity | Three recent actions with times; new members "Joined through an invite from Meera Iyer · today"; "Audit log" link | real | nothing |
| members-060 | Drawer | Ownership (owner only) | "You own Kirana Labs · Billing and deleting the workspace are yours. Hand it to an admin if you leave." with "Transfer" → toast "Pick an admin in their profile, then confirm by email" | simulated | POST /workspaces/{id}/ownership/transfer {to} with email confirmation link |
| members-061 | Drawer | Suspend / Restore access | Toggles status; toast "Meera is suspended. Running tasks paused." / "Meera can sign in again" with Undo | real | nothing |
| members-062 | Drawer | Remove from workspace | Confirm "Remove Meera Iyer? · Their seat frees up on the next invoice ($40 a month). Their tasks and pull requests stay with Payments."; removes, closes the drawer, toast with Undo | real | nothing |
| members-063 | Groups | Explainer | "A group is a set of repositories…" and "Leads approve for their group… Okta groups keep membership in sync." | real (content) | the lead-first approval and Okta sync must be real (members-072, members-108) |
| members-064 | Groups | Group card | Colour bar, name, description, "Manage", lead avatar "X leads", member avatar stack (6) and count, repositories, hours this month | real | nothing |
| members-065 | Groups | "New group" card | Opens the group dialog empty | real (client only) | nothing |
| members-066 | Group dialog | Title and name | Group name (or "New group"); name required: "Give the group a name." with red field and focus | real | nothing |
| members-067 | Group dialog | Lead | Select from the group's members (new group: any non-viewer, "Choose a lead"); hint "Asked first when a pull request needs a second person." | real | nothing |
| members-068 | Group dialog | Repositories | Checkbox per workspace repo, each noting which other groups have it ("no other group") | real | nothing |
| members-069 | Group dialog | Synced from Okta | Okta group "eng-payments" with "Synced" tag; new group "Not linked yet" | real | nothing (the provider group SCIM keeps it in step with, groups.idp_group; hidden when none) |
| members-070 | Group dialog | Save / Create | Save: toast "Payments saved"; Create: adds a grey group, toast "Data created. Add people from their profiles." | real | nothing |
| members-071 | Group dialog | Delete a group | Not in the design | missing (design shows no delete) | nothing — list only; confirm whether a delete is wanted |
| members-072 | Groups | Lead approves first | Policies that need a second person ask the group lead first | missing | approval routing in the review/PR flow using groups.lead |
| members-073 | Invites | Note and "Resend all pending" | "Invites last 7 days. A seat is billed only when someone accepts."; button spinner "Sending" 0.8 s then toast "Resent 3 invites" | real | nothing (email goes through the log-only backend until a provider is chosen) |
| members-074 | Invites | Invite row | Email, role pill, group chips, invited by (avatar, first name), status | real | nothing |
| members-075 | Invites | Sub-line | "Sent 2 days ago"; outside the domain: "Outside your domain · signs in with GitHub" | real | nothing (outside = not at the workspace’s email domain) |
| members-076 | Invites | Status tag | "Expires in 5 days" (orange when "tomorrow"), red "Bounced", grey "Expired Dec 19" | real | bounces: a webhook once an email provider is chosen |
| members-077 | Invites | Copy invite link | Copies a one-time link; toast "Invite link copied. It works once, for x" | real | nothing |
| members-078 | Invites | Resend / Send again | Resets to "Expires in 7 days", "just now"; toast "Sent again to x" | real | nothing |
| members-079 | Invites | Bounced: "Did you mean kirana.example? Fix and resend" | Fixes the typo'd domain, makes it pending, toast "Fixed the address and sent it to x" | real | nothing (the suggestion is the design’s one typo; PATCH sends a new link) |
| members-080 | Invites | Revoke | Row fades out; toast "Revoked. The link no longer works." with Undo | real | nothing |
| members-081 | Invites | Empty | "No invites waiting. Everyone you asked has joined." | real | nothing |
| members-082 | Roles tab | Capability matrix | Nine capabilities × Owner/Admin/Member/Viewer with ticks; notes ("Comments too", "Uses the shared pool of hours", "Never on their own pull request", "Every change lands in the audit log"); people count per role | sample | GET /workspaces/{id}/roles (capabilities) + counts; every capability enforced server-side |
| members-083 | Roles tab | Column highlight | Hovering a cell or clicking a role header highlights that role's column; leaving clears it | real (client only) | nothing |
| members-084 | Roles tab | Footnote | "Agents act with the permissions of the person who started the task, inside that person's groups. Nobody's agents can push to a repository; a person opens every pull request." | real (content) | must be true in the agent: runs scoped to starter's groups; no agent push; PR opened by a person |
| members-085 | Invite dialog | Title and intro | "Invite people to Kirana Labs · Paste a list from a spreadsheet or an email thread. We pull out the addresses." | real | nothing |
| members-086 | Invite dialog | Address field | Chips field; typing then Enter, comma, space, Tab or ";" makes a chip; Enter alone does nothing; Backspace on empty removes the last chip; leaving the field turns its text into chips; clicking the field focuses the input | real (client only) | nothing |
| members-087 | Invite dialog | Paste | Pasted text is split on spaces, commas, semicolons and new lines; brackets and quotes trimmed; lowercased; duplicates of good addresses skipped | real (client only) | nothing |
| members-088 | Invite dialog | Chip checks | Red "not an email", red "already a member", red "listed twice", orange "invited already", orange "outside your domain"; × removes a chip | real | nothing |
| members-089 | Invite dialog | Summary under the field | "N new seats", orange "N will get a fresh link", orange "N outside kirana.example sign in with GitHub", red "N can't be sent · remove" (removes all bad chips); placeholder when empty | real | nothing (company domain is workspaces.email_domain until SSO domains exist) |
| members-090 | Invite dialog | Role choice | Member (default), Admin, Viewer with descriptions | real (client only) | nothing |
| members-091 | Invite dialog | Groups choice | Group chips (toggle); hint lists the repositories their agents can open, or "Pick at least one group." | real | nothing |
| members-092 | Invite dialog · seat counter | Seats if everyone accepts | "48 + 3 pending + 2 new"; dots: members, hollow pending, pulsing orange new (max 120) | real | nothing |
| members-093 | Invite dialog · seat counter | Today → When all accept | "$1,920 a month" → "$2,120 a month · Team, $40 a seat"; the second figure bumps each time it changes | real | nothing for showing it (the seat price from GET /workspaces/{id}/billing); charging stays with payments |
| members-094 | Invite dialog · seat counter | Fine print | "Nothing is charged when you send. Each of the N who accept adds a prorated $9 for the rest of December, then $40 a month, and 250 hours to the shared pool (12,000 → 12,750 if all pending and new invites are accepted)." | real | nothing (the prorated price for what is left of this month, from the real seat price) |
| members-095 | Invite dialog | Send button | "Send N invites" (new + fresh links); disabled with no addresses or no group; footer "Pick a group first." / "Invites expire after 7 days." | real (client only) | nothing |
| members-096 | Invite dialog | Send | Adds new pending invites (outside-domain marked), refreshes re-invites, redraws seats, switches to Pending invites, toast "Sent N invites. Seats bill as people accept." | real | nothing |
| members-097 | Invite dialog | Opens from ?invite=1 | Overview's "Invite people" link opens the page with the dialog open | real (client only) | nothing |
| members-098 | Invite dialog | Prefill from search | "Invite name@x" from no-results prefills that address | real (client only) | nothing |
| members-099 | Invite dialog | Cancel / Escape | Closes without sending | real (client only) | nothing |
| members-100 | States · loading | Skeleton | Eight skeleton rows, six skeleton group cards, a spinner in invites; first Filled open shows it 0.65 s | real | nothing |
| members-101 | States · error | Couldn't load | Tools hidden; red box "We couldn't load the member list. Nobody has lost access; this page just didn't refresh." with "Try again" (spinner "Loading", reload); other tabs still show | real | nothing |
| members-102 | States · just you | Only the owner | One row, then "It's just you so far · Invite your team and put them in groups. Each group gets its own repositories, and every person gets the same four agents." with an avatar stack and "Invite your team"; no invites | real | nothing |
| members-103 | States | Preview bar | Filled / Loading / Just you / Error in ?state= | real (client only) | remove once data is real |
| members-104 | Access | Admin-only page | Only Owner/Admin manage members | real | nothing |
| members-105 | Toast | Toast with Undo | 5 s with Undo, 2.6 s without | real (client only) | nothing |
| members-106 | Responsive | Narrow layouts | ≤1080 px: sign-in and hours columns hidden, group grid narrower; ≤700 px: phone row layout; ≤640 px: role choices stack | real (client only) | nothing |
| members-107 | Theme | Dark mode | All colours have dark variants | real (client only) | nothing |
| members-108 | Okta/SCIM | Membership follows Okta | Explainer and group dialog say membership is synced from Okta; removing someone warns SCIM re-adds them | missing | SCIM 2.0 server (Users, Groups) — covered in sso.md |

## Server work this page needs
- `workspace_members` (role, status active/suspended, joined_at) and users.last_active_at; GET /workspaces/{id}/members (+ ?q, CSV export)
- PATCH /workspaces/{id}/members/{uid} {role} (bulk too); one-Owner rule; caller must be Owner/Admin; Viewer can't start runs
- Suspend/restore (block sign-in into the workspace, pause running runs) and DELETE member
- `groups`, `group_members`, `group_repos` (+ lead, colour, description, okta_group); CRUD endpoints; at-least-one-group rule; run start must only reach repos of the starter's groups
- `workspace_invites` (email, role, groups, invited_by, token hash, sent_at, expires_at, status, bounced); create, resend, resend-all, revoke, fix-email; accept via /invite/{token}
- An email-sending service (invites, SSO reminders, ownership-transfer confirmation) and bounce webhooks — none exists today
- Server-side sessions or token versioning so "Sign out everywhere" and suspend can revoke access (JWTs are stateless today; auth_sessions is unused)
- Per-member stats: hours (run durations), tasks, merged PRs (GitHub PR state), devices signed in, sign-in method
- Roles and capabilities from the server (shared with roles.md); every capability enforced
- Audit rows for every change (role, group, invite, suspend, remove, transfer); GET audit filtered by actor
- Ownership transfer with email confirmation
- Group-lead-first approval routing for policies needing a second person
- Seat price and proration — BLOCKED for real charges until a payment provider is chosen
- Done Dec 26: workspace_members (role, status, joined), groups/group_members/group_repos, workspace_invites, GET/PATCH/bulk members, suspend/restore/remove (+ Undo), sign out everywhere, members.csv, groups CRUD and membership with the at-least-one rule, invites (create with checks, resend, resend all, fix, revoke, restore, copy link), audit rows for each; runs and the agent only reach the starter's group repositories. Left: ownership pick-an-admin control, merged PR counts, SSO/SCIM lines, seat price (BLOCKED).

## Counts
real: 69 · real (client only): 32 · sample: 3 · simulated: 1 · missing: 3 · differs: 0 · total: 108
