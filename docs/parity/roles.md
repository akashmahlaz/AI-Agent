# Roles (roles.html → /admin/roles)

Where an admin defines what each role may change. A strip of role cards (four built-in roles, custom roles like Contractor, the current draft and "New role"), a role builder made of plain permissions grouped by area (Tasks, Repositories, Pull requests, Members, Billing, Policies, Audit) with time limit and sign-in limits, and a side-by-side comparison of up to four roles. The special moment is the preview beside the builder: the role is written out "in a sentence" that rewrites itself as switches flip, a ten-step Reach meter turns orange as the role nears Admin, and "Give it to" shows each picked person with animated +gain / −loss chips (row flashes when it changes), plus guard rails such as "would lose Change roles and groups, so they couldn't undo this themselves". The shared sidebar and admin shell are listed in org.md.

| ID | Area | Item | What the design does | Today | Needs |
|---|---|---|---|---|---|
| roles-001 | Top bar | Breadcrumb "Kirana Labs · Roles" | Workspace and tab | sample | workspace name |
| roles-002 | Top bar | "Assign in Members" button | Opens Members; label shortens to "Members" under 820 px | real (client only) | nothing |
| roles-003 | Header | Title and explainer | "Roles · A role decides what someone can change. Their groups decide which repositories their agents can open…" | real (content) | nothing |
| roles-004 | Role strip | Built-in role cards | Owner, Admin, Member, Viewer: colour, "Built in" tag, description, avatar stack (4) and people count | sample | GET /workspaces/{id}/roles (built-in + custom, permissions, member counts and first members) |
| roles-005 | Role strip | Custom role card | Contractor: "Custom" tag, "Starts tasks in one group. Access ends after 90 days.", its people | sample | `roles` table (workspace_id, name, colour, description, permissions[], access_ends_days, sign_in) + `role_assignments` |
| roles-006 | Role strip | Draft card | Draft role with the live name, "Draft" tag, "Being built below. Not given to anyone yet.", picked people count; hidden once saved | real (client only) | optional: save drafts server-side (not required by the design) |
| roles-007 | Role strip | Selected card | The card being shown in the builder is outlined (aria-pressed) | real (client only) | nothing |
| roles-008 | Role strip | Click a built-in role | Builder shows it read-only: name and Start-from disabled, switches disabled, title becomes the role name, subtitle "Built in, so it can't change. Start a custom role from it instead.", Save disabled, Discard becomes "Duplicate as custom", people picker and ripple hidden; the role joins the comparison (keeps the last four); on narrow screens scrolls to the builder | real (client only) over sample roles | permissions from GET …/roles |
| roles-009 | Role strip | Click a custom role | Builder loads it for editing: "Edit a role · Contractor · 2 people", its permissions, limits and people | real (client only) over sample roles | GET …/roles/{rid} |
| roles-010 | Role strip | Return to the draft | Clicking the draft card brings back the stashed draft as it was | real (client only) | nothing |
| roles-011 | Role strip | "New role" | Clears to an empty draft (only "See tasks in their groups" on), focuses and scrolls to the name | real (client only) | nothing |
| roles-012 | Builder | Title and subtitle | "Build a role · Release manager · draft, not saved"; subtitle follows the name as you type | real (client only) | nothing |
| roles-013 | Builder | Role name | Text field; typing clears its error and updates the draft card, sentence, comparison and save dialog title | real (client only) | nothing |
| roles-014 | Builder | Name validation on save | Empty: "Give the role a name, like Release manager."; taken (case-insensitive): "There's already a role called X."; red field, focus | real (client only) | server enforces unique role names per workspace |
| roles-015 | Builder | Start from | "Keep my choices / Viewer / Member / Admin"; picking copies that role's permissions (never "Transfer ownership"), resets the select, toast "Started from Member." with Undo | real (client only) | built-in permission sets from server |
| roles-016 | Builder · areas | Seven permission areas | Area header with icon and "N of M" on, updating as switches flip | real (client only) | nothing |
| roles-017 | Builder · Tasks | Permissions | See tasks in their groups; Start tasks; See every task in the workspace; Stop anyone's task in their groups — each with a help line | sample (permission catalogue is hard-coded) | permission catalogue from server + enforcement: task visibility by group vs all, run start, stopping others' runs (POST /agent/runs/{id}/cancel must check this) |
| roles-018 | Builder · Repositories | Permissions | Edit setup commands and the network allowlist; Add and rotate repository secrets (values stay sealed); Connect new repositories (from the GitHub organization) | sample | enforcement in environments, secrets and repo-connect endpoints |
| roles-019 | Builder · Pull requests | Permissions | Open pull requests from finished tasks; Approve for their group; Open pull requests to release/* branches | sample | enforcement in publish_changes / PR flow (branch rules, approval) |
| roles-020 | Builder · Members | Permissions | Invite people; Change roles and groups (Wide reach); Suspend and remove people (Wide reach); Manage service accounts and tokens; Transfer ownership or delete the workspace (no switch, "Owner only") | sample | enforcement on members, invites, tokens and ownership endpoints |
| roles-021 | Builder · Billing | Permissions | See usage and spend; Change plan, budgets and payment (Wide reach) | sample | enforcement on billing endpoints |
| roles-022 | Builder · Policies | Permissions | See policies; Change policies and give exceptions (Wide reach); Change single sign-on and SCIM (Wide reach, "Could lock people out") | sample | enforcement on policies and SSO endpoints |
| roles-023 | Builder · Audit | Permissions | Read the audit log; Export the audit log (and stream it) | sample | enforcement on audit endpoints |
| roles-024 | Builder | Permission switch | Toggles the permission; the row flashes blue; every preview updates | real (client only) | nothing |
| roles-025 | Builder | Risk tags | "Wide reach" orange tag on risky permissions; "Owner only" lock label | real (content) | nothing |
| roles-026 | Builder · limits | Access ends | Never / 30 / 90 / 180 days after it's given; hint "Useful for contractors. We email them and their lead a week before."; adds "Access ends N days after it's given." to the sentence | simulated (stored only on the page) | role.access_ends_days + per-assignment expires_at + daily job that removes the role and emails the person and their lead 7 days before (email service) |
| roles-027 | Builder · limits | Must sign in with | "Okta, like everyone else" / "Okta or GitHub"; hint links to single sign-on | simulated | role.sign_in honoured by the SSO enforcement (allow GitHub sign-in for this role) |
| roles-028 | Preview | In a sentence | Plain words built from the switches: "A Release manager can see every task, start tasks, open pull requests, release branches included, sign off for their group, see usage and read the audit log. They can't touch people, billing, policies or sign-in."; "A/An" by first letter; empty role: "can't do anything yet. Turn on a permission to begin." | real (client only) | nothing |
| roles-029 | Preview | Reach meter | Ten bars weighted by risk (1/2/4/6); orange from 7; label Narrow / Medium / Wide / Nearly Admin; tooltip "How much of the workspace this role can change" | real (client only) | nothing |
| roles-030 | Give it to | Picked people chips | Avatar and first name with × to remove | real (client only) over sample members | members from server |
| roles-031 | Give it to | "+ Add a person" | Focus or typing opens suggestions: up to 7 members who aren't Owner, suspended or already picked, filtered by name, with their role; "No one by that name"; ArrowDown into the list, ArrowUp/Down within, ArrowUp from the first returns to the field, Escape closes, outside click closes; picking adds and refocuses | real (client only) over sample members | GET …/members?q= (or reuse members list) |
| roles-032 | Give it to | Summary | "3 people · 7 gains · 2 losses" | real (client only) | nothing |
| roles-033 | Give it to | Person rows | Avatar, name, "Member → Release manager", green "+ permission" and red "− permission" chips (short names), or "No change"; chips animate in only when new; a row flashes when its gains/losses change | real (client only) over sample roles | current role of each person from server |
| roles-034 | Give it to | Empty | "Nobody picked yet. You can save the role now and give it out later from Members." | real (client only) | nothing |
| roles-035 | Guard rails | Losing role management | "Rahul, Rohan would lose Change roles and groups, so they couldn't undo this themselves. 4 admins and the Owner still can." | real (client only) | server must also refuse a change that leaves no one able to manage roles |
| roles-036 | Guard rails | Start without see | "They could start tasks they can't see. Turn on See tasks in their groups too." | real (client only) | server may enforce the dependency |
| roles-037 | Guard rails | Approve without see | "Approving needs See tasks in their groups." | real (client only) | same |
| roles-038 | Save bar | Note | "Nothing changes until you save"; "Saved just now" after saving | real (client only) | nothing |
| roles-039 | Save bar | Discard (draft) | Resets the draft to its starting state; toast "Draft reset." with Undo | real (client only) | nothing |
| roles-040 | Save bar | Discard (editing a saved role) | Reloads the saved version; toast "Back to the saved version." | real (client only) over sample | reload from GET …/roles/{rid} |
| roles-041 | Save bar | "Duplicate as custom" (built-in role) | Starts a draft "Admin (copy)" with that role's permissions (no ownership) and selects the name | real (client only) | nothing |
| roles-042 | Save bar | Save role | Validates the name; "Turn on at least one permission." toast if none; then opens the save dialog | real (client only) | nothing |
| roles-043 | Save dialog | Title and text | "Save Release manager?"; "3 people move to Release manager straight away. Their running tasks keep going; new ones follow the new role." or "Nobody has it yet. You can give it out from Members." | real (client only) | nothing |
| roles-044 | Save dialog | Summary | The sentence in a grey box and each person with +gains / −losses counts; footer "Logged in the audit log, with each change" | real (client only) | audit rows on save (role created/changed, each assignment) |
| roles-045 | Save dialog | "Not yet" | Closes | real (client only) | nothing |
| roles-046 | Save dialog | "Save and apply" | Spinner "Saving" 0.8 s; new role joins the strip (pink), draft card goes, comparison renames the draft column; editing updates the role; builder shows it; toast "Release manager saved and given to 3 people." | simulated | POST /workspaces/{id}/roles and PATCH /workspaces/{id}/roles/{rid} {name, permissions, access_ends_days, sign_in}; PUT …/roles/{rid}/members {user ids} (each person's role changes now; running tasks keep going) |
| roles-047 | Roles | Delete a custom role | Not in the design | missing (design has no delete) | nothing — confirm whether wanted |
| roles-048 | Enforcement | Custom role permissions apply everywhere | Implied: the role decides what someone can change | missing | permission check middleware on every server endpoint and in the agent (task visibility, start, stop, PR, approve, env, secrets, repos, members, tokens, billing, policies, SSO, audit) |
| roles-049 | Compare | Role chips | Every role plus the draft; picked ones outlined; at least two ("Keep at least two roles to compare.") and at most four ("Up to four at a time. Take one off first.") | real (client only) | nothing |
| roles-050 | Compare | Only differences switch | Hides rows where all picked roles agree | real (client only) | nothing |
| roles-051 | Compare | Table | Column per role with colour and "N of 22"; rows grouped by area; tick or dash; rows that differ tinted; empty "These roles allow exactly the same things." | real (client only) over sample roles | roles from server |
| roles-052 | States · loading | Skeleton | Four role-card blocks and two builder blocks; first Filled open shows it 0.6 s | real (client only) | drive from real loading |
| roles-053 | States · built-in only | No custom roles | Strip shows only the four built-in roles and the draft; draft starts from Member-like permissions; subtitle "Kirana Labs uses only the built-in roles so far. Start from Member and adjust."; name placeholder "Release manager, Contractor, On-call…"; comparison Viewer/Member/Admin | sample | from real roles list |
| roles-054 | States · error | Couldn't load | "We couldn't load roles. Everyone keeps the access they have; you just can't change it from here right now." with "Try again" (spinner "Loading", reload) | simulated | real error + retry |
| roles-055 | States | Preview bar | Filled / Loading / Built-in only / Error in ?state= | real (client only) | remove once data is real |
| roles-056 | Tabs | Active tab centred | On open the Roles tab scrolls into the middle of the tab bar | real (client only) | nothing |
| roles-057 | Access | Who can change roles | Only people with "Change roles and groups" | missing | server check on roles endpoints |
| roles-058 | Toast | Toast with Undo | 5 s with Undo, 2.6 s without | real (client only) | nothing |
| roles-059 | Responsive | Narrow layouts | ≤1180 px: 4 cards per row; ≤1000 px: preview moves above the builder and stops sticking; ≤640 px: 2 cards per row, limits stack, compare table tighter | real (client only) | nothing |
| roles-060 | Theme | Dark mode | All colours have dark variants | real (client only) | nothing |

## Server work this page needs
- `roles` (workspace_id, name unique, colour, description, permissions text[], built_in, access_ends_days, sign_in) and `role_assignments` (user, role, granted_at, expires_at); built-in Owner/Admin/Member/Viewer seeded
- GET /workspaces/{id}/roles (with member counts and first members), GET …/roles/{rid}, POST …/roles, PATCH …/roles/{rid}, PUT …/roles/{rid}/members
- Permission catalogue (22 permissions in 7 areas) served by the server and enforced by middleware on every endpoint and in the agent runtime
- Guard: never leave the workspace with nobody able to manage roles; exactly one Owner
- Expiring assignments: daily job removes the role at expiry and emails the person and their lead a week before (needs an email service)
- Role-level sign-in rule (Okta only vs Okta or GitHub) honoured by SSO enforcement
- Audit rows on role create/change and each assignment change

## Counts
real: 2 · real (client only): 40 · sample: 11 · simulated: 4 · missing: 3 · differs: 0 · total: 60
